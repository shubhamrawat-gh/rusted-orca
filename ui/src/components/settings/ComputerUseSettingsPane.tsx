import React, { useEffect, useState } from 'react';
import { Accessibility, Camera, Check, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentSkillStatus, ComputerUseStatus } from '../../lib/types';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';
import { SettingsRow, SettingsSection } from './SettingsPrimitives';

export function ComputerUseSettingsPane(): React.JSX.Element {
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [skill, setSkill] = useState<AgentSkillStatus | null>(null);
  const [probing, setProbing] = useState(false);
  const [installing, setInstalling] = useState(false);

  const refreshAll = async (liveProbe = false) => {
    setProbing(true);
    try {
      const [cu, skills] = await Promise.all([
        engineClient.getComputerUseStatus(liveProbe),
        engineClient.listSkillStatuses()
      ]);
      setStatus(cu);
      setSkill(skills.find((s) => s.id === 'computer-use') ?? null);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    void refreshAll(false);
  }, []);

  return (
    <div className="space-y-8">
      <SettingsSection title="Host readiness & permissions">
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" />
              <span>
                {status?.ready ? 'Computer Use is ready' : 'Finish setup to inspect desktop apps'}
              </span>
            </span>
          }
          badge={
            status?.ready ? (
              <span className="rounded-full bg-status-success/12 px-2 py-0.5 text-[10.5px] font-medium text-status-success">
                Ready
              </span>
            ) : null
          }
          description={
            status?.probe_summary ??
            'Enables agents to inspect application UI trees and interact with visible windows.'
          }
        >
          <button
            type="button"
            disabled={probing}
            onClick={() => void refreshAll(true)}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--settings-border)] px-3 text-xs font-medium text-foreground transition-colors hover:bg-[var(--settings-nav-hover)] disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', probing && 'animate-spin')} />
            {probing ? 'Testing...' : 'Test & Refresh'}
          </button>
        </SettingsRow>

        {(status?.permissions ?? []).map((perm) => (
          <div key={perm.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {perm.id === 'accessibility' ? (
                <Accessibility className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <Camera className="size-4 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-foreground">{perm.label}</div>
                <div className="text-[12px] text-muted-foreground">{perm.detail}</div>
              </div>
            </div>
            <span
              className={cn(
                'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium',
                perm.status === 'granted'
                  ? 'bg-status-success/12 text-status-success'
                  : 'bg-foreground/[0.06] text-muted-foreground'
              )}
            >
              {perm.status === 'granted'
                ? 'Granted'
                : perm.status === 'unsupported'
                  ? 'macOS only'
                  : 'Not enabled'}
            </span>
          </div>
        ))}

        {status?.platform === 'win32' ? (
          <div className="bg-[var(--settings-card-subtle)] px-5 py-3 text-[12px] text-muted-foreground">
            Host bridge policy:{' '}
            <code className="font-mono text-foreground">{status.execution_policy}</code>{' '}
            (auto-escalates only on policy block, matching UI Automation constraints).
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection title="Keel Computer Use skill">
        <SettingsRow
          title="Install agent instructions"
          badge={
            skill?.installed ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-status-success/12 px-2 py-0.5 text-[10.5px] font-medium text-status-success">
                <Check className="size-3" />
                Installed
              </span>
            ) : null
          }
          description="Teaches Claude, Codex, Antigravity, Cursor, and OpenCode how to inspect desktop apps safely"
        >
          <button
            type="button"
            disabled={installing}
            onClick={async () => {
              setInstalling(true);
              try {
                const updated = await engineClient.installAgentSkill('computer-use');
                setSkill(updated);
                toast.success('Installed keel-computer-use skill.');
              } finally {
                setInstalling(false);
              }
            }}
            className="h-8 shrink-0 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {installing ? 'Installing...' : skill?.installed ? 'Reinstall skill' : 'Install skill'}
          </button>
        </SettingsRow>

        <div className="flex flex-wrap gap-1.5 px-5 py-4">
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
              <span className="text-[10.5px] opacity-80">{t.installed ? 'Ready' : 'Missing'}</span>
            </span>
          ))}
        </div>
      </SettingsSection>
    </div>
  );
}
