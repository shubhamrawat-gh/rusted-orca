#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use engine_agents::AgentPreset;
use engine_git::{
    create_worktree as git_create_worktree, delete_worktree as git_delete_worktree,
    get_status_summary, list_local_branches, list_worktrees as git_list_worktrees,
    path_comparison_key, verify_git_repo, GitWorktreeRecord,
};
use engine_protocol::{
    EngineEvent, ProjectInfo, ResourceHudSnapshot, RpcRequest, RpcResponse, ShellOption,
    TerminalSessionInfo, WorktreeInfo, PROTOCOL_VERSION,
};
use engine_pty::{AttachedStream, PtyEvent, PtyManager, SpawnSessionConfig};
use engine_store::{app_data_dir, AppConfig, StateStore};
use parking_lot::RwLock;
use sysinfo::{Pid, ProcessesToUpdate, System};
use thiserror::Error;
use tokio::sync::broadcast;
use tracing::warn;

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

struct EngineInner {
    config: RwLock<AppConfig>,
    presets: RwLock<Vec<AgentPreset>>,
    store: StateStore,
    worktrees_root: PathBuf,
    pty: PtyManager,
    events_tx: broadcast::Sender<EngineEvent>,
    sys: parking_lot::Mutex<System>,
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
        Self::init_with_store(config, store, worktrees_root)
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
        Self::init_with_store(config, store, worktrees_root)
    }

    fn init_with_store(
        config: AppConfig,
        store: StateStore,
        worktrees_root: PathBuf,
    ) -> Result<Self, EngineError> {
        let (events_tx, _) = broadcast::channel(256);
        let pty = PtyManager::new()?;
        let mut pty_rx = pty.subscribe_events();
        let bridge_events = events_tx.clone();
        if let Err(err) = std::thread::Builder::new()
            .name("keel-engine-pty-bridge".into())
            .spawn(move || loop {
                match pty_rx.blocking_recv() {
                    Ok(PtyEvent::SessionExited {
                        session_id,
                        exit_code,
                    }) => {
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

        let pid = Pid::from_u32(std::process::id());
        let mut sys = System::new();
        sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
        Ok(Self {
            inner: Arc::new(EngineInner {
                config: RwLock::new(config),
                presets: RwLock::new(engine_agents::builtin_presets()),
                store,
                worktrees_root,
                pty,
                events_tx,
                sys: parking_lot::Mutex::new(sys),
                pid,
            }),
        })
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<EngineEvent> {
        self.inner.events_tx.subscribe()
    }

    pub fn config(&self) -> AppConfig {
        self.inner.config.read().clone()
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
            let _ = self.inner.events_tx.send(EngineEvent::SessionClosed {
                session_id: sid,
                exit_code: None,
            });
        }

        git_delete_worktree(repo_root, wt_path, force)?;
        let _ = self.inner.store.delete_worktree_meta(worktree_id)?;
        Ok(())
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

        let wt_id = worktree_id
            .as_deref()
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

        let info = self.inner.pty.spawn_session(SpawnSessionConfig {
            id: None,
            worktree_id: wt_id,
            title: title.or_else(|| Some(resolved_shell.label.clone())),
            cwd: working_dir,
            program: resolved_shell.program,
            args: resolved_shell.args,
            env: vec![],
            cols,
            rows,
            scrollback_cap_bytes: cfg.scrollback_cap_bytes,
            agent_preset: None,
        })?;
        let _ = self.inner.events_tx.send(EngineEvent::SessionCreated {
            session: info.clone(),
        });
        Ok(info)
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
        let mut sys = self.inner.sys.lock();
        sys.refresh_processes(ProcessesToUpdate::Some(&[self.inner.pid]), true);
        let (rss, cpu) = sys
            .process(self.inner.pid)
            .map(|p| (p.memory(), p.cpu_usage()))
            .unwrap_or((0, 0.0));
        let (session_count, total_buffer_bytes) = self.inner.pty.buffer_totals();
        ResourceHudSnapshot {
            process_rss_bytes: rss,
            process_cpu_percent: cpu,
            session_count,
            total_buffer_bytes,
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
            } => match self.create_worktree(&project_id, &branch, base_ref, label) {
                Ok(worktree) => RpcResponse::WorktreeCreated { worktree },
                Err(err) => RpcResponse::Error {
                    code: "worktree_create_failed".into(),
                    message: err.to_string(),
                },
            },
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
            other => RpcResponse::Error {
                code: "not_ready".into(),
                message: format!("RPC {other:?} activates in upcoming milestone"),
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
}
