//! Agent catalog, permission argument resolution, PATH CLI probing, and awake-mode helpers.

use std::collections::BTreeMap;
use std::path::PathBuf;
#[cfg(windows)]
use std::process::Command;

use engine_protocol::AgentPreset;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AgentPermissionChoice {
    Own,
    Ask,
    AcceptEdits,
    Auto,
    FullAccess,
}

impl AgentPermissionChoice {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ask" => Self::Ask,
            "accept-edits" => Self::AcceptEdits,
            "auto" => Self::Auto,
            "full-access" | "yolo" => Self::FullAccess,
            _ => Self::Own,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Own => "own",
            Self::Ask => "ask",
            Self::AcceptEdits => "accept-edits",
            Self::Auto => "auto",
            Self::FullAccess => "full-access",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ComputerAwakeMode {
    On,
    Agent,
    Off,
}

impl ComputerAwakeMode {
    pub fn normalize(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "on" => Self::On,
            "agent" | "auto" => Self::Agent,
            _ => Self::Off,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::On => "on",
            Self::Agent => "agent",
            Self::Off => "off",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentCatalogStatus {
    pub id: String,
    pub name: String,
    pub command: String,
    pub installed: bool,
    pub resolved_path: Option<String>,
    pub supported_permissions: Vec<String>,
    pub default_full_access_flag: Option<String>,
    pub docs_url: String,
    #[serde(default)]
    pub install_command: Option<String>,
    #[serde(default)]
    pub install_available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentInstallSpec {
    pub agent_id: String,
    pub display_name: String,
    pub command_text: String,
    pub requires_npm: bool,
    pub program: String,
    pub args: Vec<String>,
}

/// CLI permission arguments matching `tui-agent-permission-choice.ts` & `tui-agent-permissions.ts`.
pub fn agent_permission_args(
    agent_id: &str,
    choice: AgentPermissionChoice,
) -> &'static [&'static str] {
    match (agent_id, choice) {
        (_, AgentPermissionChoice::Own) => &[],
        ("claude" | "claude-agent-teams" | "grok", AgentPermissionChoice::Ask) => {
            &["--permission-mode", "default"]
        }
        ("codex", AgentPermissionChoice::Ask) => &["-a", "on-request", "-s", "read-only"],
        ("claude" | "claude-agent-teams", AgentPermissionChoice::AcceptEdits) => {
            &["--permission-mode", "acceptEdits"]
        }
        ("claude" | "claude-agent-teams", AgentPermissionChoice::Auto) => {
            &["--permission-mode", "auto"]
        }
        ("codex", AgentPermissionChoice::Auto) => &["--approve-for-me"],
        ("cursor", AgentPermissionChoice::Auto) => &["--auto-review"],
        ("claude" | "claude-agent-teams", AgentPermissionChoice::FullAccess) => {
            &["--dangerously-skip-permissions"]
        }
        ("codex", AgentPermissionChoice::FullAccess) => {
            &["--dangerously-bypass-approvals-and-sandbox"]
        }
        ("antigravity", AgentPermissionChoice::FullAccess) => &["--dangerously-skip-permissions"],
        ("cursor" | "copilot", AgentPermissionChoice::FullAccess) => &["--yolo"],
        ("aider", AgentPermissionChoice::FullAccess) => &["--yes-always"],
        ("amp", AgentPermissionChoice::FullAccess) => &["--dangerously-allow-all"],
        ("kiro", AgentPermissionChoice::FullAccess) => &["--trust-all-tools"],
        _ => &[],
    }
}

pub fn agent_permission_env(
    agent_id: &str,
    choice: AgentPermissionChoice,
) -> Vec<(String, String)> {
    if choice == AgentPermissionChoice::FullAccess {
        match agent_id {
            "goose" => return vec![("GOOSE_MODE".into(), "auto".into())],
            "dsh" => return vec![("DSH_PERMISSION_MODE".into(), "danger-full-access".into())],
            _ => {}
        }
    }
    Vec::new()
}

pub fn supported_permission_choices(agent_id: &str) -> Vec<String> {
    let mut out = vec!["own".to_string()];
    for mode in [
        AgentPermissionChoice::Ask,
        AgentPermissionChoice::AcceptEdits,
        AgentPermissionChoice::Auto,
        AgentPermissionChoice::FullAccess,
    ] {
        if !agent_permission_args(agent_id, mode).is_empty()
            || !agent_permission_env(agent_id, mode).is_empty()
        {
            out.push(mode.as_str().to_string());
        }
    }
    out
}

pub fn agent_docs_url(agent_id: &str) -> &'static str {
    match agent_id {
        "claude" | "claude-agent-teams" => "https://docs.anthropic.com/en/docs/claude-code",
        "codex" => "https://developers.openai.com/codex/cli",
        "antigravity" => "https://antigravity.google/docs/cli/",
        "cursor" => "https://docs.cursor.com/en/cli/overview",
        "opencode" => "https://opencode.ai/docs",
        "aider" => "https://aider.chat/docs/install.html",
        _ => "https://github.com",
    }
}

fn build_shell_install_invocation(
    display_name: &str,
    command_text: &str,
    is_powershell_cmd: bool,
) -> (String, Vec<String>) {
    #[cfg(windows)]
    {
        let _ = is_powershell_cmd;
        let ps = find_executable_in_path("pwsh")
            .or_else(|| find_executable_in_path("powershell"))
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| {
                r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".to_string()
            });
        let escaped_title = display_name.replace('\'', "''");
        let escaped_cmd = command_text.replace('\'', "''");
        let script = format!(
            "$ErrorActionPreference = 'Stop'; \
             Write-Host 'Installing {escaped_title}...' -ForegroundColor Cyan; \
             Write-Host '> {escaped_cmd}' -ForegroundColor DarkGray; \
             try {{ \
               {command_text}; \
               if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {{ throw \"Installer exited with code $LASTEXITCODE\" }}; \
               Write-Host ''; \
               Write-Host '{escaped_title} installed cleanly. Ready to launch in Keel.' -ForegroundColor Green; \
               exit 0 \
             }} catch {{ \
               Write-Host ''; \
               Write-Host $_ -ForegroundColor Red; \
               exit 1 \
             }}"
        );
        (
            ps,
            vec![
                "-NoProfile".into(),
                "-ExecutionPolicy".into(),
                "Bypass".into(),
                "-Command".into(),
                script,
            ],
        )
    }
    #[cfg(not(windows))]
    {
        let _ = is_powershell_cmd;
        let escaped_title = display_name.replace('\'', "'\\''");
        let escaped_cmd = command_text.replace('\'', "'\\''");
        let script = format!(
            "printf 'Installing %s...\\n> %s\\n' '{escaped_title}' '{escaped_cmd}' && \
             {command_text} && \
             printf '\\n%s installed cleanly. Ready to launch in Keel.\\n' '{escaped_title}'"
        );
        ("bash".into(), vec!["-lc".into(), script])
    }
}

/// Official upstream CLI install command specification for built-in agent presets.
pub fn official_agent_install_spec(agent_id: &str) -> Option<AgentInstallSpec> {
    let (display_name, command_text, requires_npm, is_ps) = match agent_id {
        "claude" | "claude-agent-teams" => {
            #[cfg(windows)]
            {
                (
                    "Claude Code",
                    "irm https://claude.ai/install.ps1 | iex",
                    false,
                    true,
                )
            }
            #[cfg(not(windows))]
            {
                (
                    "Claude Code",
                    "curl -fsSL https://claude.ai/install.sh | bash",
                    false,
                    false,
                )
            }
        }
        "codex" => {
            #[cfg(windows)]
            {
                if find_executable_in_path("npm").is_some() {
                    ("Codex", "npm install -g @openai/codex", true, false)
                } else {
                    (
                        "Codex",
                        "irm https://chatgpt.com/codex/install.ps1 | iex",
                        false,
                        true,
                    )
                }
            }
            #[cfg(not(windows))]
            {
                ("Codex", "npm install -g @openai/codex", true, false)
            }
        }
        "antigravity" => {
            #[cfg(windows)]
            {
                (
                    "Antigravity CLI",
                    "irm https://antigravity.google/cli/install.ps1 | iex",
                    false,
                    true,
                )
            }
            #[cfg(not(windows))]
            {
                (
                    "Antigravity CLI",
                    "curl -fsSL https://antigravity.google/cli/install.sh | bash",
                    false,
                    false,
                )
            }
        }
        "cursor" => {
            #[cfg(windows)]
            {
                (
                    "Cursor Agent",
                    "irm 'https://cursor.com/install?win32=true' | iex",
                    false,
                    true,
                )
            }
            #[cfg(not(windows))]
            {
                (
                    "Cursor Agent",
                    "curl https://cursor.com/install -fsS | bash",
                    false,
                    false,
                )
            }
        }
        "opencode" => ("OpenCode", "npm install -g @opencode/cli", true, false),
        "aider" => {
            #[cfg(windows)]
            {
                (
                    "Aider",
                    "irm https://aider.chat/install.ps1 | iex",
                    false,
                    true,
                )
            }
            #[cfg(not(windows))]
            {
                (
                    "Aider",
                    "curl -LsSf https://aider.chat/install.sh | sh",
                    false,
                    false,
                )
            }
        }
        _ => return None,
    };

    let (program, args) = build_shell_install_invocation(display_name, command_text, is_ps);
    Some(AgentInstallSpec {
        agent_id: agent_id.to_string(),
        display_name: display_name.to_string(),
        command_text: command_text.to_string(),
        requires_npm,
        program,
        args,
    })
}

/// Validates host prerequisites (e.g. `npm`) and returns the runnable official install spec.
pub fn check_agent_install_prereq(agent_id: &str) -> Result<AgentInstallSpec, String> {
    let spec = official_agent_install_spec(agent_id).ok_or_else(|| {
        format!("No official automated CLI installer is configured for agent '{agent_id}'.")
    })?;
    if spec.requires_npm && find_executable_in_path("npm").is_none() {
        return Err(format!(
            "Node.js / npm was not found on PATH. Install Node.js 20+ first, then run: {}",
            spec.command_text
        ));
    }
    Ok(spec)
}

/// Resolves an executable command name against real user `PATH` (including registry PATH & Windows CLI dirs).
pub fn find_executable_in_path(command: &str) -> Option<PathBuf> {
    let real_path = engine_platform::real_user_path_os();
    engine_protocol::resolve_executable_path_with_search(command, Some(real_path.as_os_str()))
}

/// Probes all active presets on `PATH`, honoring user `cmd_overrides`.
pub fn detect_agent_catalog(
    presets: &[AgentPreset],
    cmd_overrides: &BTreeMap<String, String>,
) -> Vec<AgentCatalogStatus> {
    presets
        .iter()
        .filter(|p| p.id != "shell")
        .map(|preset| {
            let cmd = cmd_overrides
                .get(&preset.id)
                .map(String::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(preset.command.as_str());
            let resolved = find_executable_in_path(cmd);
            let full_args = agent_permission_args(&preset.id, AgentPermissionChoice::FullAccess);
            let install_spec = official_agent_install_spec(&preset.id);
            let install_available = install_spec
                .as_ref()
                .is_some_and(|s| !s.requires_npm || find_executable_in_path("npm").is_some());
            AgentCatalogStatus {
                id: preset.id.clone(),
                name: preset.name.clone(),
                command: cmd.to_string(),
                installed: resolved.is_some(),
                resolved_path: resolved.map(|p| p.to_string_lossy().into_owned()),
                supported_permissions: supported_permission_choices(&preset.id),
                default_full_access_flag: (!full_args.is_empty()).then(|| full_args.join(" ")),
                docs_url: agent_docs_url(&preset.id).to_string(),
                install_command: install_spec.map(|s| s.command_text),
                install_available,
            }
        })
        .collect()
}

/// Lists available WSL distros on Windows without stalling if WSL is disabled.
pub fn list_wsl_distros() -> (bool, Vec<String>) {
    #[cfg(not(windows))]
    {
        (false, Vec::new())
    }
    #[cfg(windows)]
    {
        let Ok(out) = Command::new("wsl.exe").args(["-l", "-q"]).output() else {
            return (false, Vec::new());
        };
        if !out.status.success() {
            return (false, Vec::new());
        }
        // wsl.exe outputs UTF-16LE on Windows; handle both UTF-16LE and UTF-8 safely.
        let text = if out.stdout.len() >= 2 && out.stdout[1] == 0 {
            let units: Vec<u16> = out
                .stdout
                .as_chunks::<2>()
                .0
                .iter()
                .copied()
                .map(u16::from_le_bytes)
                .collect();
            String::from_utf16_lossy(&units)
        } else {
            String::from_utf8_lossy(&out.stdout).into_owned()
        };
        let distros: Vec<String> = text
            .lines()
            .map(|l| l.trim().trim_start_matches('\u{feff}'))
            .filter(|l| !l.is_empty())
            .map(ToString::to_string)
            .collect();
        (!distros.is_empty(), distros)
    }
}
