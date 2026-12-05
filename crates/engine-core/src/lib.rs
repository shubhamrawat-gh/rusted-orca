#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::path::PathBuf;
use std::sync::Arc;

use engine_agents::AgentPreset;
use engine_protocol::{
    EngineEvent, ResourceHudSnapshot, RpcRequest, RpcResponse, ShellOption, TerminalSessionInfo,
    PROTOCOL_VERSION,
};
use engine_pty::{AttachedStream, PtyEvent, PtyManager, SpawnSessionConfig};
use engine_store::AppConfig;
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
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("not implemented yet: {0}")]
    UnsupportedInMilestone(String),
}

#[derive(Clone)]
pub struct Engine {
    inner: Arc<EngineInner>,
}

struct EngineInner {
    config: RwLock<AppConfig>,
    presets: RwLock<Vec<AgentPreset>>,
    pty: PtyManager,
    events_tx: broadcast::Sender<EngineEvent>,
    sys: parking_lot::Mutex<System>,
    pid: Pid,
}

impl Engine {
    pub fn new(config: AppConfig) -> Result<Self, EngineError> {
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
            None => std::env::current_dir()
                .or_else(|_| dirs::home_dir().ok_or_else(|| std::io::Error::other("no home dir")))
                .map_err(|e| EngineError::Pty(engine_pty::PtyError::Io(e)))?,
        };

        let info = self.inner.pty.spawn_session(SpawnSessionConfig {
            id: None,
            worktree_id: worktree_id.unwrap_or_else(|| "default".into()),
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
            RpcRequest::WorktreeList { .. } => RpcResponse::Worktrees { worktrees: vec![] },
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

    #[tokio::test]
    async fn status_rpc_returns_protocol_version() {
        let engine = Engine::new(AppConfig::default()).expect("engine init");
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
        let engine = Engine::new(AppConfig::default()).expect("engine init");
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
}
