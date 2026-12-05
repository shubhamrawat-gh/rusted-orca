#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Versioned wire protocol shared between `engine-core`, `engine-ipc`, `app`, and `cli`.
pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Error)]
pub enum ProtocolError {
    #[error("protocol version mismatch: expected {expected}, got {actual}")]
    VersionMismatch { expected: u32, actual: u32 },
    #[error("serialization failed: {0}")]
    Serialization(#[from] serde_json::Error),
    #[error("invalid request: {0}")]
    InvalidRequest(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AgentStatus {
    Idle,
    Working,
    NeedsInput,
    Done,
    Exited,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum PromptMode {
    #[default]
    Positional,
    Flag,
    Stdin,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentPreset {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default = "default_preset_icon")]
    pub icon: String,
    #[serde(default)]
    pub prompt_mode: PromptMode,
    #[serde(default)]
    pub prompt_flag: Option<String>,
    #[serde(default)]
    pub working_patterns: Vec<String>,
    #[serde(default)]
    pub needs_input_patterns: Vec<String>,
    #[serde(default)]
    pub done_patterns: Vec<String>,
}

fn default_preset_icon() -> String {
    "terminal".into()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FanOutLaunchItem {
    pub preset_id: String,
    pub worktree: WorktreeInfo,
    pub session: TerminalSessionInfo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FanOutResult {
    pub prompt: String,
    pub items: Vec<FanOutLaunchItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GitChangeKind {
    Added,
    Modified,
    Deleted,
    Renamed,
    Copied,
    Untracked,
    Conflicted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitFileChange {
    pub path: String,
    pub old_path: Option<String>,
    pub kind: GitChangeKind,
    pub staged: bool,
    pub unstaged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitWorktreeDetails {
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DiffLineKind {
    Context,
    Add,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffHunk {
    pub header: String,
    pub old_start: u32,
    pub old_count: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub patch: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileDiff {
    pub path: String,
    pub old_path: Option<String>,
    pub staged: bool,
    pub is_binary: bool,
    pub truncated: bool,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileTreeEntry {
    pub name: String,
    pub path: String,
    pub abs_path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileDocument {
    pub path: String,
    pub abs_path: String,
    pub content: String,
    pub size: u64,
    pub truncated: bool,
    pub is_binary: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub last_opened_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorktreeStatusSummary {
    pub branch: String,
    pub ahead: u32,
    pub behind: u32,
    pub dirty: bool,
    pub changed_files: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorktreeInfo {
    pub id: String,
    pub project_id: String,
    pub label: String,
    pub path: String,
    pub branch: String,
    pub is_main: bool,
    pub status: WorktreeStatusSummary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TerminalSessionInfo {
    pub id: String,
    pub worktree_id: String,
    pub title: String,
    pub shell: String,
    pub cols: u16,
    pub rows: u16,
    pub buffer_bytes: usize,
    pub buffer_capacity: usize,
    pub agent_preset: Option<String>,
    pub agent_status: AgentStatus,
}

/// A selectable host shell profile detected on the machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShellOption {
    pub id: String,
    pub label: String,
    pub program: String,
    pub args: Vec<String>,
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionBufferStat {
    pub session_id: String,
    pub worktree_id: String,
    pub title: String,
    pub buffer_bytes: usize,
    pub buffer_capacity: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ResourceHudSnapshot {
    pub process_rss_bytes: u64,
    #[serde(default)]
    pub total_tree_rss_bytes: u64,
    pub process_cpu_percent: f32,
    pub session_count: usize,
    pub total_buffer_bytes: usize,
    #[serde(default)]
    pub per_session_buffers: Vec<SessionBufferStat>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RpcEnvelope {
    pub protocol_version: u32,
    pub id: u64,
    pub request: RpcRequest,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RpcReplyEnvelope {
    pub protocol_version: u32,
    pub id: u64,
    pub response: RpcResponse,
}

/// Returns the user-scoped local socket / named-pipe endpoint (honoring `KEEL_IPC_ENDPOINT`).
pub fn default_ipc_endpoint() -> String {
    if let Ok(explicit) = std::env::var("KEEL_IPC_ENDPOINT") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    #[cfg(windows)]
    {
        let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
        format!(r"\\.\pipe\keel-{}", sanitize_ipc_component(&user))
    }
    #[cfg(not(windows))]
    {
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let user = std::env::var("USER").unwrap_or_else(|_| "user".into());
        base.join(format!("keel-{}.sock", sanitize_ipc_component(&user)))
            .to_string_lossy()
            .into_owned()
    }
}

fn sanitize_ipc_component(input: &str) -> String {
    input
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RpcRequest {
    Status,
    WorktreeList {
        project_id: Option<String>,
    },
    WorktreeCreate {
        #[serde(default)]
        project_id: Option<String>,
        branch: String,
        base_ref: Option<String>,
        label: Option<String>,
    },
    WorktreeDelete {
        worktree_id: String,
        force: bool,
    },
    TermList {
        worktree_id: Option<String>,
    },
    TermSend {
        session_id: String,
        data: String,
    },
    TermRead {
        session_id: String,
        max_bytes: Option<usize>,
    },
    AgentLaunch {
        worktree_id: String,
        preset_id: String,
        prompt: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RpcResponse {
    Status {
        protocol_version: u32,
        hud: ResourceHudSnapshot,
    },
    Worktrees {
        worktrees: Vec<WorktreeInfo>,
    },
    WorktreeCreated {
        worktree: WorktreeInfo,
    },
    WorktreeDeleted {
        worktree_id: String,
    },
    Terminals {
        sessions: Vec<TerminalSessionInfo>,
    },
    TermSent {
        session_id: String,
        bytes_written: usize,
    },
    TermOutput {
        session_id: String,
        text: String,
        truncated: bool,
    },
    AgentLaunched {
        session: TerminalSessionInfo,
    },
    Error {
        code: String,
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum EngineEvent {
    SessionCreated {
        session: TerminalSessionInfo,
    },
    SessionClosed {
        session_id: String,
        exit_code: Option<u32>,
    },
    AgentStatusChanged {
        session_id: String,
        worktree_id: String,
        previous: AgentStatus,
        current: AgentStatus,
        title: String,
        #[serde(default)]
        notification_body: Option<String>,
    },
    AgentNotification {
        session_id: String,
        worktree_id: String,
        status: AgentStatus,
        title: String,
        body: String,
    },
    WorktreeUpdated {
        worktree: WorktreeInfo,
    },
    GitChanged {
        worktree_id: String,
    },
    HudUpdated {
        hud: ResourceHudSnapshot,
    },
    ConfigReloaded,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rpc_round_trip() {
        let req = RpcRequest::WorktreeCreate {
            project_id: Some("proj-1".into()),
            branch: "feat/test".into(),
            base_ref: Some("main".into()),
            label: None,
        };
        let env = RpcEnvelope {
            protocol_version: PROTOCOL_VERSION,
            id: 1,
            request: req.clone(),
        };
        let encoded = serde_json::to_string(&env).expect("serialize request");
        let decoded: RpcEnvelope = serde_json::from_str(&encoded).expect("deserialize request");
        assert_eq!(decoded.request, req);
        assert!(!default_ipc_endpoint().is_empty());
    }
}
