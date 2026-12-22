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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum LaunchMode {
    #[default]
    ViaShell,
    Direct,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentPreset {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub launch_mode: Option<LaunchMode>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default = "default_preset_icon")]
    pub icon: String,
    #[serde(default)]
    pub prompt_mode: PromptMode,
    #[serde(default)]
    pub prompt_flag: Option<String>,
    #[serde(default)]
    pub resume_args: Vec<String>,
    #[serde(default)]
    pub yolo_args: Vec<String>,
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
pub struct QuickOpenQueryTarget {
    pub path_query: String,
    pub line: Option<u64>,
    pub column: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickOpenFileMatch {
    pub name: String,
    pub path: String,
    pub abs_path: String,
    pub score: i32,
    pub indices: Vec<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickOpenSearchResult {
    pub target: QuickOpenQueryTarget,
    pub is_absolute_path: bool,
    pub total_matches: usize,
    pub matches: Vec<QuickOpenFileMatch>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub last_opened_ms: i64,
    #[serde(default = "default_project_kind")]
    pub kind: String,
}

fn default_project_kind() -> String {
    "git".into()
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
    #[serde(default)]
    pub exit_code: Option<u32>,
    #[serde(default)]
    pub launch_mode: Option<LaunchMode>,
    #[serde(default)]
    pub resolved_command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TerminalDiagnostics {
    pub session_id: String,
    pub worktree_id: String,
    pub title: String,
    pub launch_mode: String,
    pub program: String,
    pub resolved_command: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub final_env_keys: Vec<String>,
    pub cols: u16,
    pub rows: u16,
    pub bytes_in: u64,
    pub bytes_out: u64,
    pub last_resize: Option<String>,
    pub last_queries: Vec<String>,
    pub exit_code: Option<u32>,
    pub spawn_error: Option<String>,
    pub last_output_lines: Vec<String>,
    pub exited_early: bool,
    pub uptime_ms: u64,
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

/// Returns `true` when `candidate` is a real non-empty executable (skipping WindowsApps 0-byte aliases).
pub fn is_real_executable(candidate: &std::path::Path) -> bool {
    #[cfg(windows)]
    {
        let lower = candidate.to_string_lossy().to_ascii_lowercase();
        if lower.contains("\\microsoft\\windowsapps\\") || lower.contains("/microsoft/windowsapps/")
        {
            return false;
        }
    }

    let Ok(meta) = std::fs::metadata(candidate) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }

    meta.is_file() && meta.len() > 0
}

#[cfg(windows)]
fn windows_extra_cli_dirs() -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if let Some(profile) = std::env::var_os("USERPROFILE").map(std::path::PathBuf::from) {
        dirs.push(profile.join(".local").join("bin"));
        dirs.push(profile.join(".bun").join("bin"));
        dirs.push(profile.join(".cargo").join("bin"));
        dirs.push(profile.join("scoop").join("shims"));
    }
    if let Some(appdata) = std::env::var_os("APPDATA").map(std::path::PathBuf::from) {
        dirs.push(appdata.join("npm"));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from) {
        dirs.push(local.join("pnpm"));
        dirs.push(local.join("agy").join("bin"));
        dirs.push(local.join("cursor-agent"));
        dirs.push(
            local
                .join("Programs")
                .join("OpenAI")
                .join("Codex")
                .join("bin"),
        );
        dirs.push(
            local
                .join("Programs")
                .join("cursor")
                .join("resources")
                .join("app")
                .join("bin"),
        );
    }
    let nodejs_dir = std::path::PathBuf::from(r"C:\Program Files\nodejs");
    if nodejs_dir.is_dir() {
        dirs.push(nodejs_dir);
    }
    dirs
}

/// Resolves an executable command on `PATH` (plus Windows `PATHEXT` and standard user CLI folders).
pub fn resolve_executable_path(command: &str) -> Option<std::path::PathBuf> {
    resolve_executable_path_with_search(command, None)
}

/// Resolves an executable command using an optional `PATH` override ahead of process `PATH`.
pub fn resolve_executable_path_with_search(
    command: &str,
    path_override: Option<&std::ffi::OsStr>,
) -> Option<std::path::PathBuf> {
    let clean = command.trim();
    if clean.is_empty() || clean == "auto" {
        return None;
    }

    #[cfg(windows)]
    {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        let mut exts: Vec<String> = pathext
            .split(';')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_ascii_lowercase)
            .collect();
        if !exts.iter().any(|e| e == ".ps1") {
            exts.push(".ps1".into());
        }

        let direct = std::path::PathBuf::from(clean);
        if direct.components().count() > 1 {
            if direct.extension().is_some() && is_real_executable(&direct) {
                return Some(direct);
            }
            if direct.extension().is_none() {
                for ext in &exts {
                    let with_ext = std::path::PathBuf::from(format!("{clean}{ext}"));
                    if is_real_executable(&with_ext) {
                        return Some(with_ext);
                    }
                }
            }
            return None;
        }

        let mut search_dirs: Vec<std::path::PathBuf> = path_override
            .map(std::env::split_paths)
            .map(Iterator::collect)
            .unwrap_or_default();
        if let Some(proc_path) = std::env::var_os("PATH") {
            for d in std::env::split_paths(&proc_path) {
                if !search_dirs.iter().any(|existing| existing == &d) {
                    search_dirs.push(d);
                }
            }
        }
        for extra in windows_extra_cli_dirs() {
            if !search_dirs.iter().any(|d| d == &extra) {
                search_dirs.push(extra);
            }
        }

        let lower = clean.to_ascii_lowercase();
        let has_ext = exts.iter().any(|e| lower.ends_with(e));
        for dir in search_dirs {
            let candidate = dir.join(clean);
            // npm ships a Unix script alongside its Windows shims. PowerShell
            // can open the extensionless script in a separate terminal via file association.
            if has_ext && is_real_executable(&candidate) {
                return Some(candidate);
            }
            if !has_ext {
                for ext in &exts {
                    let with_ext = dir.join(format!("{clean}{ext}"));
                    if is_real_executable(&with_ext) {
                        if lower == "opencode" && ext == ".cmd" {
                            let native = dir.join(r"node_modules\@opencode\cli\bin\opencode.exe");
                            if is_real_executable(&native) {
                                return Some(native);
                            }
                        }
                        return Some(with_ext);
                    }
                }
            }
        }
        None
    }

    #[cfg(not(windows))]
    {
        let direct = std::path::PathBuf::from(clean);
        if direct.components().count() > 1 {
            return is_real_executable(&direct).then_some(direct);
        }
        let mut search_dirs: Vec<std::path::PathBuf> = path_override
            .map(std::env::split_paths)
            .map(Iterator::collect)
            .unwrap_or_default();
        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                if !search_dirs.iter().any(|d| d == &dir) {
                    search_dirs.push(dir);
                }
            }
        }
        for dir in search_dirs {
            let candidate = dir.join(clean);
            if is_real_executable(&candidate) {
                return Some(candidate);
            }
        }
        None
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileLock {
    pub id: String,
    pub project_id: String,
    pub worktree_id: String,
    pub path: String,
    pub session_id: Option<String>,
    pub owner: String,
    pub acquired_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FileLockAction {
    List,
    Acquire { path: String },
    Release { path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RpcRequest {
    ProjectMemory {session_id:String},
    ProjectMail { session_id:String, message:Option<String> },
    Status,
    FileLocks {
        session_id: String,
        action: FileLockAction,
    },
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
        #[serde(default)]
        head_tail: bool,
        #[serde(default)]
        screen: bool,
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
    ProjectMail { lines:Vec<String> },
    FileLocks {
        locks: Vec<FileLock>,
    },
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
    FileLocksChanged {
        project_id: String,
    },
    SessionCreated {
        session: TerminalSessionInfo,
    },
    SessionClosed {
        session_id: String,
        exit_code: Option<u32>,
        #[serde(default)]
        diagnostics: Option<Box<TerminalDiagnostics>>,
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

        let legacy_json = r#"{"type":"term_read","session_id":"s1","max_bytes":1024}"#;
        let legacy: RpcRequest = serde_json::from_str(legacy_json).expect("legacy term_read");
        assert_eq!(
            legacy,
            RpcRequest::TermRead {
                session_id: "s1".into(),
                max_bytes: Some(1024),
                head_tail: false,
                screen: false,
            }
        );
    }
}
