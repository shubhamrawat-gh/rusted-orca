import React, { useEffect, useState } from 'react';
import { Check, Circle, ExternalLink, FolderPlus, GitBranchPlus, Sparkles } from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AppConfig, OnboardingProgressSnapshot } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { SettingsInput, SettingsSection } from './SettingsPrimitives';

export function OnboardingChecklistPane({
  draft,
  setDraft,
  onNavigateSection,
  onProgressUpdated
}: {
  draft: AppConfig;
  setDraft: React.Dispatch<React.SetStateAction<AppConfig>>;
  onNavigateSection: (sectionId: string) => void;
  onProgressUpdated: (progress: OnboardingProgressSnapshot) => void;
}): React.JSX.Element {
  const addProjectFromPicker = useAppStore((s) => s.addProjectFromPicker);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const openModal = useAppStore((s) => s.openModal);
  const saveConfig = useAppStore((s) => s.saveConfig);

  const [snapshot, setSnapshot] = useState<OnboardingProgressSnapshot | null>(null);
  const [selectedId, setSelectedId] = useState<string>('two-worktrees');
  const [scriptDraft, setScriptDraft] = useState(draft.onboarding.workspace_setup_script);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const next = await engineClient.getOnboardingStatus();
    setSnapshot(next);
    onProgressUpdated(next);
    setSelectedId((prev) => {
      if (next.steps.some((s) => s.id === prev)) return prev;
      return next.first_incomplete_step_id ?? next.steps[0]?.id ?? 'two-worktrees';
    });
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setScriptDraft(draft.onboarding.workspace_setup_script);
  }, [draft.onboarding.workspace_setup_script]);

  if (!snapshot) {
    return (
      <SettingsSection divided={false}>
        <div className="px-5 py-6 text-[13px] text-muted-foreground">
          Loading onboarding checklist...
        </div>
      </SettingsSection>
    );
  }

  const activeStep =
    snapshot.steps.find((s) => s.id === selectedId) ?? snapshot.steps[0] ?? null;

  const milestones = snapshot.steps.filter((s) => s.section === 'milestone');
  const setupSteps = snapshot.steps.filter((s) => s.section !== 'milestone');

  const markStep = async (stepId: string, done: boolean) => {
    setBusy(true);
    try {
      const next = await engineClient.markOnboardingStep(stepId, done);
      setSnapshot(next);
      onProgressUpdated(next);
    } finally {
      setBusy(false);
    }
  };

  const renderStepRow = (step: (typeof snapshot.steps)[number]) => {
    const selected = activeStep?.id === step.id;
    return (
      <button
        key={step.id}
        type="button"
        onClick={() => setSelectedId(step.id)}
        className={cn(
          'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors',
          selected
            ? 'bg-[var(--settings-nav-active)] font-medium text-foreground'
            : 'text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground'
        )}
      >
        {step.done ? (
          <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-status-success/15 text-status-success">
            <Check className="size-3" />
          </span>
        ) : (
          <Circle className="size-4 shrink-0 text-muted-foreground/50" />
        )}
        <span className="min-w-0 flex-1 truncate">{step.title}</span>
      </button>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[248px_1fr]">
      <SettingsSection divided={false} className="p-3">
        <div className="space-y-4">
          <div className="space-y-1">
            <div className="px-2.5 text-[12px] font-medium text-muted-foreground">Milestones</div>
            <div className="space-y-0.5">{milestones.map(renderStepRow)}</div>
          </div>
          <div className="space-y-1 border-t border-[var(--settings-divider)] pt-3">
            <div className="flex items-center justify-between px-2.5 text-[12px] font-medium text-muted-foreground">
              <span>Setup</span>
              <span className="tabular-nums">
                {snapshot.done_count}/{snapshot.total}
              </span>
            </div>
            <div className="space-y-0.5">{setupSteps.map(renderStepRow)}</div>
          </div>
        </div>
      </SettingsSection>

      {activeStep ? (
        <SettingsSection divided={false} className="flex flex-col justify-between p-6">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-[16px] font-semibold tracking-tight text-foreground">
                {activeStep.subtitle}
              </h2>
              {activeStep.done ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-status-success/12 px-2.5 py-0.5 text-[11px] font-medium text-status-success">
                  <Check className="size-3" />
                  Done
                </span>
              ) : null}
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {activeStep.description}
            </p>

            {activeStep.id === 'two-worktrees' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px] text-muted-foreground">
                <p>
                  Use <strong className="font-medium text-foreground">New Worktree</strong> in the
                  sidebar or <strong className="font-medium text-foreground">Fan-Out Agents</strong>{' '}
                  to run independent branches concurrently with zero checkout collisions.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      openModal('create-worktree');
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <GitBranchPlus className="size-3.5" />
                    Try it out
                  </button>
                  {!activeStep.done ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void markStep('two-worktrees', true)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[var(--settings-border)] px-3 text-xs text-foreground hover:bg-[var(--settings-nav-hover)]"
                    >
                      Mark done
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeStep.id === 'notifications' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px]">
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={!draft.notifications_muted}
                    onChange={async (e) => {
                      const next = { ...draft, notifications_muted: !e.target.checked };
                      setDraft(next);
                      await saveConfig(next);
                      await refresh();
                    }}
                    className="size-4 rounded border-[var(--settings-border)] accent-[var(--settings-pick)]"
                  />
                  <span className="font-medium text-foreground">
                    Enable desktop notifications when agents need input or finish
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => onNavigateSection('notifications')}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  Open Notification Settings
                  <ExternalLink className="size-3" />
                </button>
              </div>
            ) : null}

            {activeStep.id === 'default-agent' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px]">
                <p className="text-muted-foreground">
                  Choose which agent CLI Keel picks first and what default permissions new sessions receive.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateSection('agents')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <Sparkles className="size-3.5" />
                    Configure in Agents
                  </button>
                  {!activeStep.done ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void markStep('default-agent', true)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[var(--settings-border)] px-3 text-xs text-foreground hover:bg-[var(--settings-nav-hover)]"
                    >
                      Keep Auto-select
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeStep.id === 'agent-capabilities' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px]">
                <p className="text-muted-foreground">
                  Install <code className="font-mono text-foreground/90">keel-orchestration</code>{' '}
                  and <code className="font-mono text-foreground/90">keel-computer-use</code>{' '}
                  skills into detected Claude, Codex, Antigravity, Cursor, and OpenCode skill directories.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await engineClient.installAgentSkill('orchestration');
                        await engineClient.installAgentSkill('computer-use');
                        await markStep('agent-capabilities', true);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    {busy ? 'Installing skills...' : 'Install skills'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('orchestration')}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[var(--settings-border)] px-3 text-xs text-foreground hover:bg-[var(--settings-nav-hover)]"
                  >
                    View Orchestration
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('computer-use')}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[var(--settings-border)] px-3 text-xs text-foreground hover:bg-[var(--settings-nav-hover)]"
                  >
                    View Computer Use
                  </button>
                </div>
              </div>
            ) : null}

            {activeStep.id === 'setup-script' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px]">
                <label className="block space-y-1.5">
                  <span className="font-medium text-foreground">Default workspace setup script</span>
                  <SettingsInput
                    value={scriptDraft}
                    onChange={(e) => setScriptDraft(e.target.value)}
                    placeholder="pnpm install"
                    className="h-9 w-full font-mono"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || !scriptDraft.trim()}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const next: AppConfig = {
                        ...draft,
                        onboarding: {
                          ...draft.onboarding,
                          workspace_setup_script: scriptDraft.trim()
                        }
                      };
                      setDraft(next);
                      await saveConfig(next);
                      await refresh();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex h-8 cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
                >
                  Save
                </button>
              </div>
            ) : null}

            {activeStep.id === 'add-two-repos' ? (
              <div className="space-y-3 border-t border-[var(--settings-divider)] pt-4 text-[12.5px]">
                <p className="text-muted-foreground">
                  Add multiple local git repositories so you can switch context seamlessly with{' '}
                  <code className="font-mono text-foreground/90">Ctrl+K</code>.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void addProjectFromPicker().then(() => refresh());
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  <FolderPlus className="size-3.5" />
                  Add project
                </button>
              </div>
            ) : null}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[var(--settings-divider)] pt-3.5 text-[12px] text-muted-foreground">
            <span>
              {snapshot.done_count} of {snapshot.total} checklist items completed
            </span>
            {activeStep.done ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void markStep(activeStep.id, false)}
                className="cursor-pointer text-muted-foreground hover:text-foreground"
              >
                Reset step
              </button>
            ) : null}
          </div>
        </SettingsSection>
      ) : null}
    </div>
  );
}
