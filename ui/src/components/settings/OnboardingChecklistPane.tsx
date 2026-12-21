import React, { useEffect, useState } from 'react';
import { Check, Circle, ExternalLink, FolderPlus, GitBranchPlus, Sparkles } from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AppConfig, OnboardingProgressSnapshot } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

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
      <div className="rounded-[10px] border border-border bg-card p-6 text-xs text-muted-foreground">
        Loading onboarding checklist...
      </div>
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
          'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] transition-colors',
          selected
            ? 'bg-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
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
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[264px_1fr]">
      <div className="space-y-4 rounded-[10px] border border-border bg-card p-3">
        <div>
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Milestones
          </div>
          <div className="space-y-0.5">{milestones.map(renderStepRow)}</div>
        </div>
        <div>
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            Setup ({snapshot.done_count}/{snapshot.total})
          </div>
          <div className="space-y-0.5">{setupSteps.map(renderStepRow)}</div>
        </div>
      </div>

      {activeStep ? (
        <section className="flex flex-col justify-between space-y-5 rounded-[10px] border border-border bg-card p-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[16px] font-semibold text-foreground">{activeStep.subtitle}</h2>
              {activeStep.done ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-status-success/30 bg-status-success/10 px-2.5 py-0.5 text-[11px] font-medium text-status-success">
                  <Check className="size-3" />
                  Done
                </span>
              ) : null}
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {activeStep.description}
            </p>

            {activeStep.id === 'two-worktrees' ? (
              <div className="rounded-lg border border-border/80 bg-background/60 p-4 text-xs text-muted-foreground">
                <p>
                  Use <strong className="text-foreground">New Worktree</strong> in the left sidebar
                  or <strong className="text-foreground">Fan-Out Agents</strong> to run independent
                  branches concurrently with zero checkout collisions.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      closeSettings();
                      openModal('create-worktree');
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
                  >
                    <GitBranchPlus className="size-3.5" />
                    Try it out
                  </button>
                  {!activeStep.done ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void markStep('two-worktrees', true)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 text-xs hover:bg-accent"
                    >
                      Mark done
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeStep.id === 'notifications' ? (
              <div className="space-y-3 rounded-lg border border-border/80 bg-background/60 p-4 text-xs">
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
                    className="size-4 rounded border-input"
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
              <div className="space-y-3 rounded-lg border border-border/80 bg-background/60 p-4 text-xs">
                <p className="text-muted-foreground">
                  Choose which agent CLI Keel picks first and what default permissions new sessions receive.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateSection('agents')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
                  >
                    <Sparkles className="size-3.5" />
                    Configure in Agents
                  </button>
                  {!activeStep.done ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void markStep('default-agent', true)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 text-xs hover:bg-accent"
                    >
                      Keep Auto-select
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeStep.id === 'agent-capabilities' ? (
              <div className="space-y-3 rounded-lg border border-border/80 bg-background/60 p-4 text-xs">
                <p className="text-muted-foreground">
                  Install <code className="font-mono">keel-orchestration</code> and{' '}
                  <code className="font-mono">keel-computer-use</code> skills into detected Claude,
                  Codex, Antigravity, Cursor, and OpenCode skill directories.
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
                    className="inline-flex h-8 cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
                  >
                    {busy ? 'Installing skills...' : 'Install skills'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('orchestration')}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 text-xs hover:bg-accent"
                  >
                    View Orchestration
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSection('computer-use')}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border px-3 text-xs hover:bg-accent"
                  >
                    View Computer Use
                  </button>
                </div>
              </div>
            ) : null}

            {activeStep.id === 'setup-script' ? (
              <div className="space-y-2.5 rounded-lg border border-border/80 bg-background/60 p-4 text-xs">
                <label className="block space-y-1">
                  <span className="font-medium text-foreground">Default workspace setup script</span>
                  <input
                    value={scriptDraft}
                    onChange={(e) => setScriptDraft(e.target.value)}
                    placeholder="pnpm install"
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none focus:border-ring"
                  />
                </label>
                <div className="flex items-center gap-2">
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
              </div>
            ) : null}

            {activeStep.id === 'add-two-repos' ? (
              <div className="space-y-3 rounded-lg border border-border/80 bg-background/60 p-4 text-xs">
                <p className="text-muted-foreground">
                  Add multiple local git repositories so you can switch context seamlessly with{' '}
                  <code className="font-mono">Ctrl+K</code>.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void addProjectFromPicker().then(() => refresh());
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
                >
                  <FolderPlus className="size-3.5" />
                  Add project
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted-foreground">
            <span>
              {snapshot.done_count} of {snapshot.total} checklist items completed
            </span>
            {activeStep.done ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void markStep(activeStep.id, false)}
                className="cursor-pointer hover:text-foreground"
              >
                Reset step
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
