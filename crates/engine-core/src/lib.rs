#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod files;
pub mod watcher;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use engine_agents::{
    build_launch_invocation, builtin_presets, load_presets_from_toml, merge_presets,
    plan_fanout_worktrees, AgentPreset, AgentStatusTracker,
};
use engine_git::{
    commit_staged as git_commit_staged, create_worktree as git_create_worktree,
    delete_worktree as git_delete_worktree, discard_file as git_discard_file,
    discard_hunk as git_discard_hunk, get_file_diff as git_get_file_diff, get_status_summary,
    get_worktree_details as git_get_worktree_details, list_local_branches,
    list_worktrees as git_list_worktrees, path_comparison_key, stage_file as git_stage_file,
    stage_hunk as git_stage_hunk, unstage_file as git_unstage_file,
    unstage_hunk as git_unstage_hunk, verify_git_repo, GitWorktreeRecord,
};
use engine_protocol::{
    AgentStatus, EngineEvent, FanOutLaunchItem, FanOutResult, FileDiff, FileDocument,
    FileTreeEntry, GitWorktreeDetails, ProjectInfo, ResourceHudSnapshot, RpcRequest, RpcResponse,
    SessionBufferStat, ShellOption, TerminalSessionInfo, WorktreeInfo, PROTOCOL_VERSION,
};
use engine_pty::{AttachedStream, OutputTap, PtyEvent, PtyManager, SpawnSessionConfig};
pub use engine_store::{
    app_config_dir, app_data_dir, load_or_create_config, save_config, AppConfig, KeybindingsConfig,
    StateStore, ThemeMode,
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
    config: Arc<RwLock<AppConfig>>,
    config_path: Option<PathBuf>,
    agents_path: Option<PathBuf>,
    presets: RwLock<Vec<AgentPreset>>,
    store: StateStore,
    worktrees_root: PathBuf,
    pty: Arc<PtyManager>,
    trackers: TrackerMap,
    watcher: watcher::ActiveWorktreeWatcher,
    _config_watcher: Option<Debouncer<RecommendedWatcher>>,
    events_tx: broadcast::Sender<EngineEvent>,
    sys: Mutex<System>,
    pid: Pid,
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
        let pty = Arc::new(PtyManager::new()?);
        let trackers: TrackerMap = Arc::new(Mutex::new(HashMap::new()));
        let mut pty_rx = pty.subscribe_events();
        let bridge_events = events_tx.clone();
        let bridge_trackers = Arc::clone(&trackers);
        let bridge_pty = Arc::clone(&pty);
        if let Err(err) = std::thread::Builder::new()
            .name("keel-engine-pty-bridge".into())
            .spawn(move || loop {
                match pty_rx.blocking_recv() {
                    Ok(PtyEvent::SessionExited {
                        session_id,
                        exit_code,
                    }) => {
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
                        let _ = bridge_events.send(EngineEvent::SessionClosed {
                            session_id,
                            exit_code,
                        });
                    }
                    Err(broadcast::error::RecvError::Lagged(skipped)) => {
                        warn!(skipped, "pty event bridge lagged");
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
                config: Arc::new(RwLock::new(config)),
                config_path,
                agents_path,
                presets: RwLock::new(presets),
                store,
                worktrees_root,
                pty,
                trackers,
                watcher: watcher::ActiveWorktreeWatcher::new(watch_tx),
                _config_watcher: config_watcher,
                events_tx,
                sys: Mutex::new(sys),
                pid,
            }),
        };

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
        self.inner.config.read().clone()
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
        if let Some(path) = &self.inner.config_path {
            save_config(path, &next)?;
        }
        *self.inner.config.write() = next.clone();
        *self.inner.presets.write() = next_presets;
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
            let mut guard = self.inner.config.write();
            if *guard == loaded {
                false
            } else {
                *guard = loaded.clone();
                true
            }
        };
        *self.inner.presets.write() = next_presets;
        if changed {
            let _ = self.inner.events_tx.send(EngineEvent::ConfigReloaded);
        }
        Ok(loaded)
    }

    pub fn presets(&self) -> Vec<AgentPreset> {
        self.inner.presets.read().clone()
    }

    pub fn list_shells(&self) -> Vec<ShellOption> {
        let default_shell = self.inner.config.read().default_shell.clone();
        engine_pty::detect_shells(default_shell.as_deref())
    }

    pub fn add_project(&self, path: PathBuf) -> Result<ProjectInfo, EngineError> {
        let (root, name) = verify_git_repo(&path)?;
        let root_str = root.to_string_lossy().into_owned();
        let project = self
            .inner
            .store
            .upsert_project(&name, &root_str, now_epoch_ms())?;
        // Pre-populate worktree metadata for existing git worktrees immediately.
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
                self.inner.trackers.lock().remove(&sid);
                let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
                    session_id: sid,
                    exit_code: None,
                });
            }
        }
        if !self.inner.store.remove_project(project_id)? {
            return Err(EngineError::NotFound(format!("project {project_id}")));
        }
        Ok(())
    }

    pub fn list_project_branches(&self, project_id: &str) -> Result<Vec<String>, EngineError> {
        let project = self
            .inner
            .store
            .get_project(project_id)?
            .ok_or_else(|| EngineError::NotFound(format!("project {project_id}")))?;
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
            let records = git_list_worktrees(Path::new(&proj.path))?;
            for rec in records {
                if let Ok(info) = self.materialize_worktree(&proj.id, rec) {
                    all.push(info);
                }
            }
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
            self.inner.trackers.lock().remove(&sid);
            let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
                session_id: sid,
                exit_code: None,
            });
        }

        git_delete_worktree(repo_root, wt_path, force)?;
        let _ = self.inner.store.delete_worktree_meta(worktree_id)?;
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

    fn worktree_path_by_id(&self, worktree_id: &str) -> Result<PathBuf, EngineError> {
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

    pub fn git_details(&self, worktree_id: &str) -> Result<GitWorktreeDetails, EngineError> {
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        Ok(git_get_worktree_details(&wt_path)?)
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
        git_discard_file(&wt_path, rel_path, untracked)?;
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
        git_discard_hunk(&wt_path, patch)?;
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
        files::list_worktree_files_flat(&wt_path, limit)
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
        let wt_path = self.worktree_path_by_id(worktree_id)?;
        let doc = files::write_worktree_file(&wt_path, rel_path, content)?;
        let _ = self.emit_git_refresh(worktree_id, &wt_path);
        Ok(doc)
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
            let mut cfg = self.inner.config.write();
            cfg.notifications_muted = muted;
            cfg.clone()
        };
        if let Some(path) = &self.inner.config_path {
            save_config(path, &updated)?;
        }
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
        let cfg = self.inner.config.read().clone();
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
        )
    }

    pub fn launch_agent(
        &self,
        worktree_id: &str,
        preset_id: &str,
        prompt: Option<String>,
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

        let cfg = self.inner.config.read().clone();
        let (wt_id, working_dir) = self.resolve_working_dir(Some(worktree_id), None)?;
        let invocation = build_launch_invocation(&preset, prompt.as_deref());

        let (program, args) = if preset.command == "auto" {
            let shell = engine_pty::resolve_shell(None, cfg.default_shell.as_deref());
            let mut merged_args = shell.args;
            merged_args.extend(invocation.args);
            (shell.program, merged_args)
        } else {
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
            Some(preset.name.clone()),
            Some(&preset),
        )?;

        if let Some(stdin_line) = invocation.stdin_prompt {
            let _ = self.write_terminal(&info.id, stdin_line.as_bytes());
        }

        Ok(info)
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
    ) -> Result<TerminalSessionInfo, EngineError> {
        let scrollback_cap_bytes = self.inner.config.read().scrollback_cap_bytes;
        let session_id = Uuid::new_v4().to_string();
        let initial_title = title.clone().unwrap_or_else(|| program.clone());
        let tracker = Arc::new(Mutex::new(AgentStatusTracker::from_preset(
            preset,
            initial_title,
        )?));
        self.inner
            .trackers
            .lock()
            .insert(session_id.clone(), Arc::clone(&tracker));

        let output_tap = self.build_output_tap(
            session_id.clone(),
            worktree_id.clone(),
            Arc::clone(&tracker),
        );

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
                .map(|c| c.read().notifications_muted)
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
        Ok(self.inner.pty.write(session_id, bytes)?)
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
        let cap = self.inner.config.read().scrollback_cap_bytes;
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
        let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
            session_id: session_id.to_string(),
            exit_code: None,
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
        let mut tree_pids = std::collections::HashSet::new();
        tree_pids.insert(self.inner.pid);
        let mut frontier = vec![self.inner.pid];
        while let Some(parent) = frontier.pop() {
            for (&child_pid, proc_info) in tree_sys.processes() {
                if proc_info.parent() == Some(parent) && tree_pids.insert(child_pid) {
                    frontier.push(child_pid);
                }
            }
        }
        let total_tree_rss_bytes: u64 = tree_pids
            .iter()
            .filter_map(|pid| tree_sys.process(*pid).map(|p| p.memory()))
            .sum();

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
            } => {
                let limit = max_bytes.unwrap_or(64 * 1024);
                match self.inner.pty.read_tail(&session_id, limit) {
                    Ok((bytes, truncated)) => RpcResponse::TermOutput {
                        session_id,
                        text: String::from_utf8_lossy(&bytes).into_owned(),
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
            env,
            icon: "cpu".into(),
            prompt_mode: engine_protocol::PromptMode::Positional,
            prompt_flag: None,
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
}
