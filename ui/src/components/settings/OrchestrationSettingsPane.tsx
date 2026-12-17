import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Copy,
  GitBranch,
  ListChecks,
  Network,
  TerminalSquare,
  Workflow
} from 'lucide-react';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentSkillStatus, AppConfig } from '../../lib/types';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';

const USAGE_EXAMPLES = [
  {
    id: 'handoff',
    title: 'Hand off between agents',
    prompt: 'Hand off the failing integration tests to a Codex worker in a fresh worktree and report back.',
    icon: ArrowRightLeft
  },
  {
    id: 'child-parallel',
    title: 'Parallel sub-tasks',
    prompt: 'Spawn two parallel workers to audit frontend responsiveness and Rust IPC throughput.',
    icon: GitBranch
  },
  {
    id: 'child-sequence',
    title: 'Staged pipeline',
    prompt: 'First have one agent generate the schema migration, then dispatch a reviewer worker to verify.',
    icon: ListChecks
  },
  {
    id: 'child-worktrees',
    title: 'Isolated worktrees',
    prompt: 'Fan out isolated git worktrees so each worker can run builds without index locks.',
    icon: Workflow
  }
];

export function OrchestrationSettingsPane({
  draft,
  setDraft
}: {
  draft: AppConfig;
  setDraft: React.Dispatch<React.SetStateAction<AppConfig>>;
}): React.JSX.Element {
  const [skill, setSkill] = useState<AgentSkillStatus | null>(null);
  const [installing, setInstalling] = useState(false);

  const refreshSkill = async () => {
    const all = await engineClient.listSkillStatuses();
    setSkill(all.find((s) => s.id === 'orchestration') ?? null);
  };

  useEffect(() => {
    void refreshSkill();
  }, []);

  const orch = draft.orchestration;
  const updateOrch = (patch: Partial<AppConfig['orchestration']>) => {
    setDraft((prev) => ({
      ...prev,
      orchestration: { ...prev.orchestration, ...patch }
    }));
  };

  const detectedTargets = skill?.targets.filter((t) => t.agent_cli_detected) ?? [];
  const installedCount = detectedTargets.filter((t) => t.installed).length;

  return (
    <div className="space-y-6">
      {/* Intro & Skill Card */}
      <section className="space-y-4 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Network className="size-4 text-muted-foreground" />
              <h2 className="text-[15px] font-semibold text-foreground">Agent orchestration</h2>
              {skill?.installed ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-status-success/30 bg-status-success/10 px-2 py-0.5 text-[10px] font-medium text-status-success">
                  <Check className="size-3" />
                  Installed
                </span>
              ) : null}
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              Coordinate multiple coding agents across isolated git worktrees and Keel CLI terminals.
            </p>
          </div>

          <button
            type="button"
            disabled={installing}
            onClick={async () => {
              setInstalling(true);
              try {
                const updated = await engineClient.installAgentSkill('orchestration');
                setSkill(updated);
                toast.success('Installed keel-orchestration skill for detected agents.');
              } finally {
                setInstalling(false);
              }
            }}
            className="h-8 shrink-0 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
          >
            {installing ? 'Installing...' : skill?.installed ? 'Reinstall skill' : 'Install skill'}
          </button>
        </div>

        <div className="space-y-1.5 border-t border-border pt-4">
          <h3 className="font-medium">Project file locks</h3>
          <p className="leading-relaxed text-muted-foreground">
            Open Files to reserve a file for the editor or a running terminal across all worktrees.
            In a Keel terminal, use <code>keel lock acquire &lt;path&gt;</code> before editing and{' '}
            <code>keel lock release &lt;path&gt;</code> when done. Terminal locks expire on exit.
            External editors and shell commands can still write directly to disk.
          </p>
        </div>

        {/* Agent Skill Coverage */}
        <div className="space-y-2 rounded-lg border border-border/80 bg-background/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">Detected agent coverage</span>
            <span className="text-[11px] text-muted-foreground">
              {detectedTargets.length === 0
                ? 'No agent CLIs detected on PATH'
                : `${installedCount} of ${detectedTargets.length} detected agents have the skill`}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(skill?.targets ?? []).map((t) => (
              <span
                key={t.agent_id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]',
                  t.installed
                    ? 'border-status-success/35 bg-status-success/10 text-foreground'
                    : 'border-border bg-card text-muted-foreground'
                )}
              >
                <AgentPresetIcon presetId={t.agent_id} name={t.agent_name} size={13} />
                <span>{t.agent_name}</span>
                <span className="text-[10px] opacity-80">
                  {t.installed ? 'Ready' : 'Missing'}
                </span>
              </span>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1.5 font-mono">
              <TerminalSquare className="size-3.5" />
              {skill?.install_command ?? 'keel skill install orchestration'}
            </span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(
                  skill?.install_command ?? 'keel skill install orchestration'
                );
                toast.success('Copied skill command.');
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 hover:bg-accent hover:text-foreground"
            >
              <Copy className="size-3" />
              Copy command
            </button>
          </div>
        </div>
      </section>

      {/* Host Worker Settings */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <h3 className="text-[14px] font-semibold text-foreground">Worker limits &amp; approvals</h3>

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
          <div>
            <div className="font-medium text-foreground">Nested worker depth</div>
            <div className="text-[11px] text-muted-foreground">
              How many generations of dispatched workers may spawn their own workers (1 keeps the tree flat; default is 4).
            </div>
          </div>
          <input
            type="number"
            min={1}
            max={16}
            value={orch.nested_worker_max_depth}
            onChange={(e) =>
              updateOrch({
                nested_worker_max_depth: Math.max(1, Math.floor(Number(e.target.value) || 4))
              })
            }
            className="h-8 w-20 rounded-md border border-input bg-background px-2 text-center font-mono text-xs outline-none"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
          <div>
            <div className="font-medium text-foreground">Auto-close finished workers</div>
            <div className="text-[11px] text-muted-foreground">
              Closes a worker&apos;s terminal 2 minutes after completion unless kept open explicitly.
            </div>
          </div>
          <input
            type="checkbox"
            checked={orch.worker_auto_release_enabled}
            onChange={(e) => updateOrch({ worker_auto_release_enabled: e.target.checked })}
            className="size-4 shrink-0 rounded border-input"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
          <div>
            <div className="font-medium text-foreground">
              Let coordinators approve worker permission prompts
            </div>
            <div className="text-[11px] text-muted-foreground">
              A coordinator agent can allow a worker&apos;s permission prompt with a recorded rationale; human decisions always override.
            </div>
          </div>
          <input
            type="checkbox"
            checked={orch.coordinator_approvals_enabled}
            onChange={(e) => updateOrch({ coordinator_approvals_enabled: e.target.checked })}
            className="size-4 shrink-0 rounded border-input"
          />
        </label>
      </section>

      {/* Usage Examples */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <h3 className="text-[14px] font-semibold text-foreground">How to use it</h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {USAGE_EXAMPLES.map((ex) => {
            const Icon = ex.icon;
            return (
              <div
                key={ex.id}
                className="rounded-lg border border-border/70 bg-background/40 p-3 space-y-1.5"
              >
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <Icon className="size-3.5 text-muted-foreground" />
                  <span>{ex.title}</span>
                </div>
                <p className="text-[11.5px] leading-relaxed text-muted-foreground">{ex.prompt}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
