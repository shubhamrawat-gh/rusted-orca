#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod accounts;
pub mod computer_use;
mod file_locks;
pub mod hub;
pub mod files;
pub mod onboarding;
pub mod quick_open;
pub mod skills;
pub mod text_order;
pub mod voice;
pub mod watcher;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use arc_swap::ArcSwap;
use engine_agents::{
    agent_permission_args, agent_permission_env, build_launch_invocation_with_options,
    builtin_presets, check_agent_install_prereq, detect_agent_catalog, list_wsl_distros,
    load_presets_from_toml, merge_presets, parse_shell_args, plan_fanout_worktrees,
    AgentPermissionChoice, AgentStatusTracker, ComputerAwakeMode, LaunchMode, LaunchOptions,
};
pub use engine_agents::{AgentCatalogStatus, AgentPreset, AgentStatus};
use engine_git::{
    commit_staged as git_commit_staged, create_worktree as git_create_worktree,
    delete_worktree as git_delete_worktree, discard_file as git_discard_file,
    discard_hunk as git_discard_hunk, get_file_diff as git_get_file_diff, get_status_summary,
    get_worktree_details as git_get_worktree_details, list_local_branches,
    list_worktrees as git_list_worktrees, normalize_host_path, path_comparison_key,
    stage_file as git_stage_file, stage_hunk as git_stage_hunk, unstage_file as git_unstage_file,
    unstage_hunk as git_unstage_hunk, verify_git_repo, GitWorktreeRecord,
};
use engine_platform::SleepInhibitor;
use engine_protocol::{
    EngineEvent, FanOutLaunchItem, FanOutResult, FileDiff, FileDocument, FileTreeEntry,
    GitWorktreeDetails, ProjectInfo, QuickOpenSearchResult, ResourceHudSnapshot, RpcRequest,
    RpcResponse, SessionBufferStat, ShellOption, TerminalDiagnostics, TerminalSessionInfo,
    WorktreeInfo, WorktreeStatusSummary, PROTOCOL_VERSION,
};
use engine_pty::{AttachedStream, OutputTap, PtyEvent, PtyManager, SpawnSessionConfig};
pub use engine_store::{
    app_config_dir, app_data_dir, load_or_create_config, save_config, AppConfig, KeybindingsConfig,
    ProviderSecretStatus, StateStore, ThemeMode,
};
use notify_debouncer_mini::notify::RecommendedWatcher;
use notify_debouncer_mini::Debouncer;
use parking_lot::{Mutex, RwLock};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use thiserror::Error;
use tokio::sync::broadcast;
use tracing::warn;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum EngineError {
    #[error("store error: {0}")]
    Store(#[from] engine_store::StoreError),
    #[error("pty error: {0}")]
    Pty(#[from] engine_pty::PtyError),
    #[error("git error: {0}")]
    Git(#[from] engine_git::GitError),
    #[error("agent error: {0}")]
    Agent(#[from] engine_agents::AgentError),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("{0}")]
    FileLock(String),
    #[error("not implemented yet: {0}")]
    UnsupportedInMilestone(String),
}

impl EngineError {
    pub fn dirty_worktree_changes(&self) -> Option<u32> {
        match self {
            Self::Git(engine_git::GitError::DirtyWorktree { changed_files }) => {
                Some(*changed_files)
            }
            _ => None,
        }
    }
}

#[derive(Clone)]
pub struct Engine {
    inner: Arc<EngineInner>,
}

type TrackerMap = Arc<Mutex<HashMap<String, Arc<Mutex<AgentStatusTracker>>>>>;

struct EngineInner {
    config: Arc<ArcSwap<AppConfig>>,
    config_write_lock: Mutex<()>,
    config_path: Option<PathBuf>,
    agents_path: Option<PathBuf>,
    presets: RwLock<Vec<AgentPreset>>,
    store: StateStore,
    worktrees_root: PathBuf,
    pty: Arc<PtyManager>,
    sleep_inhibitor: Arc<Mutex<SleepInhibitor>>,
    trackers: TrackerMap,
    watcher: watcher::ActiveWorktreeWatcher,
    _config_watcher: Option<Debouncer<RecommendedWatcher>>,
    file_locks: Arc<file_locks::FileLocks>,
    file_index_cache: Mutex<HashMap<String, Arc<Vec<FileTreeEntry>>>>,
    events_tx: broadcast::Sender<EngineEvent>,
    sys: Mutex<System>,
    pid: Pid,
}

fn sync_sleep_inhibitor_state(
    config: &ArcSwap<AppConfig>,
    pty: &PtyManager,
    sleep_inhibitor: &Mutex<SleepInhibitor>,
) {
    let mode = ComputerAwakeMode::normalize(&config.load().agents.computer_awake_mode);
    let (enabled, active) = match mode {
        ComputerAwakeMode::Off => (false, false),
        ComputerAwakeMode::On => (true, true),
        ComputerAwakeMode::Agent => (true, pty.has_working_session()),
    };
    let mut guard = sleep_inhibitor.lock();
    guard.set_enabled(enabled);
    guard.set_active(active);
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

impl Engine {
    pub fn new(config: AppConfig) -> Result<Self, EngineError> {
        let data_dir = app_data_dir()?;
        let store = StateStore::open(&data_dir.join("state.sqlite"))?;
        let worktrees_root = data_dir.join("worktrees");
        let config_dir = app_config_dir().ok();
        let config_path = config_dir.as_ref().map(|d| d.join("config.toml"));
        let agents_path = config_dir.map(|d| d.join("agents.toml"));
        Self::init_with_store(config, config_path, agents_path, store, worktrees_root)
    }

    /// Creates an engine backed by a custom SQLite path and worktree directory (useful in tests).
    pub fn with_paths(
        config: AppConfig,
        db_path: Option<&Path>,
        worktrees_root: PathBuf,
    ) -> Result<Self, EngineError> {
        let store = match db_path {
            Some(path) => StateStore::open(path)?,
            None => StateStore::open_in_memory()?,
        };
        Self::init_with_store(config, None, None, store, worktrees_root)
    }

    fn load_effective_presets(
        config: &AppConfig,
        agents_path: Option<&Path>,
    ) -> Result<Vec<AgentPreset>, EngineError> {
        let mut presets = builtin_presets();
        if let Some(path) = agents_path {
            if path.is_file() {
                match std::fs::read_to_string(path)
                    .map_err(|e| engine_agents::AgentError::InvalidPreset(e.to_string()))
                    .and_then(|raw| load_presets_from_toml(&raw))
                {
                    Ok(file_presets) => {
                        if let Ok(merged) = merge_presets(presets.clone(), &file_presets) {
                            presets = merged;
                        }
                    }
                    Err(err) => {
                        warn!(path = %path.display(), "ignoring invalid agents.toml: {err}")
                    }
                }
            }
        }
        if !config.agent_presets.is_empty() {
            presets = merge_presets(presets, &config.agent_presets)?;
        }
        Ok(presets)
    }

    fn init_with_store(
        config: AppConfig,
        config_path: Option<PathBuf>,
        agents_path: Option<PathBuf>,
        store: StateStore,
        worktrees_root: PathBuf,
    ) -> Result<Self, EngineError> {
        let presets = Self::load_effective_presets(&config, agents_path.as_deref())?;

        let (events_tx, _) = broadcast::channel(256);
        let config_swap = Arc::new(ArcSwap::from_pointee(config));
        let pty = Arc::new(PtyManager::new()?);
        let sleep_inhibitor = Arc::new(Mutex::new(SleepInhibitor::new(false)));
        let trackers: TrackerMap = Arc::new(Mutex::new(HashMap::new()));
        let mut pty_rx = pty.subscribe_events();
        let file_locks = Arc::new(file_locks::FileLocks::new(events_tx.clone()));
        let bridge_locks = Arc::clone(&file_locks);
        let bridge_events = events_tx.clone();
        let bridge_trackers = Arc::clone(&trackers);
        let bridge_pty = Arc::clone(&pty);
        let bridge_config = Arc::clone(&config_swap);
        let bridge_sleep = Arc::clone(&sleep_inhibitor);
        if let Err(err) = std::thread::Builder::new()
            .name("keel-engine-pty-bridge".into())
            .spawn(move || loop {
                match pty_rx.blocking_recv() {
                    Ok(PtyEvent::SessionExited {
                        session_id,
                        exit_code,
                        diagnostics,
                    }) => {
                        bridge_locks.release_session(&session_id);
                        let worktree_id = bridge_pty
                            .get_info(&session_id)
                            .map(|info| info.worktree_id)
                            .unwrap_or_default();
                        if let Some(tracker) = bridge_trackers.lock().remove(&session_id) {
                            let transition = tracker.lock().mark_exited();
                            if let Some(t) = transition {
                                let _ = bridge_events.send(EngineEvent::AgentStatusChanged {
                                    session_id: session_id.clone(),
                                    worktree_id,
                                    previous: t.previous,
                                    current: t.current,
                                    title: t.title,
                                    notification_body: None,
                                });
                            }
                        }
                        sync_sleep_inhibitor_state(&bridge_config, &bridge_pty, &bridge_sleep);
                        let _ = bridge_events.send(EngineEvent::SessionClosed {
                            session_id,
                            exit_code,
                            diagnostics: Some(Box::new(diagnostics)),
                        });
                    }
                    Err(broadcast::error::RecvError::Lagged(skipped)) => {
                        warn!(skipped, "pty event bridge lagged");
                        bridge_locks.remove_where(|lock| {
                            lock.session_id.as_deref().is_some_and(|id| {
                                !bridge_pty.get_info(id).is_ok_and(|s| {
                                    s.agent_status != AgentStatus::Exited && s.exit_code.is_none()
                                })
                            })
                        });
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            })
        {
            return Err(EngineError::Pty(engine_pty::PtyError::Io(err)));
        }

        let (watch_tx, watch_rx) = tokio::sync::mpsc::channel(8);
        let (cfg_tx, cfg_rx) = tokio::sync::mpsc::channel::<()>(4);
        let config_watcher = config_path
            .as_deref()
            .and_then(Path::parent)
            .and_then(|dir| {
                watcher::watch_config_dir(dir, move || {
                    let _ = cfg_tx.try_send(());
                })
            });

        let pid = Pid::from_u32(std::process::id());
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[pid]),
            true,
            ProcessRefreshKind::nothing().with_memory().with_cpu(),
        );
        let engine = Self {
            inner: Arc::new(EngineInner {
                config: config_swap,
                config_write_lock: Mutex::new(()),
                config_path,
                agents_path,
                presets: RwLock::new(presets),
                store,
                worktrees_root,
                pty,
                sleep_inhibitor,
                trackers,
                watcher: watcher::ActiveWorktreeWatcher::new(watch_tx),
                _config_watcher: config_watcher,
                file_locks,
                file_index_cache: Mutex::new(HashMap::new()),
                events_tx,
                sys: Mutex::new(sys),
                pid,
            }),
        };
        engine.sync_sleep_inhibitor();

        // Redraw-only and interrupted terminals may never send a final ready frame.
        // Clear stale indicators without manufacturing a completion notification.
        let activity = Arc::downgrade(&engine.inner);
        std::thread::Builder::new()
            .name("keel-agent-activity".into())
            .spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(1));
                let Some(inner) = activity.upgrade() else {
                    break;
                };
                let trackers = inner.trackers.lock().clone();
                for (id, tracker) in trackers {
                    let mut state = tracker.lock();
                    let Some(t) = state.expire_activity() else {
                        continue;
                    };
                    let Ok(info) = inner.pty.get_info(&id) else {
                        continue;
                    };
                    if info.agent_status == AgentStatus::Exited {
                        continue;
                    }
                    inner.pty.set_agent_status(&id, t.current);
                    let _ = inner.events_tx.send(EngineEvent::AgentStatusChanged {
                        session_id: id,
                        worktree_id: info.worktree_id,
                        previous: t.previous,
                        current: t.current,
                        title: t.title,
                        notification_body: None,
                    });
                    drop(state);
                    sync_sleep_inhibitor_state(&inner.config, &inner.pty, &inner.sleep_inhibitor);
                }
            })
            .map_err(|e| EngineError::Pty(engine_pty::PtyError::Io(e)))?;

        let weak_cfg = Arc::downgrade(&engine.inner);
        let _ = std::thread::Builder::new()
            .name("keel-cfg-watch".into())
            .spawn(move || {
                let mut rx = cfg_rx;
                while rx.blocking_recv().is_some() {
                    if let Some(inner) = weak_cfg.upgrade() {
                        let eng = Engine { inner };
                        let _ = eng.reload_config_from_disk();
                    }
                }
            });

        let weak_inner = Arc::downgrade(&engine.inner);
        watcher::spawn_watch_dispatcher(
            watch_rx,
            Arc::new(move |wt_id: &str| {
                if let Some(inner) = weak_inner.upgrade() {
                    let eng = Engine { inner };
                    eng.inner.file_index_cache.lock().remove(wt_id);
                    if eng.refresh_worktree_status(wt_id).is_ok() {
                        let _ = eng.inner.events_tx.send(EngineEvent::GitChanged {
                            worktree_id: wt_id.to_string(),
                        });
                    }
                }
            }),
        );

        Ok(engine)
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<EngineEvent> {
        self.inner.events_tx.subscribe()
    }

    pub fn config(&self) -> AppConfig {
        (**self.inner.config.load()).clone()
    }

    pub fn is_sleep_inhibited(&self) -> bool {
        self.inner.sleep_inhibitor.lock().is_engaged()
    }

    fn sync_sleep_inhibitor(&self) {
        sync_sleep_inhibitor_state(
            &self.inner.config,
            &self.inner.pty,
            &self.inner.sleep_inhibitor,
        );
    }

    pub fn config_path(&self) -> Option<String> {
        self.inner
            .config_path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned())
    }

    pub fn update_config(&self, mut next: AppConfig) -> Result<AppConfig, EngineError> {
        next.font_size = next.font_size.clamp(9, 28);
        next.scrollback_cap_bytes = next.scrollback_cap_bytes.clamp(64 * 1024, 64 * 1024 * 1024);
        if next.font_family.trim().is_empty() {
            next.font_family = AppConfig::default().font_family;
        }
        let next_presets = Self::load_effective_presets(&next, self.inner.agents_path.as_deref())?;
        {
            let _write_guard = self.inner.config_write_lock.lock();
            if let Some(path) = &self.inner.config_path {
                save_config(path, &next)?;
            }
            self.inner.config.store(Arc::new(next.clone()));
            *self.inner.presets.write() = next_presets;
        }
        self.sync_sleep_inhibitor();
        let _ = self.inner.events_tx.send(EngineEvent::ConfigReloaded);
        Ok(next)
    }

    pub fn reload_config_from_disk(&self) -> Result<AppConfig, EngineError> {
        let Some(path) = &self.inner.config_path else {
            return Ok(self.config());
        };
        let loaded = load_or_create_config(path)?;
        let next_presets =
            Self::load_effective_presets(&loaded, self.inner.agents_path.as_deref())?;
        let changed = {
            let _write_guard = self.inner.config_write_lock.lock();
            let current = self.inner.config.load();
            if **current == loaded {
                false
            } else {
                self.inner.config.store(Arc::new(loaded.clone()));
                true
            }
        };
        *self.inner.presets.write() = next_presets;
        self.sync_sleep_inhibitor();
        if changed {
            let _ = self.inner.events_tx.send(EngineEvent::ConfigReloaded);
        }
        Ok(loaded)
    }

    pub fn presets(&self) -> Vec<AgentPreset> {
        self.inner.presets.read().clone()
    }

    pub fn list_shells(&self) -> Vec<ShellOption> {
        let default_shell = self.inner.config.load().default_shell.clone();
        engine_pty::detect_shells(default_shell.as_deref())
    }

    pub fn add_project(&self, path: PathBuf) -> Result<ProjectInfo, EngineError> {
        let (root, name, kind) = match verify_git_repo(&path) {
            Ok((root, name)) => (root, name, "git"),
            Err(engine_git::GitError::NotARepo(_)) if path.is_dir() => {
                let root = normalize_host_path(&path);
                let name = root
                    .file_name()
                    .and_then(|n| n.to_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("folder")
                    .to_string();
                (root, name, "folder")
            }
            Err(err) => return Err(err.into()),
        };
        let root_str = root.to_string_lossy().into_owned();
        let project = self
            .inner
            .store
            .upsert_project(&name, &root_str, kind, now_epoch_ms())?;
        // Pre-populate worktree metadata for existing git worktrees or folder workspace immediately.
        let _ = self.list_worktrees(Some(&project.id));
        Ok(project)
    }

    pub fn list_projects(&self) -> Result<Vec<ProjectInfo>, EngineError> {
        Ok(self.inner.store.list_projects()?)
    }

    pub fn touch_project(&self, project_id: &str) -> Result<Vec<ProjectInfo>, EngineError> {
        self.inner.store.touch_project(project_id, now_epoch_ms())?;
        self.list_projects()
    }

    pub fn remove_project(&self, project_id: &str) -> Result<(), EngineError> {
        let worktrees = self.list_worktrees(Some(project_id)).unwrap_or_default();
        for wt in worktrees {
            let closed = self.inner.pty.close_sessions_for_worktree(&wt.id);
            for sid in closed {
                self.inner.file_locks.release_session(&sid);
                self.inner.trackers.lock().remove(&sid);
                let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
                    session_id: sid,
                    exit_code: None,
                    diagnostics: None,
                });
            }
        }
        if !self.inner.store.remove_project(project_id)? {
            return Err(EngineError::NotFound(format!("project {project_id}")));
        }
        self.inner
            .file_locks
            .remove_where(|l| l.project_id == project_id);
        self.sync_sleep_inhibitor();
        Ok(())
    }

    pub fn list_project_branches(&self, project_id: &str) -> Result<Vec<String>, EngineError> {
        let project = self
            .inner
            .store
            .get_project(project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {project_id}")))?;
        if project.kind == "folder" {
            return Ok(Vec::new());
        }
        Ok(list_local_branches(Path::new(&project.path))?)
    }

    pub fn list_worktrees(
        &self,
        project_id: Option<&str>,
    ) -> Result<Vec<WorktreeInfo>, EngineError> {
        let projects = match project_id {
            Some(pid) => match self.inner.store.get_project(pid)? {
                Some(proj) => vec![proj],
                None => return Err(EngineError::NotFound(format!("project {pid}"))),
            },
            None => self.inner.store.list_projects()?,
        };

        let mut all = Vec::new();
        for proj in projects {
            if proj.kind == "folder" {
                if let Ok(folder_wt) = self.materialize_folder_worktree(&proj) {
                    all.push(folder_wt);
                }
                continue;
            }
            let records = match git_list_worktrees(Path::new(&proj.path)) {
                Ok(records) => records,
                Err(engine_git::GitError::NotARepo(_)) if Path::new(&proj.path).is_dir() => {
                    if let Ok(folder_wt) = self.materialize_folder_worktree(&proj) {
                        all.push(folder_wt);
                    }
                    continue;
                }
                Err(err) => return Err(err.into()),
            };
            let mut proj_worktrees = Vec::new();
            for rec in records {
                if let Ok(info) = self.materialize_worktree(&proj.id, rec) {
                    proj_worktrees.push(info);
                }
            }
            proj_worktrees.sort_by(|a, b| {
                b.is_main
                    .cmp(&a.is_main)
                    .then_with(|| text_order::sidebar_cmp(&a.label, &b.label))
            });
            all.extend(proj_worktrees);
        }
        Ok(all)
    }

    pub fn create_worktree(
        &self,
        project_id: &str,
        branch: &str,
        base_ref: Option<String>,
        label: Option<String>,
    ) -> Result<WorktreeInfo, EngineError> {
        let project = self
            .inner
            .store
            .get_project(project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {project_id}")))?;
        if project.kind == "folder" {
            return Err(EngineError::InvalidPath(
                "Folder projects do not support Git worktrees. Initialize a Git repository first."
                    .into(),
            ));
        }
        let _ = self.inner.store.touch_project(project_id, now_epoch_ms());

        let short_id = &project.id[..project.id.len().min(8)];
        let project_slug = engine_git::sanitize_worktree_dir_name(&project.name);
        let parent_dir = self
            .inner
            .worktrees_root
            .join(format!("{project_slug}-{short_id}"));

        let record = git_create_worktree(
            Path::new(&project.path),
            &parent_dir,
            branch,
            base_ref.as_deref(),
        )?;
        let default_label = label
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&record.branch)
            .to_string();

        let meta = self.inner.store.ensure_worktree_meta(
            &project.id,
            &default_label,
            &record.path_display,
            now_epoch_ms(),
        )?;
        if label.as_deref().is_some_and(|s| !s.trim().is_empty()) && meta.label != default_label {
            let _ = self
                .inner
                .store
                .rename_worktree_label(&meta.id, &default_label);
        }

        let info = WorktreeInfo {
            id: meta.id,
            project_id: project.id,
            label: default_label,
            path: record.path_display,
            branch: record.branch,
            is_main: record.is_main,
            status: record.status,
        };
        let _ = self.inner.events_tx.send(EngineEvent::WorktreeUpdated {
            worktree: info.clone(),
        });
        Ok(info)
    }

    pub fn rename_worktree(
        &self,
        worktree_id: &str,
        new_label: &str,
    ) -> Result<WorktreeInfo, EngineError> {
        let trimmed = new_label.trim();
        if trimmed.is_empty() {
            return Err(EngineError::InvalidPath(
                "worktree label cannot be empty".into(),
            ));
        }
        if !self
            .inner
            .store
            .rename_worktree_label(worktree_id, trimmed)?
        {
            return Err(EngineError::NotFound(format!("worktree {worktree_id}")));
        }
        let refreshed = self.refresh_worktree_status(worktree_id)?;
        let _ = self.inner.events_tx.send(EngineEvent::WorktreeUpdated {
            worktree: refreshed.clone(),
        });
        Ok(refreshed)
    }

    pub fn refresh_worktree_status(&self, worktree_id: &str) -> Result<WorktreeInfo, EngineError> {
        let meta = self
            .inner
            .store
            .get_worktree_meta(worktree_id)?
            .ok_or_else(|| EngineError::NotFound(format!("worktree {worktree_id}")))?;
        let project = self
            .inner
            .store
            .get_project(&meta.project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {}", meta.project_id)))?;
        if project.kind == "folder" {
            let info = self.materialize_folder_worktree(&project)?;
            let _ = self.inner.events_tx.send(EngineEvent::WorktreeUpdated {
                worktree: info.clone(),
            });
            return Ok(info);
        }
        let wt_path = Path::new(&meta.path);
        let key = path_comparison_key(wt_path);
        let all = git_list_worktrees(Path::new(&project.path))?;
        let Some(rec) = all
            .into_iter()
            .find(|r| path_comparison_key(&r.path) == key)
        else {
            return Err(EngineError::NotFound(format!("worktree {worktree_id}")));
        };
        let info = WorktreeInfo {
            id: meta.id,
            project_id: meta.project_id,
            label: meta.label,
            path: rec.path_display,
            branch: rec.branch,
            is_main: rec.is_main,
            status: rec.status,
        };
        let _ = self.inner.events_tx.send(EngineEvent::WorktreeUpdated {
            worktree: info.clone(),
        });
        Ok(info)
    }

    pub fn delete_worktree(&self, worktree_id: &str, force: bool) -> Result<(), EngineError> {
        let meta = self
            .inner
            .store
            .get_worktree_meta(worktree_id)?
            .ok_or_else(|| EngineError::NotFound(format!("worktree {worktree_id}")))?;
        let project = self
            .inner
            .store
            .get_project(&meta.project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {}", meta.project_id)))?;
        if project.kind == "folder" {
            return Err(EngineError::Git(
                engine_git::GitError::CannotDeleteMainWorktree,
            ));
        }

        // Validate dirty / main checks before tearing down active user shells!
        let wt_path = Path::new(&meta.path);
        let repo_root = Path::new(&project.path);
        let existing = git_list_worktrees(repo_root)?;
        let target_key = path_comparison_key(wt_path);
        if let Some(found) = existing
            .iter()
            .find(|w| path_comparison_key(&w.path) == target_key)
        {
            if found.is_main {
                return Err(EngineError::Git(
                    engine_git::GitError::CannotDeleteMainWorktree,
                ));
            }
            if !force && found.path.is_dir() {
                let status = get_status_summary(&found.path)?;
                if status.dirty {
                    return Err(EngineError::Git(engine_git::GitError::DirtyWorktree {
                        changed_files: status.changed_files,
                    }));
                }
            }
        }

        // Terminate shells inside this worktree before `git worktree remove` deletes the directory.
        let closed_sessions = self.inner.pty.close_sessions_for_worktree(worktree_id);
        for sid in closed_sessions {
            self.inner.file_locks.release_session(&sid);
            self.inner.trackers.lock().remove(&sid);
            let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
                session_id: sid,
                exit_code: None,
                diagnostics: None,
            });
        }

        git_delete_worktree(repo_root, wt_path, force)?;
        self.inner.file_index_cache.lock().remove(worktree_id);
        let _ = self.inner.store.delete_worktree_meta(worktree_id)?;
        self.inner
            .file_locks
            .remove_where(|l| l.worktree_id == worktree_id);
        Ok(())
    }

    /// Watches `worktree_id` (exclusively) with a debounced FS/Git index watcher.
    pub fn watch_worktree(&self, worktree_id: Option<&str>) -> Result<(), EngineError> {
        match worktree_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(wt_id) => {
                let path = self.worktree_path_by_id(wt_id)?;
                self.inner.watcher.watch(wt_id.to_string(), path);
            }
            None => self.inner.watcher.clear(),
        }
        Ok(())
    }

    pub fn worktree_path_by_id(&self, worktree_id: &str) -> Result<PathBuf, EngineError> {
        let meta = self
            .inner
            .store
            .get_worktree_meta(worktree_id)?
            .ok_or_else(|| EngineError::NotFound(format!("worktree {worktree_id}")))?;
        let wt_path = PathBuf::from(meta.path);
        if !wt_path.is_dir() {
            return Err(EngineError::InvalidPath(format!(
                "worktree directory missing: {}",
                wt_path.display()
            )));
        }
        Ok(wt_path)
    }

    fn emit_git_refresh(
        &self,
        worktree_id: &str,
        wt_path: &Path,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let details = git_get_worktree_details(wt_path)?;
        let _ = self.refresh_worktree_status(worktree_id);
        let _ = self.inner.events_tx.send(EngineEvent::GitChanged {
            worktree_id: worktree_id.to_string(),
        });
        Ok(details)
    }

    fn is_folder_worktree(&self, worktree_id: &str) -> Result<bool, EngineError> {
        let Some(meta) = self.inner.store.get_worktree_meta(worktree_id)? else {
            return Ok(false);
        };
        let Some(proj) = self.inner.store.get_project(&meta.project_id)? else {
            return Ok(false);
        };
        Ok(proj.kind == "folder")
    }

    pub fn git_details(&self, worktree_id: &str) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        if self.is_folder_worktree(worktree_id)? {
            return Ok(GitWorktreeDetails {
                branch: "folder".into(),
                upstream: None,
                ahead: 0,
                behind: 0,
                changes: Vec::new(),
            });
        }
        match git_get_worktree_details(&wt_path) {
            Ok(details) => Ok(details),
            Err(engine_git::GitError::NotARepo(_)) => Ok(GitWorktreeDetails {
                branch: "folder".into(),
                upstream: None,
                ahead: 0,
                behind: 0,
                changes: Vec::new(),
            }),
            Err(err) => Err(err.into()),
        }
    }

    pub fn git_file_diff(
        &self,
        worktree_id: &str,
        rel_path: &str,
        staged: bool,
        untracked: bool,
    ) -> Result<FileDiff, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        Ok(git_get_file_diff(&wt_path, rel_path, staged, untracked)?)
    }

    pub fn git_stage_file(
        &self,
        worktree_id: &str,
        rel_path: &str,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        git_stage_file(&wt_path, rel_path)?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_unstage_file(
        &self,
        worktree_id: &str,
        rel_path: &str,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        git_unstage_file(&wt_path, rel_path)?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_discard_file(
        &self,
        worktree_id: &str,
        rel_path: &str,
        untracked: bool,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        self.with_editor_access(
            worktree_id,
            &wt_path,
            || Ok(vec![rel_path.into()]),
            || Ok(git_discard_file(&wt_path, rel_path, untracked)?),
        )?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_stage_hunk(
        &self,
        worktree_id: &str,
        patch: &str,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        git_stage_hunk(&wt_path, patch)?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_unstage_hunk(
        &self,
        worktree_id: &str,
        patch: &str,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        git_unstage_hunk(&wt_path, patch)?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_discard_hunk(
        &self,
        worktree_id: &str,
        patch: &str,
    ) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        self.with_editor_access(
            worktree_id,
            &wt_path,
            || Ok(engine_git::diff::discard_paths(&wt_path, patch)?),
            || Ok(git_discard_hunk(&wt_path, patch)?),
        )?;
        self.emit_git_refresh(worktree_id, &wt_path)
    }

    pub fn git_commit(
        &self,
        worktree_id: &str,
        message: &str,
    ) -> Result<(String, GitWorktreeDetails), EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        let summary = git_commit_staged(&wt_path, message)?;
        let details = self.emit_git_refresh(worktree_id, &wt_path)?;
        Ok((summary, details))
    }

    pub fn list_dir(
        &self,
        worktree_id: &str,
        rel_dir: &str,
    ) -> Result<Vec<FileTreeEntry>, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        files::list_worktree_dir(&wt_path, rel_dir)
    }

    pub fn list_worktree_files(
        &self,
        worktree_id: &str,
        limit: usize,
    ) -> Result<Vec<FileTreeEntry>, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        let entries = files::list_worktree_files_flat(&wt_path, limit)?;
        if limit >= 2500 {
            self.inner
                .file_index_cache
                .lock()
                .insert(worktree_id.to_string(), Arc::new(entries.clone()));
        }
        Ok(entries)
    }

    /// Parses `<path>:<line>:<col>` in Rust and ranks cached worktree files via fuzzy search.
    pub fn search_worktree_files(
        &self,
        worktree_id: &str,
        query: &str,
        limit: usize,
    ) -> Result<QuickOpenSearchResult, EngineError> {
        let target = quick_open::parse_quick_open_query_target(query);
        let is_absolute_path = quick_open::is_quick_open_absolute_path(&target.path_query);
        if is_absolute_path {
            return Ok(QuickOpenSearchResult {
                target,
                is_absolute_path: true,
                total_matches: 0,
                matches: Vec::new(),
            });
        }
        let cached = self.inner.file_index_cache.lock().get(worktree_id).cloned();
        let entries = match cached {
            Some(list) => list,
            None => {
                let wt_path = self.worktree_path_by_id(worktree_id)?;
                let fresh = Arc::new(files::list_worktree_files_flat(&wt_path, 20_000)?);
                self.inner
                    .file_index_cache
                    .lock()
                    .insert(worktree_id.to_string(), fresh.clone());
                fresh
            }
        };
        let cap = limit.clamp(1, 200);
        let (total_matches, matches) =
            quick_open::rank_file_entries(&target.path_query, &entries, cap);
        Ok(QuickOpenSearchResult {
            target,
            is_absolute_path: false,
            total_matches,
            matches,
        })
    }

    /// Local literal search. No watcher, persisted content index or external process.
    pub fn search_contents(
        &self,
        worktree_id: &str,
        query: &str,
    ) -> Result<(Vec<(String, usize, String)>, bool), EngineError> {
        let needle = query.trim().to_lowercase();
        let mut hits = Vec::new();
        if needle.is_empty() || needle.len() > 512 {
            return Ok((hits, false));
        }
        let root = self.worktree_path_by_id(worktree_id)?;
        let entries = files::list_worktree_files_flat(&root, 5000)?;
        let mut limited = entries.len() >= 5000;
        let mut budget: u64 = 32 * 1024 * 1024;
        for entry in entries {
            if entry.is_dir || entry.size > 512 * 1024 {
                limited = true;
                continue;
            }
            if entry.size > budget || hits.len() >= 100 {
                limited = true;
                break;
            }
            budget -= entry.size;
            let Ok(doc) = files::read_worktree_file(&root, &entry.path) else { continue };
            if doc.is_binary { continue; }
            limited |= doc.truncated;
            for (n, line) in doc.content.lines().enumerate() {
                if line.to_lowercase().contains(&needle) {
                    hits.push((entry.path.clone(), n + 1, line.trim().chars().take(180).collect()));
                    if hits.len() >= 100 {
                        limited = true;
                        break;
                    }
                }
            }
        }
        Ok((hits, limited))
    }

    pub fn read_file(
        &self,
        worktree_id: &str,
        rel_path: &str,
    ) -> Result<FileDocument, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        files::read_worktree_file(&wt_path, rel_path)
    }

    pub fn write_file(
        &self,
        worktree_id: &str,
        rel_path: &str,
        content: &str,
    ) -> Result<FileDocument, EngineError> {
        self.write_file_checked(worktree_id, rel_path, content, None)
    }

    /// Compare the editor's original text with disk after a worker hands a file back.
    pub fn write_file_checked(
        &self,
        worktree_id: &str,
        rel_path: &str,
        content: &str,
        original: Option<&str>,
    ) -> Result<FileDocument, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        let doc = self.with_editor_access(worktree_id, &wt_path, || Ok(vec![rel_path.into()]), || {
            if let Some(expected) = original {
                let disk = files::read_worktree_file(&wt_path, rel_path)?;
                if disk.truncated || disk.is_binary || disk.content != expected {
                    return Err(EngineError::FileLock(format!(
                        "{rel_path} changed on disk. Copy your draft and reopen the file before merging."
                    )));
                }
            }
            files::write_worktree_file(&wt_path, rel_path, content)
        })?;
        self.inner.file_index_cache.lock().remove(worktree_id);
        let _ = self.emit_git_refresh(worktree_id, &wt_path);
        Ok(doc)
    }

    fn materialize_folder_worktree(
        &self,
        project: &ProjectInfo,
    ) -> Result<WorktreeInfo, EngineError> {
        let meta = self.inner.store.ensure_worktree_meta(
            &project.id,
            &project.name,
            &project.path,
            now_epoch_ms(),
        )?;
        Ok(WorktreeInfo {
            id: meta.id,
            project_id: project.id.clone(),
            label: meta.label,
            path: project.path.clone(),
            branch: "folder".into(),
            is_main: true,
            status: WorktreeStatusSummary {
                branch: "folder".into(),
                ahead: 0,
                behind: 0,
                dirty: false,
                changed_files: 0,
            },
        })
    }

    fn materialize_worktree(
        &self,
        project_id: &str,
        rec: GitWorktreeRecord,
    ) -> Result<WorktreeInfo, EngineError> {
        let default_label = if rec.is_main {
            format!("{} (main)", rec.branch)
        } else {
            rec.branch.clone()
        };
        let meta = self.inner.store.ensure_worktree_meta(
            project_id,
            &default_label,
            &rec.path_display,
            now_epoch_ms(),
        )?;
        Ok(WorktreeInfo {
            id: meta.id,
            project_id: project_id.to_string(),
            label: meta.label,
            path: rec.path_display,
            branch: rec.branch,
            is_main: rec.is_main,
            status: rec.status,
        })
    }

    pub fn set_notifications_muted(&self, muted: bool) -> Result<AppConfig, EngineError> {
        let updated = {
            let _write_guard = self.inner.config_write_lock.lock();
            let mut cfg = (**self.inner.config.load()).clone();
            cfg.notifications_muted = muted;
            if let Some(path) = &self.inner.config_path {
                save_config(path, &cfg)?;
            }
            self.inner.config.store(Arc::new(cfg.clone()));
            cfg
        };
        let _ = self.inner.events_tx.send(EngineEvent::ConfigReloaded);
        Ok(updated)
    }

    pub fn spawn_terminal(
        &self,
        worktree_id: Option<String>,
        cwd: Option<PathBuf>,
        shell_id: Option<String>,
        cols: u16,
        rows: u16,
        title: Option<String>,
    ) -> Result<TerminalSessionInfo, EngineError> {
        let cfg = self.inner.config.load();
        let resolved_shell =
            engine_pty::resolve_shell(shell_id.as_deref(), cfg.default_shell.as_deref());
        let (wt_id, working_dir) = self.resolve_working_dir(worktree_id.as_deref(), cwd)?;

        self.spawn_tracked_session(
            wt_id,
            working_dir,
            resolved_shell.program,
            resolved_shell.args,
            Vec::new(),
            cols,
            rows,
            title.or(Some(resolved_shell.label)),
            None,
            None,
            false,
        )
    }

    pub fn terminal_diagnostics(
        &self,
        session_id: &str,
    ) -> Result<TerminalDiagnostics, EngineError> {
        self.inner
            .pty
            .diagnostics(session_id)
            .map_err(EngineError::from)
    }

    pub fn launch_agent(
        &self,
        worktree_id: &str,
        preset_id: &str,
        prompt: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalSessionInfo, EngineError> {
        self.launch_agent_with_options(
            worktree_id,
            preset_id,
            prompt,
            false,
            false,
            None,
            cols,
            rows,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn launch_agent_with_options(
        &self,
        worktree_id: &str,
        preset_id: &str,
        prompt: Option<String>,
        resume: bool,
        yolo: bool,
        launch_mode_override: Option<LaunchMode>,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalSessionInfo, EngineError> {
        let preset = self
            .inner
            .presets
            .read()
            .iter()
            .find(|p| p.id == preset_id)
            .cloned()
            .ok_or_else(|| engine_agents::AgentError::PresetNotFound(preset_id.to_string()))?;

        let cfg = self.inner.config.load();
        let (wt_id, working_dir) = self.resolve_working_dir(Some(worktree_id), None)?;
        let mut effective_preset = preset.clone();
        if let Some(cmd_override) = cfg
            .agents
            .cmd_overrides
            .get(preset_id)
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            effective_preset.command = cmd_override.to_string();
        }
        let perm_str = cfg
            .agents
            .permission_overrides
            .get(preset_id)
            .map(String::as_str)
            .unwrap_or(cfg.agents.permission_default.as_str());
        let perm_choice = AgentPermissionChoice::parse(perm_str);

        let mut prefix_args: Vec<String> = Vec::new();
        let account_env = accounts::active_account_env_for_preset(preset_id, &cfg.accounts);
        if preset_id == "codex"
            && (cfg.agents.codex_terminal_isolation
                || (cfg!(windows) && account_env.contains_key("CODEX_HOME")))
        {
            let has_no_daemon =
                effective_preset.args.iter().any(|a| a == "--no-daemon")
                    || cfg.agents.default_args.get(preset_id).is_some_and(|raw| {
                        parse_shell_args(raw).iter().any(|a| a == "--no-daemon")
                    });
            if !has_no_daemon {
                prefix_args.push("--no-daemon".to_string());
            }
        }
        if !yolo {
            prefix_args.extend(
                agent_permission_args(preset_id, perm_choice)
                    .iter()
                    .map(|s| (*s).to_string()),
            );
        } else if effective_preset.yolo_args.is_empty() {
            prefix_args.extend(
                agent_permission_args(preset_id, AgentPermissionChoice::FullAccess)
                    .iter()
                    .map(|s| (*s).to_string()),
            );
        }
        if let Some(extra_raw) = cfg.agents.default_args.get(preset_id) {
            prefix_args.extend(parse_shell_args(extra_raw));
        }
        if !prefix_args.is_empty() {
            prefix_args.extend(effective_preset.args);
            effective_preset.args = prefix_args;
        }
        for (k, v) in agent_permission_env(preset_id, perm_choice) {
            effective_preset.env.insert(k, v);
        }
        if let Some(extra_env) = cfg.agents.default_env.get(preset_id) {
            for (k, v) in extra_env {
                effective_preset.env.insert(k.clone(), v.clone());
            }
        }
        for (k, v) in account_env {
            effective_preset.env.insert(k, v);
        }

        let prompt = match prompt {
            Some(text) if preset_id != "shell" && !text.trim().is_empty() && worktree_id != "default" =>
                Some(self.with_project_memory(worktree_id, text)?),
            other => other,
        };
        let invocation = build_launch_invocation_with_options(
            &effective_preset,
            &LaunchOptions {
                prompt: prompt.as_deref(),
                resume,
                yolo,
                launch_mode_override,
                extra_args: &[],
            },
        );

        let (program, args) = if effective_preset.command == "auto" {
            let shell = engine_pty::resolve_shell(None, cfg.default_shell.as_deref());
            let mut merged_args = shell.args;
            merged_args.extend(invocation.args);
            (shell.program, merged_args)
        } else {
            if engine_pty::resolve_program_path(&invocation.program).is_none() {
                return Err(EngineError::Agent(
                    engine_agents::AgentError::InvalidPreset(format!(
                        "Agent CLI '{}' ({}) is not installed or not found on PATH. Install it or set a custom command path in Settings -> Agents.",
                        invocation.program, effective_preset.name
                    )),
                ));
            }
            (invocation.program, invocation.args)
        };

        let info = self.spawn_tracked_session(
            wt_id,
            working_dir,
            program,
            args,
            invocation.env,
            cols,
            rows,
            Some(effective_preset.name.clone()),
            Some(&effective_preset),
            Some(invocation.launch_mode),
            prompt.as_deref().is_some_and(|s| !s.trim().is_empty()),
        )?;

        if let Some(stdin_line) = invocation.stdin_prompt {
            let _ = self.write_terminal(&info.id, stdin_line.as_bytes());
        }

        Ok(info)
    }

    /// Runs the official per-OS CLI installer for `preset_id` inside a live terminal session.
    pub fn install_agent_cli(
        &self,
        worktree_id: Option<&str>,
        preset_id: &str,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalSessionInfo, EngineError> {
        let spec = check_agent_install_prereq(preset_id)
            .map_err(|msg| EngineError::Agent(engine_agents::AgentError::InvalidPreset(msg)))?;
        let (wt_id, working_dir) = self.resolve_working_dir(worktree_id, None)?;
        self.spawn_tracked_session(
            wt_id,
            working_dir,
            spec.program,
            spec.args,
            Vec::new(),
            cols,
            rows,
            Some(format!("Install {}", spec.display_name)),
            None,
            None,
            false,
        )
    }

    pub fn fan_out_agents(
        &self,
        project_id: &str,
        preset_ids: Vec<String>,
        prompt: String,
        base_ref: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<FanOutResult, EngineError> {
        let clean_prompt = prompt.trim().to_string();
        if clean_prompt.is_empty() {
            return Err(EngineError::Agent(
                engine_agents::AgentError::InvalidPreset("fan-out prompt cannot be empty".into()),
            ));
        }
        if preset_ids.is_empty() {
            return Err(EngineError::Agent(
                engine_agents::AgentError::InvalidPreset("select at least one agent preset".into()),
            ));
        }

        {
            let presets = self.inner.presets.read();
            for pid in &preset_ids {
                if !presets.iter().any(|p| &p.id == pid) {
                    return Err(EngineError::Agent(
                        engine_agents::AgentError::PresetNotFound(pid.clone()),
                    ));
                }
            }
        }

        let project = self
            .inner
            .store
            .get_project(project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {project_id}")))?;
        if project.kind == "folder" {
            return Err(EngineError::InvalidPath(
                "Fan-Out requires a Git repository to isolate agents across worktrees.".into(),
            ));
        }

        let existing_branches = self.list_project_branches(project_id)?;
        let plans = plan_fanout_worktrees(&clean_prompt, &preset_ids, &existing_branches);
        let mut items = Vec::with_capacity(plans.len());

        for plan in plans {
            let worktree =
                self.create_worktree(project_id, &plan.branch, base_ref.clone(), Some(plan.label))?;
            let session = self.launch_agent(
                &worktree.id,
                &plan.preset_id,
                Some(clean_prompt.clone()),
                cols,
                rows,
            )?;
            items.push(FanOutLaunchItem {
                preset_id: plan.preset_id,
                worktree,
                session,
            });
        }

        Ok(FanOutResult {
            prompt: clean_prompt,
            items,
        })
    }

    fn resolve_working_dir(
        &self,
        worktree_id: Option<&str>,
        cwd: Option<PathBuf>,
    ) -> Result<(String, PathBuf), EngineError> {
        let wt_id = worktree_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("default")
            .to_string();

        let working_dir = match cwd {
            Some(path) => {
                if !path.is_dir() {
                    return Err(EngineError::InvalidPath(format!(
                        "working directory does not exist: {}",
                        path.display()
                    )));
                }
                path
            }
            None => {
                if wt_id != "default" {
                    if let Some(meta) = self.inner.store.get_worktree_meta(&wt_id)? {
                        let wt_path = PathBuf::from(meta.path);
                        if !wt_path.is_dir() {
                            return Err(EngineError::InvalidPath(format!(
                                "worktree directory missing: {}",
                                wt_path.display()
                            )));
                        }
                        wt_path
                    } else {
                        return Err(EngineError::NotFound(format!("worktree {wt_id}")));
                    }
                } else {
                    std::env::current_dir()
                        .or_else(|_| {
                            dirs::home_dir().ok_or_else(|| std::io::Error::other("no home dir"))
                        })
                        .map_err(|e| EngineError::Pty(engine_pty::PtyError::Io(e)))?
                }
            }
        };

        Ok((wt_id, working_dir))
    }

    #[allow(clippy::too_many_arguments)]
    fn spawn_tracked_session(
        &self,
        worktree_id: String,
        cwd: PathBuf,
        program: String,
        args: Vec<String>,
        env: Vec<(String, String)>,
        cols: u16,
        rows: u16,
        title: Option<String>,
        preset: Option<&AgentPreset>,
        launch_mode: Option<LaunchMode>,
        has_prompt: bool,
    ) -> Result<TerminalSessionInfo, EngineError> {
        let scrollback_cap_bytes = self.inner.config.load().scrollback_cap_bytes;
        let session_id = Uuid::new_v4().to_string();
        let initial_title = title.clone().unwrap_or_else(|| program.clone());
        let tracker = Arc::new(Mutex::new(AgentStatusTracker::from_preset(
            preset,
            initial_title,
        )?));
        if has_prompt {
            tracker.lock().submit_prompt();
        }
        self.inner
            .trackers
            .lock()
            .insert(session_id.clone(), Arc::clone(&tracker));

        let output_tap = self.build_output_tap(
            session_id.clone(),
            worktree_id.clone(),
            Arc::clone(&tracker),
        );

        let mut env = env;
        env.push(("KEEL_SESSION_ID".into(), session_id.clone()));
        env.push(("KEEL_WORKTREE_ID".into(), worktree_id.clone()));
        let spawn_res = self.inner.pty.spawn_session(SpawnSessionConfig {
            id: Some(session_id.clone()),
            worktree_id,
            title,
            cwd,
            program,
            args,
            env,
            cols,
            rows,
            scrollback_cap_bytes,
            agent_preset: preset.map(|p| p.id.clone()),
            launch_mode,
            output_tap: Some(output_tap),
        });

        let info = match spawn_res {
            Ok(info) => info,
            Err(err) => {
                self.inner.trackers.lock().remove(&session_id);
                return Err(err.into());
            }
        };

        let _ = self.inner.events_tx.send(EngineEvent::SessionCreated {
            session: info.clone(),
        });
        Ok(info)
    }

    fn build_output_tap(
        &self,
        session_id: String,
        worktree_id: String,
        tracker: Arc<Mutex<AgentStatusTracker>>,
    ) -> OutputTap {
        let pty_weak = Arc::downgrade(&self.inner.pty);
        let cfg_weak = Arc::downgrade(&self.inner.config);
        let sleep_weak = Arc::downgrade(&self.inner.sleep_inhibitor);
        let events_tx = self.inner.events_tx.clone();

        Arc::new(move |chunk: &[u8]| {
            let (prev_title, transition, new_title) = {
                let mut guard = tracker.lock();
                let prev_title = guard.last_title().to_string();
                let transition = guard.ingest_bytes(chunk);
                let new_title = guard.last_title().to_string();
                (prev_title, transition, new_title)
            };

            if new_title != prev_title && !new_title.trim().is_empty() {
                if let Some(pty) = pty_weak.upgrade() {
                    pty.set_title(&session_id, new_title);
                }
            }

            let Some(t) = transition else {
                return;
            };

            if let Some(pty) = pty_weak.upgrade() {
                pty.set_agent_status(&session_id, t.current);
                if let (Some(cfg), Some(sleep)) = (cfg_weak.upgrade(), sleep_weak.upgrade()) {
                    sync_sleep_inhibitor_state(&cfg, &pty, &sleep);
                }
            }

            let _ = events_tx.send(EngineEvent::AgentStatusChanged {
                session_id: session_id.clone(),
                worktree_id: worktree_id.clone(),
                previous: t.previous,
                current: t.current,
                title: t.title.clone(),
                notification_body: t.notification_body.clone(),
            });

            let muted = cfg_weak
                .upgrade()
                .map(|c| c.load().notifications_muted)
                .unwrap_or(false);
            if !muted && t.should_notify() {
                let body = t
                    .notification_body
                    .clone()
                    .unwrap_or_else(|| match t.current {
                        AgentStatus::NeedsInput => "Agent needs your input".into(),
                        AgentStatus::Done => "Agent finished task".into(),
                        _ => String::new(),
                    });
                let _ = events_tx.send(EngineEvent::AgentNotification {
                    session_id: session_id.clone(),
                    worktree_id: worktree_id.clone(),
                    status: t.current,
                    title: t.title,
                    body,
                });
            }
        })
    }

    pub fn write_terminal(&self, session_id: &str, bytes: &[u8]) -> Result<usize, EngineError> {
        let written = self.inner.pty.write(session_id, bytes)?;
        let tracker = self.inner.trackers.lock().get(session_id).cloned();
        if let Some(tracker) = tracker {
            tracker
                .lock()
                .observe_input(&bytes[..written.min(bytes.len())]);
        }
        Ok(written)
    }

    pub fn resize_terminal(
        &self,
        session_id: &str,
        cols: u16,
        rows: u16,
    ) -> Result<(), EngineError> {
        Ok(self.inner.pty.resize(session_id, cols, rows)?)
    }

    pub fn attach_terminal(&self, session_id: &str) -> Result<AttachedStream, EngineError> {
        let cap = self.inner.config.load().scrollback_cap_bytes;
        Ok(self.inner.pty.attach(session_id, cap)?)
    }

    pub fn detach_terminal(
        &self,
        session_id: &str,
        subscriber_id: Option<u64>,
    ) -> Result<(), EngineError> {
        Ok(self.inner.pty.detach(session_id, subscriber_id)?)
    }

    pub fn close_terminal(&self, session_id: &str) -> Result<(), EngineError> {
        self.inner.trackers.lock().remove(session_id);
        self.inner.pty.close_session(session_id)?;
        self.inner.file_locks.release_session(session_id);
        self.sync_sleep_inhibitor();
        let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
            session_id: session_id.to_string(),
            exit_code: None,
            diagnostics: None,
        });
        Ok(())
    }

    pub fn list_terminals(&self, worktree_id: Option<&str>) -> Vec<TerminalSessionInfo> {
        self.inner.pty.list_sessions(worktree_id)
    }

    pub fn get_terminal(&self, session_id: &str) -> Result<TerminalSessionInfo, EngineError> {
        Ok(self.inner.pty.get_info(session_id)?)
    }

    pub fn get_layout(&self, worktree_id: &str) -> Result<Option<String>, EngineError> {
        Ok(self.inner.store.get_layout(worktree_id)?)
    }

    pub fn save_layout(&self, worktree_id: &str, layout_json: &str) -> Result<(), EngineError> {
        Ok(self.inner.store.save_layout(worktree_id, layout_json)?)
    }

    pub fn list_layouts(&self) -> Result<std::collections::HashMap<String, String>, EngineError> {
        Ok(self.inner.store.list_layouts()?)
    }

    pub fn hud_snapshot(&self) -> ResourceHudSnapshot {
        let (rss, cpu) = {
            let mut sys = self.inner.sys.lock();
            sys.refresh_processes_specifics(
                ProcessesToUpdate::Some(&[self.inner.pid]),
                true,
                ProcessRefreshKind::nothing().with_memory().with_cpu(),
            );
            sys.process(self.inner.pid)
                .map(|p| (p.memory(), p.cpu_usage()))
                .unwrap_or((0, 0.0))
        };

        // Measure descendant tree memory transiently without computing per-process CPU or
        // retaining unrelated OS process records inside EngineInner between ticks.
        let mut tree_sys = System::new();
        tree_sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_memory(),
        );
        // Index once instead of rescanning every process for each descendant.
        let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
        for (&pid, process) in tree_sys.processes() {
            if let Some(parent) = process.parent() {
                children.entry(parent).or_default().push(pid);
            }
        }
        let mut total_tree_rss_bytes = 0;
        let mut frontier = vec![self.inner.pid];
        while let Some(pid) = frontier.pop() {
            if let Some(process) = tree_sys.process(pid) {
                total_tree_rss_bytes += process.memory();
            }
            // Each PID has one parent. Remove consumed edges and guard against PID reuse.
            if let Some(group) = children.remove(&pid) {
                frontier.extend(group.into_iter().filter(|child| *child != self.inner.pid));
            }
        }

        let sessions = self.inner.pty.list_sessions(None);
        let session_count = sessions.len();
        let mut total_buffer_bytes = 0usize;
        let mut per_session_buffers = Vec::with_capacity(session_count);
        for s in sessions {
            total_buffer_bytes = total_buffer_bytes.saturating_add(s.buffer_bytes);
            per_session_buffers.push(SessionBufferStat {
                session_id: s.id,
                worktree_id: s.worktree_id,
                title: s.title,
                buffer_bytes: s.buffer_bytes,
                buffer_capacity: s.buffer_capacity,
            });
        }

        ResourceHudSnapshot {
            process_rss_bytes: rss,
            total_tree_rss_bytes,
            process_cpu_percent: cpu,
            session_count,
            total_buffer_bytes,
            per_session_buffers,
        }
    }

    pub async fn handle_rpc(&self, req: RpcRequest) -> RpcResponse {
        match req {
            RpcRequest::ProjectMemory {session_id} => match self.session_notes(&session_id) {
                Ok(notes)=>RpcResponse::ProjectMail{lines:vec![notes]},
                Err(err)=>RpcResponse::Error{code:"memory_failed".into(),message:err.to_string()},
            },
            RpcRequest::ProjectMail {session_id,message} => match self.project_mail(&session_id,message) {
                Ok(lines)=>RpcResponse::ProjectMail{lines},
                Err(err)=>RpcResponse::Error{code:"mail_failed".into(),message:err.to_string()},
            },
            RpcRequest::FileLocks { session_id, action } => {
                match self.session_file_locks(&session_id, action) {
                    Ok(locks) => RpcResponse::FileLocks { locks },
                    Err(err) => RpcResponse::Error {
                        code: "file_lock_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::Status => RpcResponse::Status {
                protocol_version: PROTOCOL_VERSION,
                hud: self.hud_snapshot(),
            },
            RpcRequest::WorktreeList { project_id } => {
                match self.list_worktrees(project_id.as_deref()) {
                    Ok(worktrees) => RpcResponse::Worktrees { worktrees },
                    Err(err) => RpcResponse::Error {
                        code: "worktree_list_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::WorktreeCreate {
                project_id,
                branch,
                base_ref,
                label,
            } => {
                let resolved_project =
                    match project_id {
                        Some(pid) if !pid.trim().is_empty() => Ok(pid),
                        _ => match self.list_projects() {
                            Ok(list) => list.into_iter().next().map(|p| p.id).ok_or_else(|| {
                                EngineError::NotFound("no project added yet".into())
                            }),
                            Err(e) => Err(e),
                        },
                    };
                match resolved_project
                    .and_then(|pid| self.create_worktree(&pid, &branch, base_ref, label))
                {
                    Ok(worktree) => RpcResponse::WorktreeCreated { worktree },
                    Err(err) => RpcResponse::Error {
                        code: "worktree_create_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::WorktreeDelete { worktree_id, force } => {
                match self.delete_worktree(&worktree_id, force) {
                    Ok(()) => RpcResponse::WorktreeDeleted { worktree_id },
                    Err(err) => RpcResponse::Error {
                        code: "worktree_delete_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::TermList { worktree_id } => RpcResponse::Terminals {
                sessions: self.list_terminals(worktree_id.as_deref()),
            },
            RpcRequest::TermSend { session_id, data } => {
                match self.write_terminal(&session_id, data.as_bytes()) {
                    Ok(bytes_written) => RpcResponse::TermSent {
                        session_id,
                        bytes_written,
                    },
                    Err(err) => RpcResponse::Error {
                        code: "term_send_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::TermRead {
                session_id,
                max_bytes,
                head_tail,
                screen,
            } => {
                let limit = max_bytes.unwrap_or(64 * 1024);
                let result = if screen {
                    self.inner.pty.read_screen(&session_id)
                } else if head_tail {
                    self.inner
                        .pty
                        .read_head_tail(&session_id, limit)
                        .map(|(bytes, truncated)| {
                            (String::from_utf8_lossy(&bytes).into_owned(), truncated)
                        })
                } else {
                    self.inner
                        .pty
                        .read_tail(&session_id, limit)
                        .map(|(bytes, truncated)| {
                            (String::from_utf8_lossy(&bytes).into_owned(), truncated)
                        })
                };
                match result {
                    Ok((text, truncated)) => RpcResponse::TermOutput {
                        session_id,
                        text,
                        truncated,
                    },
                    Err(err) => RpcResponse::Error {
                        code: "term_read_failed".into(),
                        message: err.to_string(),
                    },
                }
            }
            RpcRequest::AgentLaunch {
                worktree_id,
                preset_id,
                prompt,
            } => match self.launch_agent(&worktree_id, &preset_id, prompt, 100, 30) {
                Ok(session) => RpcResponse::AgentLaunched { session },
                Err(err) => RpcResponse::Error {
                    code: "agent_launch_failed".into(),
                    message: err.to_string(),
                },
            },
        }
    }

    pub fn onboarding_status(&self) -> onboarding::OnboardingProgressSnapshot {
        let cfg = self.inner.config.load();
        let projects = self.list_projects().unwrap_or_default();
        let worktrees = self.list_worktrees(None).unwrap_or_default();
        let non_main_wts = worktrees.iter().filter(|w| !w.is_main).count();
        onboarding::compute_onboarding_progress(&cfg, projects.len(), non_main_wts)
    }

    pub fn mark_onboarding_step(
        &self,
        step_id: &str,
        done: bool,
    ) -> Result<onboarding::OnboardingProgressSnapshot, EngineError> {
        let mut next = self.config();
        next.onboarding.completed_steps.retain(|s| s != step_id);
        if done {
            next.onboarding.completed_steps.push(step_id.to_string());
        }
        self.update_config(next)?;
        Ok(self.onboarding_status())
    }

    pub fn detect_agent_catalog_with_wsl(&self) -> (Vec<AgentCatalogStatus>, bool, Vec<String>) {
        let cfg = self.inner.config.load();
        let presets = self.presets();
        let catalog = detect_agent_catalog(&presets, &cfg.agents.cmd_overrides);
        let (wsl_supported, distros) = list_wsl_distros();
        (catalog, wsl_supported, distros)
    }

    pub fn provider_accounts_snapshot(&self) -> accounts::ProviderAccountsSnapshot {
        let cfg = self.inner.config.load();
        let secrets = self
            .inner
            .store
            .list_provider_secret_statuses()
            .unwrap_or_default();
        accounts::build_provider_accounts_snapshot(&cfg.accounts, secrets)
    }

    pub fn add_managed_account(
        &self,
        provider: &str,
        label: Option<String>,
    ) -> Result<accounts::ProviderAccountsSnapshot, EngineError> {
        let created = accounts::create_managed_account_slot(provider, label.as_deref())
            .map_err(|e| EngineError::InvalidPath(e.to_string()))?;
        let mut next = self.config();
        let entry = next
            .accounts
            .provider_order
            .entry(provider.to_string())
            .or_default();
        if !entry.contains(&created.id) {
            entry.push(created.id);
        }
        self.update_config(next)?;
        Ok(self.provider_accounts_snapshot())
    }

    pub fn select_managed_account(
        &self,
        provider: &str,
        account_id: Option<String>,
    ) -> Result<accounts::ProviderAccountsSnapshot, EngineError> {
        let mut next = self.config();
        match account_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
        {
            Some(id) => {
                if accounts::vendor_owned_account_dir(provider, &id).is_none() {
                    return Err(EngineError::InvalidPath(
                        "Add a fresh profile and sign in using the official CLI.".into(),
                    ));
                }
                next.accounts
                    .active_managed_ids
                    .insert(provider.to_string(), id);
            }
            None => {
                next.accounts.active_managed_ids.remove(provider);
            }
        }
        self.update_config(next)?;
        Ok(self.provider_accounts_snapshot())
    }

    pub fn rename_managed_account(
        &self,
        provider: &str,
        account_id: &str,
        display_name: Option<String>,
    ) -> Result<accounts::ProviderAccountsSnapshot, EngineError> {
        let trimmed = display_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string);
        if let Some(ref name) = trimmed {
            if name.encode_utf16().count() > 120 {
                return Err(EngineError::InvalidPath(
                    "Account names can be at most 120 characters.".into(),
                ));
            }
        }
        let mut next = self.config();
        let prov_map = next
            .accounts
            .managed_display_names
            .entry(provider.to_string())
            .or_default();
        if let Some(name) = trimmed {
            prov_map.insert(account_id.to_string(), name);
        } else {
            prov_map.remove(account_id);
        }
        self.update_config(next)?;
        Ok(self.provider_accounts_snapshot())
    }

    pub fn remove_managed_account(
        &self,
        provider: &str,
        account_id: &str,
    ) -> Result<accounts::ProviderAccountsSnapshot, EngineError> {
        let _ = accounts::delete_managed_account_slot(provider, account_id);
        let mut next = self.config();
        if next
            .accounts
            .active_managed_ids
            .get(provider)
            .is_some_and(|id| id == account_id)
        {
            next.accounts.active_managed_ids.remove(provider);
        }
        if let Some(order) = next.accounts.provider_order.get_mut(provider) {
            order.retain(|id| id != account_id);
        }
        if let Some(names) = next.accounts.managed_display_names.get_mut(provider) {
            names.remove(account_id);
        }
        self.update_config(next)?;
        Ok(self.provider_accounts_snapshot())
    }

    pub fn reorder_managed_accounts(
        &self,
        provider: &str,
        ordered_ids: Vec<String>,
    ) -> Result<accounts::ProviderAccountsSnapshot, EngineError> {
        let mut next = self.config();
        next.accounts
            .provider_order
            .insert(provider.to_string(), ordered_ids);
        self.update_config(next)?;
        Ok(self.provider_accounts_snapshot())
    }

    pub fn save_provider_secret(
        &self,
        key: &str,
        plaintext: &str,
    ) -> Result<ProviderSecretStatus, EngineError> {
        if plaintext.trim().is_empty() {
            return Err(EngineError::InvalidPath(
                "secret value cannot be empty".into(),
            ));
        }
        Ok(self
            .inner
            .store
            .set_provider_secret(key, plaintext.trim(), now_epoch_ms())?)
    }

    pub fn delete_provider_secret(&self, key: &str) -> Result<bool, EngineError> {
        Ok(self.inner.store.delete_provider_secret(key)?)
    }

    pub fn list_skill_statuses(&self) -> Vec<skills::AgentSkillStatus> {
        vec![
            skills::inspect_skill_status("orchestration"),
            skills::inspect_skill_status("computer-use"),
        ]
    }

    pub fn install_skill(&self, skill_id: &str) -> Result<skills::AgentSkillStatus, EngineError> {
        skills::install_skill(skill_id).map_err(|e| EngineError::InvalidPath(e.to_string()))
    }

    pub fn computer_use_status(&self, live_probe: bool) -> computer_use::ComputerUseStatus {
        computer_use::probe_computer_use_status(live_probe)
    }

    pub fn voice_model_catalog(&self) -> Vec<voice::SpeechModelInfo> {
        voice::speech_model_catalog()
    }

    pub fn download_voice_model(
        &self,
        model_id: &str,
    ) -> Result<voice::SpeechModelInfo, EngineError> {
        voice::download_speech_model_sync(model_id).map_err(EngineError::InvalidPath)
    }

    pub fn delete_voice_model(&self, model_id: &str) -> Result<bool, EngineError> {
        voice::delete_speech_model_file(model_id).map_err(EngineError::InvalidPath)
    }

    pub fn process_dictation_test(
        &self,
        samples: Vec<f32>,
        sample_rate: u32,
        sample_text: Option<String>,
    ) -> Result<voice::DictationProcessResult, EngineError> {
        let cfg = self.inner.config.load();
        let openai_key = self
            .inner
            .store
            .get_provider_secret("openai_transcription")
            .ok()
            .flatten();
        let compat_key = self
            .inner
            .store
            .get_provider_secret("openai_compatible_transcription")
            .ok()
            .flatten();
        voice::process_dictation_test(
            &samples,
            sample_rate,
            sample_text.as_deref(),
            &cfg.voice,
            openai_key.as_deref(),
            compat_key.as_deref(),
        )
        .map_err(EngineError::InvalidPath)
    }

    pub fn validate_openai_compatible_url(&self, base_url: &str) -> Result<String, EngineError> {
        voice::open_ai_compatible_transcription_url(base_url).map_err(EngineError::InvalidPath)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    use tempfile::tempdir;

    fn test_engine(tmp: &Path) -> Engine {
        Engine::with_paths(
            AppConfig::default(),
            Some(&tmp.join("state.sqlite")),
            tmp.join("worktrees"),
        )
        .expect("engine init")
    }

    fn init_git_repo(dir: &Path) {
        std::fs::create_dir_all(dir).expect("mkdir");
        for args in [
            &["init"][..],
            &["config", "user.name", "Keel Test"][..],
            &["config", "user.email", "test@example.invalid"][..],
        ] {
            let out = Command::new("git")
                .arg("-C")
                .arg(dir)
                .args(args)
                .output()
                .expect("run git");
            assert!(out.status.success());
        }
        std::fs::write(dir.join("README.md"), "# demo\n").expect("write");
        let add = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["add", "README.md"])
            .output()
            .expect("git add");
        assert!(add.status.success());
        let commit = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["commit", "-m", "init"])
            .output()
            .expect("git commit");
        assert!(commit.status.success());
    }

    #[test]
    fn file_locks_are_project_scoped_and_atomic_across_worktrees() {
        let tmp = tempdir().unwrap();
        let repo = tmp.path().join("demo");
        init_git_repo(&repo);
        let engine = test_engine(tmp.path());
        let project = engine.add_project(repo.clone()).unwrap();
        let main = engine.list_worktrees(Some(&project.id)).unwrap().remove(0);
        let other = engine
            .create_worktree(&project.id, "feature", None, None)
            .unwrap();
        let barrier = std::sync::Barrier::new(2);
        let claim = |id: &str| {
            barrier.wait();
            engine.acquire_file_lock(id, "README.md", None)
        };
        std::thread::scope(|scope| {
            let a = scope.spawn(|| claim(&main.id));
            let b = claim(&other.id);
            assert_ne!(a.join().unwrap().is_ok(), b.is_ok());
        });
        let locks = engine.list_file_locks(&main.id).unwrap();
        assert_eq!(locks.len(), 1);
        assert_eq!(locks, engine.list_file_locks(&other.id).unwrap());
        let lock = &locks[0];
        let loser = if lock.worktree_id == main.id {
            &other
        } else {
            &main
        };
        let before = engine.read_file(&loser.id, "README.md").unwrap();
        assert!(engine.write_file(&loser.id, "./README.md", "oops").is_err());
        assert!(engine
            .git_discard_file(&loser.id, "README.md", false)
            .is_err());
        let patch = "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-previous\n+# demo\n";
        assert!(matches!(
            engine.git_discard_hunk(&loser.id, patch),
            Err(EngineError::FileLock(_))
        ));
        assert_eq!(engine.read_file(&loser.id, "README.md").unwrap(), before);
        engine
            .write_file(&lock.worktree_id, "README.md", "owner")
            .unwrap();
        engine.release_file_lock(&main.id, &lock.id).unwrap();
        engine
            .acquire_file_lock(&other.id, "README.md", None)
            .unwrap();
        assert!(engine.release_file_lock(&main.id, &lock.id).is_err());
        engine.delete_worktree(&other.id, true).unwrap();
        assert!(engine.list_file_locks(&main.id).unwrap().is_empty());
    }

    #[test]
    fn file_locks_validate_folder_paths_and_keep_projects_independent() {
        let tmp = tempdir().unwrap();
        let engine = test_engine(tmp.path());
        for dir in ["one", "two"] {
            let root = tmp.path().join(dir);
            std::fs::create_dir_all(root.join("src")).unwrap();
            let project = engine.add_project(root).unwrap();
            let wt = engine.list_worktrees(Some(&project.id)).unwrap().remove(0);
            for invalid in [
                "",
                ".",
                "../escape",
                "/etc/passwd",
                ".git/config",
                "src",
                "src/../file",
            ] {
                assert!(engine.acquire_file_lock(&wt.id, invalid, None).is_err());
            }
            engine
                .acquire_file_lock(&wt.id, "src\\new.rs", None)
                .unwrap();
            engine
                .acquire_file_lock(&wt.id, "./src/new.rs", None)
                .unwrap();
            let locks = engine.list_file_locks(&wt.id).unwrap();
            assert_eq!(locks.len(), 1);
            assert_eq!(locks[0].path, "src/new.rs");
            assert_eq!(locks[0].project_id, project.id);
        }
    }

    #[tokio::test]
    async fn hub_live_sessions_share_only_their_project() {
        let tmp = tempdir().unwrap();
        let engine = test_engine(tmp.path());
        let spawn = |folder: &str| {
            let root = tmp.path().join(folder);
            std::fs::create_dir_all(&root).unwrap();
            let project = engine.add_project(root).unwrap();
            let wt = engine.list_worktrees(Some(&project.id)).unwrap().remove(0);
            engine.spawn_terminal(Some(wt.id), None, None, 80, 24, None).unwrap()
        };
        let first = spawn("one");
        let second = engine.spawn_terminal(Some(first.worktree_id.clone()), None, None, 80, 24, None).unwrap();
        let other = spawn("two");
        engine.hub(&first.worktree_id, hub::Action::Save {
            kind:"memory".into(), id:"notes".into(), title:String::new(), body:"local notes".into()
        }).unwrap();
        assert_eq!(engine.session_notes(&second.id).unwrap(), "local notes");
        assert_eq!(engine.session_notes(&other.id).unwrap(), "");
        engine.project_mail(&first.id, Some("ready".into())).unwrap();
        assert!(engine.project_mail(&second.id,None).unwrap()[0].contains("ready"));
        assert!(engine.project_mail(&other.id,None).unwrap().is_empty());
        for session in [first,second,other] {
            engine.close_terminal(&session.id).unwrap();
            assert!(engine.project_mail(&session.id,None).is_err());
        }
    }

    #[tokio::test]
    async fn file_locks_require_a_live_owner_and_release_on_close() {
        use engine_protocol::FileLockAction;
        let tmp = tempdir().unwrap();
        let engine = test_engine(tmp.path());
        let project = engine.add_project(tmp.path().to_path_buf()).unwrap();
        let wt = engine.list_worktrees(Some(&project.id)).unwrap().remove(0);
        let spawn = || {
            engine
                .spawn_terminal(Some(wt.id.clone()), None, None, 80, 24, None)
                .unwrap()
        };
        let first = spawn();
        let second = spawn();
        let mut events = engine.subscribe_events();
        let request = |s: &str| RpcRequest::FileLocks {
            session_id: s.into(),
            action: FileLockAction::Acquire {
                path: "a.txt".into(),
            },
        };
        assert!(matches!(
            engine.handle_rpc(request(&first.id)).await,
            RpcResponse::FileLocks { .. }
        ));
        assert!(matches!(
            events.try_recv(),
            Ok(EngineEvent::FileLocksChanged { .. })
        ));
        assert!(matches!(
            engine.handle_rpc(request(&second.id)).await,
            RpcResponse::Error { .. }
        ));
        assert!(engine
            .session_file_locks(
                &second.id,
                FileLockAction::Release {
                    path: "a.txt".into()
                }
            )
            .is_err());
        assert!(engine.write_file(&wt.id, "a.txt", "blocked").is_err());
        assert!(!tmp.path().join("a.txt").exists());
        engine.close_terminal(&first.id).unwrap();
        assert!(engine.list_file_locks(&wt.id).unwrap().is_empty());
        assert!(engine
            .acquire_file_lock(&wt.id, "a.txt", Some(&first.id))
            .is_err());
        engine
            .acquire_file_lock(&wt.id, "a.txt", Some(&second.id))
            .unwrap();
        engine
            .session_file_locks(
                &second.id,
                FileLockAction::Release {
                    path: "a.txt".into(),
                },
            )
            .unwrap();
        engine.close_terminal(&second.id).unwrap();
        engine.write_file(&wt.id, "a.txt", "allowed").unwrap();
        assert!(engine
            .write_file_checked(&wt.id, "a.txt", "draft", Some("older"))
            .is_err());
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("a.txt")).unwrap(),
            "allowed"
        );
        engine
            .write_file_checked(&wt.id, "a.txt", "draft", Some("allowed"))
            .unwrap();
    }

    #[tokio::test]
    async fn status_rpc_returns_protocol_version() {
        let tmp = tempdir().expect("tempdir");
        let engine = test_engine(tmp.path());
        let resp = engine.handle_rpc(RpcRequest::Status).await;
        match resp {
            RpcResponse::Status {
                protocol_version,
                hud,
            } => {
                assert_eq!(protocol_version, PROTOCOL_VERSION);
                assert!(hud.process_rss_bytes > 0);
            }
            other => panic!("unexpected response: {other:?}"),
        }
    }

    #[tokio::test]
    async fn engine_manages_shell_session_lifecycle_and_hud() {
        let tmp = tempdir().expect("tempdir");
        let engine = test_engine(tmp.path());
        assert!(!engine.list_shells().is_empty());

        let created = engine
            .spawn_terminal(None, None, None, 80, 24, Some("Unit Shell".into()))
            .expect("spawn session");
        assert_eq!(engine.hud_snapshot().session_count, 1);

        let stream = engine.attach_terminal(&created.id).expect("attach");
        engine
            .resize_terminal(&created.id, 120, 36)
            .expect("resize");
        assert_eq!(engine.get_terminal(&created.id).expect("info").cols, 120);

        engine
            .detach_terminal(&created.id, Some(stream.subscriber_id))
            .expect("detach");
        engine.close_terminal(&created.id).expect("close");
        assert_eq!(engine.hud_snapshot().session_count, 0);
    }

    #[tokio::test]
    async fn project_and_worktree_lifecycle_isolates_terminals_and_cleans_up() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("sample-repo");
        init_git_repo(&repo);

        let engine = test_engine(tmp.path());
        let proj = engine.add_project(repo).expect("add project");
        assert_eq!(engine.list_projects().expect("list").len(), 1);

        let wt = engine
            .create_worktree(&proj.id, "feat/isolated", None, Some("Agent A".into()))
            .expect("create worktree");
        assert_eq!(wt.label, "Agent A");
        assert_eq!(wt.branch, "feat/isolated");

        let renamed = engine.rename_worktree(&wt.id, "Bugfix 42").expect("rename");
        assert_eq!(renamed.label, "Bugfix 42");

        // Spawn terminal inside the new worktree without passing explicit cwd.
        let term = engine
            .spawn_terminal(Some(wt.id.clone()), None, None, 80, 24, None)
            .expect("spawn worktree terminal");
        assert_eq!(term.worktree_id, wt.id);

        // Deleting worktree tears down its live shell cleanly and removes the directory.
        engine
            .delete_worktree(&wt.id, false)
            .expect("delete worktree");
        assert!(engine.list_terminals(Some(&wt.id)).is_empty());
        assert!(!Path::new(&wt.path).exists());
    }

    fn fake_agent_preset(id: &str, mode: &str) -> AgentPreset {
        let script = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/fake_agent.mjs")
            .canonicalize()
            .expect("fake_agent.mjs exists");
        let mut env = std::collections::BTreeMap::new();
        env.insert("KEEL_FAKE_MODE".into(), mode.into());
        AgentPreset {
            id: id.into(),
            name: format!("Fake {id}"),
            command: "node".into(),
            args: vec![script.to_string_lossy().into_owned()],
            launch_mode: None,
            env,
            icon: "cpu".into(),
            prompt_mode: engine_protocol::PromptMode::Positional,
            prompt_flag: None,
            resume_args: vec![],
            yolo_args: vec![],
            working_patterns: vec!["Thinking|Editing".into()],
            needs_input_patterns: vec![r"(?i)(allow edit|permission)".into()],
            done_patterns: vec![],
        }
    }

    #[tokio::test]
    async fn fake_agent_exercises_every_transition_and_notifies_once_per_transition() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("agent-repo");
        init_git_repo(&repo);

        let cfg = AppConfig {
            agent_presets: vec![fake_agent_preset("mock-full", "full")],
            ..Default::default()
        };
        let engine = Engine::with_paths(
            cfg,
            Some(&tmp.path().join("state.sqlite")),
            tmp.path().join("worktrees"),
        )
        .expect("engine");

        let proj = engine.add_project(repo).expect("add project");
        let wts = engine.list_worktrees(Some(&proj.id)).expect("worktrees");
        let main_wt = &wts[0];

        let mut rx = engine.subscribe_events();
        let session = engine
            .launch_agent(&main_wt.id, "mock-full", Some("check auth".into()), 80, 24)
            .expect("launch fake agent");

        let mut statuses = Vec::new();
        let mut notifications = Vec::new();
        let mut answered_prompt = false;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);

        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(std::time::Duration::from_millis(100), rx.recv()).await {
                Ok(Ok(EngineEvent::AgentStatusChanged {
                    session_id,
                    current,
                    ..
                })) if session_id == session.id => {
                    statuses.push(current);
                    if current == AgentStatus::NeedsInput && !answered_prompt {
                        answered_prompt = true;
                        engine
                            .write_terminal(&session.id, b"y\r")
                            .expect("approve fake agent");
                    }
                    if current == AgentStatus::Exited {
                        break;
                    }
                }
                Ok(Ok(EngineEvent::AgentNotification {
                    session_id, status, ..
                })) if session_id == session.id => {
                    notifications.push(status);
                }
                Ok(Ok(_)) => continue,
                Ok(Err(_)) => break,
                Err(_) => continue,
            }
        }

        // Drain any remaining buffered events briefly to verify no duplicate notifications follow.
        while let Ok(Ok(ev)) =
            tokio::time::timeout(std::time::Duration::from_millis(80), rx.recv()).await
        {
            if let EngineEvent::AgentNotification {
                session_id, status, ..
            } = ev
            {
                if session_id == session.id {
                    notifications.push(status);
                }
            }
        }

        assert!(
            statuses.contains(&AgentStatus::Working),
            "missing Working transition in {statuses:?}"
        );
        assert!(
            statuses.contains(&AgentStatus::NeedsInput),
            "missing NeedsInput transition in {statuses:?}"
        );
        assert!(
            statuses.contains(&AgentStatus::Done),
            "missing Done transition in {statuses:?}"
        );
        assert_eq!(statuses.last().copied(), Some(AgentStatus::Exited));
        assert_eq!(
            notifications,
            vec![AgentStatus::NeedsInput, AgentStatus::Done],
            "expected strictly one notification per NeedsInput and Done transition"
        );
    }

    #[tokio::test]
    async fn muted_notifications_suppress_events_and_fan_out_isolates_worktrees() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("fanout-repo");
        init_git_repo(&repo);

        let cfg = AppConfig {
            agent_presets: vec![
                fake_agent_preset("mock-a", "oneshot"),
                fake_agent_preset("mock-b", "oneshot"),
            ],
            ..Default::default()
        };
        let engine = Engine::with_paths(
            cfg,
            Some(&tmp.path().join("state.sqlite")),
            tmp.path().join("worktrees"),
        )
        .expect("engine");
        engine
            .set_notifications_muted(true)
            .expect("mute notifications");

        let proj = engine.add_project(repo).expect("add project");
        let mut rx = engine.subscribe_events();

        let fanout = engine
            .fan_out_agents(
                &proj.id,
                vec!["mock-a".into(), "mock-b".into()],
                "Audit module".into(),
                None,
                90,
                28,
            )
            .expect("fan-out launch");

        assert_eq!(fanout.items.len(), 2);
        assert_ne!(fanout.items[0].worktree.id, fanout.items[1].worktree.id);
        assert_ne!(fanout.items[0].worktree.path, fanout.items[1].worktree.path);
        assert_ne!(
            fanout.items[0].worktree.branch,
            fanout.items[1].worktree.branch
        );
        assert_ne!(fanout.items[0].session.id, fanout.items[1].session.id);

        let target_ids: std::collections::HashSet<String> =
            fanout.items.iter().map(|i| i.session.id.clone()).collect();
        let mut exited = std::collections::HashSet::new();
        let mut notification_count = 0usize;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(8);

        while exited.len() < 2 && tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(std::time::Duration::from_millis(100), rx.recv()).await {
                Ok(Ok(EngineEvent::AgentStatusChanged {
                    session_id,
                    current: AgentStatus::Exited,
                    ..
                })) if target_ids.contains(&session_id) => {
                    exited.insert(session_id);
                }
                Ok(Ok(EngineEvent::AgentNotification { .. })) => {
                    notification_count += 1;
                }
                Ok(Ok(_)) => continue,
                Ok(Err(_)) | Err(_) => continue,
            }
        }
        assert_eq!(
            exited.len(),
            2,
            "both fan-out agents should complete and exit"
        );
        assert_eq!(
            notification_count, 0,
            "muted setting must suppress notifications"
        );

        // Verify AgentLaunch JSON-RPC works too.
        let main_wt = engine
            .list_worktrees(Some(&proj.id))
            .expect("list")
            .into_iter()
            .find(|w| w.is_main)
            .expect("main worktree");
        let resp = engine
            .handle_rpc(RpcRequest::AgentLaunch {
                worktree_id: main_wt.id,
                preset_id: "mock-a".into(),
                prompt: Some("rpc check".into()),
            })
            .await;
        assert!(
            matches!(resp, RpcResponse::AgentLaunched { .. }),
            "got {resp:?}"
        );
    }

    #[test]
    fn searches_worktree_files_with_line_column_targets_and_cache_invalidation() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let repo = tmp.path().join("repo");
        std::fs::create_dir_all(repo.join("src")).expect("mkdir src");
        std::fs::write(repo.join("src/App.tsx"), "export const App = () => null;\n")
            .expect("write App");
        std::fs::write(repo.join("README.md"), "# Keel\n").expect("write README");

        assert!(std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(&repo)
            .output()
            .expect("git init")
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["config", "user.email", "test@keel.dev"])
            .current_dir(&repo)
            .output()
            .expect("git email")
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["config", "user.name", "Keel Tester"])
            .current_dir(&repo)
            .output()
            .expect("git name")
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["add", "."])
            .current_dir(&repo)
            .output()
            .expect("git add")
            .status
            .success());
        assert!(std::process::Command::new("git")
            .args(["commit", "-m", "init"])
            .current_dir(&repo)
            .output()
            .expect("git commit")
            .status
            .success());

        let engine =
            Engine::with_paths(AppConfig::default(), None, tmp.path().join("wts")).expect("engine");
        let proj = engine.add_project(repo.clone()).expect("add project");
        let main_wt = engine
            .list_worktrees(Some(&proj.id))
            .expect("list worktrees")
            .into_iter()
            .find(|w| w.is_main)
            .expect("main wt");

        let res = engine
            .search_worktree_files(&main_wt.id, "sApp:42:9", 20)
            .expect("search worktree files");
        assert_eq!(res.target.path_query, "sApp");
        assert_eq!(res.target.line, Some(42));
        assert_eq!(res.target.column, Some(9));
        assert!(!res.is_absolute_path);
        assert_eq!(res.matches[0].path, "src/App.tsx");

        // Writing a new file invalidates the index cache cleanly.
        engine
            .write_file(&main_wt.id, "src/NewFile.ts", "export const x = 1;\n")
            .expect("write file");
        let updated = engine
            .search_worktree_files(&main_wt.id, "NewFile", 20)
            .expect("search after write");
        assert_eq!(updated.matches[0].path, "src/NewFile.ts");
        let (hits, limited) = engine.search_contents(&main_wt.id, "CONST X").expect("contents");
        assert!(!limited);
        assert_eq!(hits, vec![("src/NewFile.ts".to_owned(), 1, "export const x = 1;".to_owned())]);
        use hub::Action;
        let wt=&main_wt.id;
        let path="src/NewFile.ts";
        let id=engine.hub(wt,Action::Snapshot{path:path.into()}).unwrap().as_str().unwrap().to_string();
        engine.write_file(wt,path,"changed").unwrap();
        assert!(engine.hub(wt,Action::Restore{id:id.clone(),expected:"stale".into()}).is_err());
        engine.hub(wt,Action::Restore{id,expected:"changed".into()}).unwrap();
        assert_eq!(engine.read_file(wt,path).unwrap().content,"export const x = 1;\n");
        engine.hub(wt,Action::Save{kind:"memory".into(),id:"notes".into(),title:String::new(),body:"use Rust".into()}).unwrap();
        assert!(engine.with_project_memory(wt,"build".into()).unwrap().contains("use Rust"));
    }

    #[tokio::test]
    async fn opens_plain_non_git_folder_as_folder_project() {
        let tmp = tempdir().expect("tempdir");
        let folder = tmp.path().join("motion graphic");
        std::fs::create_dir_all(&folder).expect("create folder");
        std::fs::write(folder.join("scene.txt"), "hello").expect("write file");

        let engine = test_engine(tmp.path());
        let proj = engine
            .add_project(folder.clone())
            .expect("add plain folder");
        assert_eq!(proj.kind, "folder");
        assert_eq!(proj.name, "motion graphic");

        let worktrees = engine
            .list_worktrees(Some(&proj.id))
            .expect("list folder workspace");
        assert_eq!(worktrees.len(), 1);
        assert_eq!(worktrees[0].branch, "folder");
        assert!(worktrees[0].is_main);

        let details = engine
            .git_details(&worktrees[0].id)
            .expect("folder git_details empty");
        assert!(details.changes.is_empty());

        let entries = engine
            .list_dir(&worktrees[0].id, "")
            .expect("list folder files");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "scene.txt");
    }

    #[tokio::test]
    async fn wires_computer_awake_mode_to_sleep_inhibitor() {
        let tmp = tempdir().expect("tempdir");
        let engine = test_engine(tmp.path());
        assert!(!engine.is_sleep_inhibited());

        let mut cfg = engine.config();
        cfg.agents.computer_awake_mode = "on".to_string();
        engine.update_config(cfg.clone()).expect("set mode on");
        assert!(engine.is_sleep_inhibited());

        cfg.agents.computer_awake_mode = "agent".to_string();
        engine.update_config(cfg.clone()).expect("set mode agent");
        assert!(!engine.is_sleep_inhibited());

        cfg.agents.computer_awake_mode = "off".to_string();
        engine.update_config(cfg).expect("set mode off");
        assert!(!engine.is_sleep_inhibited());
    }

    #[tokio::test]
    async fn launch_agent_supports_mock_cmd_direct_and_missing_binary_error() {
        let tmp = tempdir().expect("tempdir");
        let repo = tmp.path().join("agent cmd repo");
        init_git_repo(&repo);

        #[cfg(windows)]
        let shim_path = {
            let p = tmp.path().join("mock-cli.cmd");
            std::fs::write(&p, "@echo off\r\necho SHIM_INVOKED:%*\r\nexit /b 0\r\n")
                .expect("write cmd shim");
            p
        };
        #[cfg(not(windows))]
        let shim_path = {
            use std::os::unix::fs::PermissionsExt;
            let p = tmp.path().join("mock-cli.sh");
            std::fs::write(&p, "#!/bin/sh\necho \"SHIM_INVOKED:$*\"\nexit 0\n")
                .expect("write sh shim");
            let mut perms = std::fs::metadata(&p).expect("meta").permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&p, perms).expect("chmod");
            p
        };

        let mock_shim_preset = AgentPreset {
            id: "mock-shim".into(),
            name: "Mock Shim".into(),
            command: shim_path.to_string_lossy().into_owned(),
            args: vec!["--flag".into()],
            launch_mode: Some(LaunchMode::ViaShell),
            env: std::collections::BTreeMap::new(),
            icon: "terminal".into(),
            prompt_mode: engine_protocol::PromptMode::Positional,
            prompt_flag: None,
            resume_args: vec!["--resume".into()],
            yolo_args: vec!["--yolo".into()],
            working_patterns: vec![],
            needs_input_patterns: vec![],
            done_patterns: vec![],
        };
        let missing_preset = AgentPreset {
            id: "mock-missing".into(),
            name: "Missing Binary".into(),
            command: "keel-definitely-missing-agent-binary-xyz".into(),
            args: vec![],
            launch_mode: Some(LaunchMode::Direct),
            env: std::collections::BTreeMap::new(),
            icon: "terminal".into(),
            prompt_mode: engine_protocol::PromptMode::Positional,
            prompt_flag: None,
            resume_args: vec![],
            yolo_args: vec![],
            working_patterns: vec![],
            needs_input_patterns: vec![],
            done_patterns: vec![],
        };

        let cfg = AppConfig {
            agent_presets: vec![mock_shim_preset, missing_preset],
            ..Default::default()
        };
        let engine = Engine::with_paths(
            cfg,
            Some(&tmp.path().join("state.sqlite")),
            tmp.path().join("worktrees"),
        )
        .expect("engine");
        let proj = engine.add_project(repo).expect("add project");
        let wts = engine.list_worktrees(Some(&proj.id)).expect("list wt");
        let wt_id = wts[0].id.clone();

        // Missing binary fails immediately with clear EngineError::Agent message.
        let missing_err = engine
            .launch_agent(&wt_id, "mock-missing", None, 80, 24)
            .expect_err("missing CLI must error cleanly");
        assert!(missing_err
            .to_string()
            .contains("not installed or not found"));

        // Mocked .cmd/.sh shim with resume + yolo launches via-shell and produces diagnostics.
        let mut events = engine.subscribe_events();
        let sess = engine
            .launch_agent_with_options(
                &wt_id,
                "mock-shim",
                Some("hello".into()),
                true,
                true,
                Some(LaunchMode::ViaShell),
                90,
                25,
            )
            .expect("launch mock shim");
        assert_eq!(sess.launch_mode, Some(LaunchMode::ViaShell));

        let diag = tokio::time::timeout(std::time::Duration::from_secs(8), async {
            loop {
                match events.recv().await {
                    Ok(EngineEvent::SessionClosed {
                        session_id,
                        diagnostics: Some(d),
                        ..
                    }) if session_id == sess.id => return d,
                    Ok(_) => continue,
                    Err(e) => panic!("event error: {e}"),
                }
            }
        })
        .await
        .expect("session close diagnostics");

        assert_eq!(diag.exit_code, Some(0));
        assert!(diag.args.contains(&"--flag".to_string()));
        assert!(diag.args.contains(&"--resume".to_string()));
        assert!(diag.args.contains(&"--yolo".to_string()));
        assert!(diag.args.contains(&"hello".to_string()));
        let combined = diag.last_output_lines.join("\n");
        assert!(combined.contains("SHIM_INVOKED:"), "lines: {combined}");
    }
}
