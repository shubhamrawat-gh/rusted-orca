#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::sync::Arc;

use engine_agents::AgentPreset;
use engine_protocol::{
    EngineEvent, ResourceHudSnapshot, RpcRequest, RpcResponse, PROTOCOL_VERSION,
};
use engine_store::AppConfig;
use parking_lot::RwLock;
use sysinfo::{Pid, ProcessesToUpdate, System};
use thiserror::Error;
use tokio::sync::broadcast;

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
    #[error("not implemented yet in M0: {0}")]
    UnsupportedInMilestone(String),
}

#[derive(Clone)]
pub struct Engine {
    inner: Arc<EngineInner>,
}

struct EngineInner {
    config: RwLock<AppConfig>,
    presets: RwLock<Vec<AgentPreset>>,
    events_tx: broadcast::Sender<EngineEvent>,
    sys: parking_lot::Mutex<System>,
    pid: Pid,
}

impl Engine {
    pub fn new(config: AppConfig) -> Result<Self, EngineError> {
        let (events_tx, _) = broadcast::channel(256);
        let pid = Pid::from_u32(std::process::id());
        let mut sys = System::new();
        sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
        Ok(Self {
            inner: Arc::new(EngineInner {
                config: RwLock::new(config),
                presets: RwLock::new(engine_agents::builtin_presets()),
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

    pub fn hud_snapshot(&self) -> ResourceHudSnapshot {
        let mut sys = self.inner.sys.lock();
        sys.refresh_processes(ProcessesToUpdate::Some(&[self.inner.pid]), true);
        let (rss, cpu) = sys
            .process(self.inner.pid)
            .map(|p| (p.memory(), p.cpu_usage()))
            .unwrap_or((0, 0.0));
        ResourceHudSnapshot {
            process_rss_bytes: rss,
            process_cpu_percent: cpu,
            session_count: 0,
            total_buffer_bytes: 0,
        }
    }

    pub async fn handle_rpc(&self, req: RpcRequest) -> RpcResponse {
        match req {
            RpcRequest::Status => RpcResponse::Status {
                protocol_version: PROTOCOL_VERSION,
                hud: self.hud_snapshot(),
            },
            RpcRequest::WorktreeList { .. } => RpcResponse::Worktrees { worktrees: vec![] },
            RpcRequest::TermList { .. } => RpcResponse::Terminals { sessions: vec![] },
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
}
