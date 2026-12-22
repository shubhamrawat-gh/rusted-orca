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
import {
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch
} from './SettingsPrimitives';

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
  onUpdate,
  onFlush
}: {
  draft: AppConfig;
  onUpdate: (updater: AppConfig | ((prev: AppConfig) => AppConfig), options?: { immediate?: boolean }) => void;
  onFlush: () => void;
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
  const updateOrch = (patch: Partial<AppConfig['orchestration']>, immediate = false) => {
    onUpdate(
      (prev) => ({
        ...prev,
        orchestration: { ...prev.orchestration, ...patch }
      }),
      { immediate }
    );
  };

  const detectedTargets = skill?.targets.filter((t) => t.agent_cli_detected) ?? [];
  const installedCount = detectedTargets.filter((t) => t.installed).length;

  return (
    <div className="space-y-8">
      <SettingsSection title="Keel orchestration skill">
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <Network className="size-4 text-muted-foreground" />
              <span>Agent orchestration</span>
            </span>
          }
          badge={
            skill?.installed ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-status-success/12 px-2 py-0.5 text-[10.5px] font-medium text-status-success">
                <Check className="size-3" />
                Installed
              </span>
            ) : null
          }
          description="Coordinate multiple coding agents across isolated git worktrees and Keel CLI terminals"
        >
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
            className="h-8 shrink-0 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {installing ? 'Installing...' : skill?.installed ? 'Reinstall skill' : 'Install skill'}
          </button>
        </SettingsRow>

        <div className="space-y-3 px-5 py-4">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">Detected agent coverage</span>
            <span className="text-[11.5px] text-muted-foreground">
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
                  'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11.5px]',
                  t.installed
                    ? 'border-status-success/30 bg-status-success/10 text-foreground'
                    : 'border-[var(--settings-border)] bg-[var(--settings-card-subtle)] text-muted-foreground'
                )}
              >
                <AgentPresetIcon presetId={t.agent_id} name={t.agent_name} size={13} />
                <span>{t.agent_name}</span>
                <span className="text-[10.5px] opacity-80">
                  {t.installed ? 'Ready' : 'Missing'}
                </span>
              </span>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--settings-divider)] pt-2.5 text-[11.5px] text-muted-foreground">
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
              className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 hover:bg-[var(--settings-nav-hover)] hover:text-foreground"
            >
              <Copy className="size-3" />
              Copy command
            </button>
          </div>
        </div>

        <div className="space-y-1 px-5 py-4 text-[12.5px]">
          <div className="font-medium text-foreground">Project file locks</div>
          <p className="leading-relaxed text-muted-foreground">
            Open Files to reserve a file for the editor or a running terminal across all worktrees.
            In a Keel terminal, run{' '}
            <code className="font-mono text-foreground/90">keel lock acquire &lt;path&gt;</code>{' '}
            before editing and{' '}
            <code className="font-mono text-foreground/90">keel lock release &lt;path&gt;</code>{' '}
            when done. Terminal locks expire on exit.
          </p>
        </div>
      </SettingsSection>

      <SettingsSection title="Worker limits & approvals">
        <SettingsRow
          htmlFor="keel-orch-depth"
          title="Nested worker depth"
          description="How many generations of dispatched workers may spawn their own workers (1 keeps the tree flat; default is 4)"
        >
          <SettingsInput
            id="keel-orch-depth"
            type="number"
            min={1}
            max={16}
            value={orch.nested_worker_max_depth}
            onChange={(e) =>
              updateOrch({
                nested_worker_max_depth: Math.max(1, Math.floor(Number(e.target.value) || 4))
              })
            }
            onBlur={onFlush}
            className="w-20 text-center font-mono tabular-nums"
          />
        </SettingsRow>

        <SettingsRow
          htmlFor="keel-orch-auto-release"
          title="Auto-close finished workers"
          description="Closes a worker's terminal 2 minutes after completion unless kept open explicitly"
        >
          <SettingsSwitch
            id="keel-orch-auto-release"
            checked={orch.worker_auto_release_enabled}
            onCheckedChange={(checked) => updateOrch({ worker_auto_release_enabled: checked }, true)}
          />
        </SettingsRow>

        <SettingsRow
          htmlFor="keel-orch-coord-approvals"
          title="Coordinator permission approvals"
          description="Allow a coordinator agent to approve a worker's permission prompt with a recorded rationale; human decisions always override"
        >
          <SettingsSwitch
            id="keel-orch-coord-approvals"
            checked={orch.coordinator_approvals_enabled}
            onCheckedChange={(checked) =>
              updateOrch({ coordinator_approvals_enabled: checked }, true)
            }
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Example workflows">
        {USAGE_EXAMPLES.map((ex) => {
          const Icon = ex.icon;
          return (
            <div key={ex.id} className="space-y-1 px-5 py-3.5">
              <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                <Icon className="size-3.5 text-muted-foreground" />
                <span>{ex.title}</span>
              </div>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">{ex.prompt}</p>
            </div>
          );
        })}
      </SettingsSection>
    </div>
  );
}
