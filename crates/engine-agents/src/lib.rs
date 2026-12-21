#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used))]

pub mod catalog;
pub mod orchestration;
pub mod osc_title;
pub mod shell_args;
pub mod status;

use std::collections::HashSet;

pub use catalog::{
    agent_docs_url, agent_permission_args, agent_permission_env, check_agent_install_prereq,
    detect_agent_catalog, find_executable_in_path, list_wsl_distros, official_agent_install_spec,
    supported_permission_choices, AgentCatalogStatus, AgentInstallSpec, AgentPermissionChoice,
    ComputerAwakeMode,
};
pub use engine_protocol::{AgentPreset, AgentStatus, LaunchMode, PromptMode};
pub use orchestration::{
    check_worker_dispatch_depth, migrate_nested_worker_max_depth_default,
    nested_worker_depth_exceeded_message, nested_worker_depth_next_steps,
    resolve_nested_worker_max_depth, NestedWorkerDepthMigration, NESTED_WORKER_DEPTH_EXCEEDED_CODE,
    NESTED_WORKER_MAX_DEPTH_DEFAULT, ROOT_DISPATCH_DEPTH, WORKER_AUTO_CLOSE_GRACE_MS,
};
use regex::Regex;
use serde::Deserialize;
pub use shell_args::parse_shell_args;
pub use status::{AgentStatusTracker, StatusTransition};
use thiserror::Error;

const BUILTIN_PRESETS_TOML: &str = include_str!("../presets.toml");

#[derive(Debug, Error)]
pub enum AgentError {
    #[error("preset not found: {0}")]
    PresetNotFound(String),
    #[error("invalid preset configuration: {0}")]
    InvalidPreset(String),
    #[error("invalid preset pattern: {0}")]
    InvalidPattern(#[from] regex::Error),
    #[error("failed to parse presets TOML: {0}")]
    Toml(#[from] toml::de::Error),
}

#[derive(Debug, Deserialize)]
struct PresetsDocument {
    #[serde(default)]
    presets: Vec<AgentPreset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchInvocation {
    pub program: String,
    pub args: Vec<String>,
    pub launch_mode: LaunchMode,
    pub env: Vec<(String, String)>,
    pub stdin_prompt: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct LaunchOptions<'a> {
    pub prompt: Option<&'a str>,
    pub resume: bool,
    pub yolo: bool,
    pub launch_mode_override: Option<LaunchMode>,
    pub extra_args: &'a [String],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FanOutPlan {
    pub preset_id: String,
    pub branch: String,
    pub label: String,
}

/// Validates a preset's identifier, command, and regex patterns eagerly.
pub fn validate_preset(preset: &AgentPreset) -> Result<(), AgentError> {
    if preset.id.trim().is_empty() {
        return Err(AgentError::InvalidPreset(
            "preset id cannot be empty".into(),
        ));
    }
    if preset.command.trim().is_empty() {
        return Err(AgentError::InvalidPreset(format!(
            "preset '{}' has empty command",
            preset.id
        )));
    }
    for pattern in preset
        .working_patterns
        .iter()
        .chain(preset.needs_input_patterns.iter())
        .chain(preset.done_patterns.iter())
    {
        Regex::new(pattern)?;
    }
    Ok(())
}

/// Parses and validates a `[[presets]]` TOML document.
pub fn load_presets_from_toml(toml_text: &str) -> Result<Vec<AgentPreset>, AgentError> {
    let doc: PresetsDocument = toml::from_str(toml_text)?;
    for preset in &doc.presets {
        validate_preset(preset)?;
    }
    Ok(doc.presets)
}

/// Returns the shipped TOML-defined presets (`claude`, `codex`, `antigravity`, `cursor`, `opencode`, `aider`, `shell`).
pub fn builtin_presets() -> Vec<AgentPreset> {
    load_presets_from_toml(BUILTIN_PRESETS_TOML).unwrap_or_default()
}

/// Merges user-supplied preset overrides/additions onto the built-in catalog by `id`.
pub fn merge_presets(
    mut base: Vec<AgentPreset>,
    overrides: &[AgentPreset],
) -> Result<Vec<AgentPreset>, AgentError> {
    for custom in overrides {
        validate_preset(custom)?;
        if let Some(slot) = base.iter_mut().find(|p| p.id == custom.id) {
            *slot = custom.clone();
        } else {
            base.push(custom.clone());
        }
    }
    Ok(base)
}

/// Builds the concrete process invocation for launching an agent preset, routing optional prompts
/// according to the preset's `prompt_mode`.
pub fn build_launch_invocation(preset: &AgentPreset, prompt: Option<&str>) -> LaunchInvocation {
    build_launch_invocation_with_options(
        preset,
        &LaunchOptions {
            prompt,
            ..LaunchOptions::default()
        },
    )
}

/// Builds a launch invocation honoring `resume`, `yolo`, extra args, and launch mode override.
pub fn build_launch_invocation_with_options(
    preset: &AgentPreset,
    options: &LaunchOptions<'_>,
) -> LaunchInvocation {
    let mut args = preset.args.clone();
    if options.resume {
        args.extend(preset.resume_args.iter().cloned());
    }
    if options.yolo {
        args.extend(preset.yolo_args.iter().cloned());
    }
    args.extend(options.extra_args.iter().cloned());
    let mut stdin_prompt = None;

    if let Some(clean_prompt) = options.prompt.map(str::trim).filter(|p| !p.is_empty()) {
        match preset.prompt_mode {
            PromptMode::Positional => {
                args.push(clean_prompt.to_string());
            }
            PromptMode::Flag => {
                let flag = preset
                    .prompt_flag
                    .as_deref()
                    .map(str::trim)
                    .filter(|f| !f.is_empty())
                    .unwrap_or("--prompt");
                args.push(flag.to_string());
                args.push(clean_prompt.to_string());
            }
            PromptMode::Stdin => {
                stdin_prompt = Some(format!("{clean_prompt}\n"));
            }
            PromptMode::None => {}
        }
    }

    let launch_mode = options.launch_mode_override.unwrap_or_else(|| {
        preset
            .launch_mode
            .unwrap_or(if cfg!(windows) && preset.id != "shell" {
                LaunchMode::ViaShell
            } else {
                LaunchMode::Direct
            })
    });

    LaunchInvocation {
        program: preset.command.clone(),
        args,
        launch_mode,
        env: preset
            .env
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        stdin_prompt,
    }
}

/// Produces deterministic, collision-free branch and worktree label assignments for fan-out runs.
pub fn plan_fanout_worktrees(
    prompt: &str,
    preset_ids: &[String],
    existing_branches: &[String],
) -> Vec<FanOutPlan> {
    let prompt_slug = slugify_prompt(prompt);
    let mut used: HashSet<String> = existing_branches
        .iter()
        .map(|b| b.to_ascii_lowercase())
        .collect();

    let mut plans = Vec::with_capacity(preset_ids.len());
    for raw_id in preset_ids {
        let preset_slug = sanitize_branch_token(raw_id);
        let base_branch = format!("fanout/{prompt_slug}-{preset_slug}");
        let mut candidate = base_branch.clone();
        let mut suffix = 2usize;
        while used.contains(&candidate.to_ascii_lowercase()) {
            candidate = format!("{base_branch}-{suffix}");
            suffix += 1;
        }
        used.insert(candidate.to_ascii_lowercase());
        plans.push(FanOutPlan {
            preset_id: raw_id.clone(),
            label: format!("{raw_id}: {prompt_slug}"),
            branch: candidate,
        });
    }
    plans
}

fn slugify_prompt(prompt: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in prompt.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
        if slug.len() >= 24 {
            break;
        }
    }
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "task".into()
    } else {
        trimmed
    }
}

fn sanitize_branch_token(raw: &str) -> String {
    let out: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "agent".into()
    } else {
        trimmed
    }
}

pub fn default_shell_name() -> String {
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
    fn loads_builtin_toml_presets_with_valid_patterns() {
        let presets = load_presets_from_toml(BUILTIN_PRESETS_TOML).expect("valid builtin TOML");
        let ids: Vec<&str> = presets.iter().map(|p| p.id.as_str()).collect();
        for req in [
            "claude",
            "codex",
            "antigravity",
            "cursor",
            "opencode",
            "aider",
            "shell",
        ] {
            assert!(ids.contains(&req), "missing preset {req}");
        }
    }

    #[test]
    fn merges_custom_toml_presets_and_builds_prompt_invocations() {
        let base = builtin_presets();
        let custom_toml = r#"
            [[presets]]
            id = "antigravity"
            name = "Antigravity Custom"
            command = "agy"
            args = ["--sandbox"]
            icon = "diamond"
            prompt_mode = "flag"
            prompt_flag = "-i"
            env = { ANTIGRAVITY_MODEL = "pro" }

            [[presets]]
            id = "mock"
            name = "Mock Agent"
            command = "node"
            args = ["agent.mjs"]
            prompt_mode = "positional"
        "#;
        let base_antigravity = base
            .iter()
            .find(|p| p.id == "antigravity")
            .cloned()
            .expect("builtin antigravity");
        let resume_yolo = build_launch_invocation_with_options(
            &base_antigravity,
            &LaunchOptions {
                prompt: Some("continue task"),
                resume: true,
                yolo: true,
                ..LaunchOptions::default()
            },
        );
        assert_eq!(
            resume_yolo.args,
            vec![
                "--continue",
                "--dangerously-skip-permissions",
                "-i",
                "continue task"
            ]
        );

        let custom = load_presets_from_toml(custom_toml).expect("parse custom TOML");
        let merged = merge_presets(base, &custom).expect("merge presets");
        assert_eq!(merged.len(), 8);

        let antigravity = merged
            .iter()
            .find(|p| p.id == "antigravity")
            .expect("antigravity");
        let inv = build_launch_invocation(antigravity, Some("Fix auth bug"));
        assert_eq!(inv.program, "agy");
        assert_eq!(inv.args, vec!["--sandbox", "-i", "Fix auth bug"]);
        assert_eq!(inv.env, vec![("ANTIGRAVITY_MODEL".into(), "pro".into())]);
        assert!(inv.stdin_prompt.is_none());

        let shell = merged.iter().find(|p| p.id == "shell").expect("shell");
        let shell_inv = build_launch_invocation(shell, Some("echo hi"));
        assert!(shell_inv.args.is_empty());
        assert_eq!(shell_inv.stdin_prompt.as_deref(), Some("echo hi\n"));
    }

    #[test]
    fn plans_collision_free_fanout_branches() {
        let plans = plan_fanout_worktrees(
            "Refactor Auth & Tests!",
            &["claude".into(), "claude".into(), "antigravity".into()],
            &["main".into(), "fanout/refactor-auth-tests-claude".into()],
        );
        assert_eq!(plans.len(), 3);
        assert_eq!(plans[0].branch, "fanout/refactor-auth-tests-claude-2");
        assert_eq!(plans[1].branch, "fanout/refactor-auth-tests-claude-3");
        assert_eq!(plans[2].branch, "fanout/refactor-auth-tests-antigravity");
    }

    #[test]
    fn resolves_official_install_specs_for_builtin_agents() {
        for id in [
            "claude",
            "codex",
            "antigravity",
            "cursor",
            "opencode",
            "aider",
        ] {
            let spec = official_agent_install_spec(id).expect("official install spec");
            assert!(!spec.command_text.is_empty());
            assert!(!spec.program.is_empty());
        }
        assert!(official_agent_install_spec("custom-unknown").is_none());
        #[cfg(windows)]
        {
            let agy = official_agent_install_spec("antigravity").expect("installer");
            assert_eq!(
                agy.command_text,
                "irm https://antigravity.google/cli/install.ps1 | iex"
            );
            assert!(!agy.requires_npm);
            assert!(official_agent_install_spec("gemini").is_none());
        }
    }
}
