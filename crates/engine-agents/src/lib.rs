#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod shell_args;

use engine_protocol::AgentStatus;
use serde::{Deserialize, Serialize};
pub use shell_args::parse_shell_args;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AgentError {
    #[error("preset not found: {0}")]
    PresetNotFound(String),
    #[error("invalid preset pattern: {0}")]
    InvalidPattern(#[from] regex::Error),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentPreset {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub icon: String,
    pub working_patterns: Vec<String>,
    pub needs_input_patterns: Vec<String>,
    pub done_patterns: Vec<String>,
}

pub fn builtin_presets() -> Vec<AgentPreset> {
    vec![
        AgentPreset {
            id: "claude".into(),
            name: "Claude Code".into(),
            command: "claude".into(),
            args: vec![],
            icon: "sparkles".into(),
            working_patterns: vec![r"Thinking|Reading|Editing|Running".into()],
            needs_input_patterns: vec![r"(?i)(allow|approve|permission|y/n)".into()],
            done_patterns: vec![r"^\s*>\s*$".into()],
        },
        AgentPreset {
            id: "codex".into(),
            name: "Codex".into(),
            command: "codex".into(),
            args: vec![],
            icon: "cpu".into(),
            working_patterns: vec![r"Working|Executing".into()],
            needs_input_patterns: vec![r"(?i)(approve|confirm|y/n)".into()],
            done_patterns: vec![r"^\s*›\s*$".into()],
        },
        AgentPreset {
            id: "gemini".into(),
            name: "Gemini CLI".into(),
            command: "gemini".into(),
            args: vec![],
            icon: "diamond".into(),
            working_patterns: vec![r"✦|⏲|Thinking".into()],
            needs_input_patterns: vec![r"✋|(?i)(action required|permission)".into()],
            done_patterns: vec![r"◇".into()],
        },
        AgentPreset {
            id: "cursor".into(),
            name: "Cursor Agent".into(),
            command: "cursor-agent".into(),
            args: vec![],
            icon: "terminal".into(),
            working_patterns: vec![r"Running|Generating".into()],
            needs_input_patterns: vec![r"(?i)(approve|confirm)".into()],
            done_patterns: vec![],
        },
        AgentPreset {
            id: "opencode".into(),
            name: "OpenCode".into(),
            command: "opencode".into(),
            args: vec![],
            icon: "code".into(),
            working_patterns: vec![r"Generating|Tool".into()],
            needs_input_patterns: vec![r"(?i)(permission|confirm)".into()],
            done_patterns: vec![],
        },
        AgentPreset {
            id: "aider".into(),
            name: "Aider".into(),
            command: "aider".into(),
            args: vec![],
            icon: "git-branch".into(),
            working_patterns: vec![r"Committing|Applying".into()],
            needs_input_patterns: vec![r"\(Y\)es/\(N\)o".into()],
            done_patterns: vec![r"^>\s*$".into()],
        },
        AgentPreset {
            id: "shell".into(),
            name: "Shell".into(),
            command: default_shell_name(),
            args: vec![],
            icon: "square-terminal".into(),
            working_patterns: vec![],
            needs_input_patterns: vec![],
            done_patterns: vec![],
        },
    ]
}

fn default_shell_name() -> String {
    #[cfg(windows)]
    {
        "pwsh.exe".into()
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
    }
}

pub fn initial_status() -> AgentStatus {
    AgentStatus::Idle
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contains_required_builtin_presets() {
        let presets = builtin_presets();
        let ids: Vec<&str> = presets.iter().map(|p| p.id.as_str()).collect();
        for req in [
            "claude", "codex", "gemini", "cursor", "opencode", "aider", "shell",
        ] {
            assert!(ids.contains(&req), "missing preset {req}");
        }
    }
}
