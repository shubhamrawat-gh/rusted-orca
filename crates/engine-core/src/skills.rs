//! Discovery and installation of Keel agent skills (`keel-orchestration`, `keel-computer-use`).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentSkillTargetCoverage {
    pub agent_id: String,
    pub agent_name: String,
    pub skill_dir: String,
    pub installed: bool,
    pub agent_cli_detected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentSkillStatus {
    pub id: String,
    pub name: String,
    pub description: String,
    pub installed: bool,
    pub targets: Vec<AgentSkillTargetCoverage>,
    pub install_command: String,
}

fn candidate_agent_skill_roots() -> Vec<(&'static str, &'static str, &'static str, PathBuf)> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    vec![
        (
            "claude",
            "Claude Code",
            "claude",
            home.join(".claude").join("skills"),
        ),
        (
            "codex",
            "Codex",
            "codex",
            home.join(".codex").join("skills"),
        ),
        (
            "antigravity",
            "Antigravity CLI",
            "agy",
            home.join(".gemini").join("skills"),
        ),
        (
            "cursor",
            "Cursor Agent",
            "cursor-agent",
            home.join(".cursor").join("skills"),
        ),
        (
            "opencode",
            "OpenCode",
            "opencode",
            home.join(".config").join("opencode").join("skills"),
        ),
        (
            "agents",
            "Shared Agents",
            "keel",
            home.join(".agents").join("skills"),
        ),
    ]
}

pub fn skill_folder_name(skill_id: &str) -> &'static str {
    match skill_id {
        "orchestration" => "keel-orchestration",
        "computer-use" => "keel-computer-use",
        _ => "keel-workflow",
    }
}

fn skill_markdown_body(skill_id: &str) -> &'static str {
    match skill_id {
        "orchestration" => concat!(
            "---\n",
            "name: keel-orchestration\n",
            "description: Coordinate parallel coding agents across isolated Keel git worktrees and terminals.\n",
            "---\n\n",
            "# Keel Agent Orchestration\n\n",
            "Use the `keel` CLI from your terminal to inspect worktrees, fan out worker agents, read terminal output, and hand off tasks:\n\n",
            "- List active worktrees: `keel worktree list`\n",
            "- Create isolated worker worktree: `keel worktree create <branch> --project <project_id>`\n",
            "- Launch child agent terminal: `keel agent launch <worktree_id> <preset_id> --prompt \"...\"`\n",
            "- In each Keel terminal, run `keel lock list --json` and `keel lock acquire <relative-path>` before editing a file. Paths start at the project root, including new files. Locks span all worktrees in this project.\n",
            "- If acquisition fails, leave that file untouched and coordinate with its owner. Release with `keel lock release <relative-path>` as soon as edits finish, including on failure. Direct filesystem tools must follow this protocol.\n",
            "- Read worker terminal output: `keel term read <session_id>`\n",
            "- Respect `nested_worker_max_depth` configured in Settings -> Orchestration.\n"
        ),
        "computer-use" => concat!(
            "---\n",
            "name: keel-computer-use\n",
            "description: Inspect desktop application windows, accessibility trees, and UI actions via Keel.\n",
            "---\n\n",
            "# Keel Computer Use\n\n",
            "When verifying GUI changes or automating desktop windows alongside terminal work:\n\n",
            "- Check platform status & permissions in Settings -> Computer Use.\n",
            "- On Windows, UI Automation targets interactive windows running at matching privilege level.\n",
            "- Prefer deterministic CLI checks first; use desktop UI inspection only for visual or GUI flows.\n"
        ),
        _ => "# Keel Skill\n",
    }
}

pub fn inspect_skill_status(skill_id: &str) -> AgentSkillStatus {
    let folder = skill_folder_name(skill_id);
    let targets: Vec<AgentSkillTargetCoverage> = candidate_agent_skill_roots()
        .into_iter()
        .map(|(id, name, bin, root)| {
            let target_dir = root.join(folder);
            let has_skill = target_dir.join("SKILL.md").is_file();
            let cli_ok = engine_agents::find_executable_in_path(bin).is_some()
                || root.parent().is_some_and(|p| p.is_dir());
            AgentSkillTargetCoverage {
                agent_id: id.to_string(),
                agent_name: name.to_string(),
                skill_dir: target_dir.to_string_lossy().into_owned(),
                installed: has_skill,
                agent_cli_detected: cli_ok,
            }
        })
        .collect();
    let installed = targets.iter().any(|t| t.installed);
    let (name, description, install_command) = match skill_id {
        "orchestration" => (
            "Orchestration skill",
            "Coordinates worker terminals and parallel worktrees across agents.",
            "keel skill install orchestration",
        ),
        "computer-use" => (
            "Computer Use skill",
            "Enables agents to inspect and operate local desktop apps.",
            "keel skill install computer-use",
        ),
        _ => (
            "Keel skill",
            "Keel workspace automation skill.",
            "keel skill install",
        ),
    };
    AgentSkillStatus {
        id: skill_id.to_string(),
        name: name.to_string(),
        description: description.to_string(),
        installed,
        targets,
        install_command: install_command.to_string(),
    }
}

pub fn install_skill(skill_id: &str) -> Result<AgentSkillStatus, std::io::Error> {
    let folder = skill_folder_name(skill_id);
    let content = skill_markdown_body(skill_id);
    for (id, _, bin, root) in candidate_agent_skill_roots() {
        let should_install = id == "agents"
            || engine_agents::find_executable_in_path(bin).is_some()
            || root.parent().is_some_and(|p| p.is_dir());
        if should_install {
            let target = root.join(folder);
            std::fs::create_dir_all(&target)?;
            std::fs::write(target.join("SKILL.md"), content)?;
        }
    }
    Ok(inspect_skill_status(skill_id))
}
