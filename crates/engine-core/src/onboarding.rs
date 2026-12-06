//! Onboarding checklist step definitions and live completion progress calculation.

use engine_store::AppConfig;
use serde::{Deserialize, Serialize};

use crate::skills::inspect_skill_status;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardingStepState {
    pub id: String,
    pub section: String, // "milestone" | "setup"
    pub title: String,
    pub subtitle: String,
    pub description: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OnboardingProgressSnapshot {
    pub done_count: usize,
    pub total: usize,
    pub first_incomplete_step_id: Option<String>,
    pub steps: Vec<OnboardingStepState>,
}

pub fn compute_onboarding_progress(
    cfg: &AppConfig,
    project_count: usize,
    non_main_worktree_count: usize,
) -> OnboardingProgressSnapshot {
    let completed = &cfg.onboarding.completed_steps;
    let has_marked = |id: &str| completed.iter().any(|s| s == id);

    let orch_skill = inspect_skill_status("orchestration").installed;
    let cu_skill = inspect_skill_status("computer-use").installed;

    let steps = vec![
        OnboardingStepState {
            id: "two-worktrees".into(),
            section: "milestone".into(),
            title: "Work on two tasks at once".into(),
            subtitle: "Work on two tasks at once".into(),
            description: "Work in 2 different git worktrees at once. Each one is isolated (even in the same project).".into(),
            done: non_main_worktree_count >= 1 || has_marked("two-worktrees"),
        },
        OnboardingStepState {
            id: "notifications".into(),
            section: "setup".into(),
            title: "Turn on notifications".into(),
            subtitle: "Turn on notifications".into(),
            description: "Know the moment an agent finishes, needs attention, or gets blocked.".into(),
            done: !cfg.notifications_muted || has_marked("notifications"),
        },
        OnboardingStepState {
            id: "default-agent".into(),
            section: "setup".into(),
            title: "Choose your default agent".into(),
            subtitle: "Choose your default agent".into(),
            description: "Start new work faster with your preferred agent CLI already selected.".into(),
            done: cfg.agents.default_agent != "auto" || has_marked("default-agent"),
        },
        OnboardingStepState {
            id: "agent-capabilities".into(),
            section: "setup".into(),
            title: "Give agents Keel skills".into(),
            subtitle: "Give agents Keel skills".into(),
            description: "Install the skills agents use to control your desktop and orchestrate parallel sub-workers.".into(),
            done: (orch_skill && cu_skill) || has_marked("agent-capabilities"),
        },
        OnboardingStepState {
            id: "setup-script".into(),
            section: "setup".into(),
            title: "Automate workspace setup".into(),
            subtitle: "Automate workspace setup".into(),
            description: "Save install/build commands so every new worktree is ready for agents.".into(),
            done: !cfg.onboarding.workspace_setup_script.trim().is_empty()
                || has_marked("setup-script"),
        },
        OnboardingStepState {
            id: "add-two-repos".into(),
            section: "setup".into(),
            title: "Start work in multiple repos".into(),
            subtitle: "Start work in multiple repos".into(),
            description: "Bring your key repositories into Keel so you can start agent runs from one sidebar.".into(),
            done: project_count >= 2 || has_marked("add-two-repos"),
        },
    ];

    let done_count = steps.iter().filter(|s| s.done).count();
    let total = steps.len();
    let first_incomplete_step_id = steps.iter().find(|s| !s.done).map(|s| s.id.clone());

    OnboardingProgressSnapshot {
        done_count,
        total,
        first_incomplete_step_id,
        steps,
    }
}
