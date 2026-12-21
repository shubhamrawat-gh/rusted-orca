import React, { useEffect, useState } from 'react';
import { Accessibility, Camera, Check, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentSkillStatus, ComputerUseStatus } from '../../lib/types';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';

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
    <div className="space-y-6">
      {/* OS Permission & Runtime Probe */}
      <section className="space-y-4 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">
                  {status?.ready ? 'Computer Use is ready.' : 'Finish setup to inspect desktop apps.'}
                </h2>
                {status?.ready ? (
                  <span className="rounded-full border border-status-success/30 bg-status-success/10 px-2 py-0.5 text-[10px] font-medium text-status-success">
                    Ready
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {status?.probe_summary ??
                  'Enables agents to inspect application UI trees and interact with visible windows.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={probing}
            onClick={() => void refreshAll(true)}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', probing && 'animate-spin')} />
            {probing ? 'Testing...' : 'Test & Refresh'}
          </button>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border">
          {(status?.permissions ?? []).map((perm) => (
            <div key={perm.id} className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                {perm.id === 'accessibility' ? (
                  <Accessibility className="size-4 text-muted-foreground" />
                ) : (
                  <Camera className="size-4 text-muted-foreground" />
                )}
                <div>
                  <div className="font-medium text-foreground">{perm.label}</div>
                  <div className="text-[11px] text-muted-foreground">{perm.detail}</div>
                </div>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium',
                  perm.status === 'granted'
                    ? 'border-status-success/30 bg-status-success/10 text-status-success'
                    : 'border-border bg-muted text-muted-foreground'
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
        </div>

        {status?.platform === 'win32' ? (
          <div className="rounded-lg border border-border/70 bg-background/40 px-3 py-2 text-[11px] text-muted-foreground">
            Host bridge policy: <code className="font-mono text-foreground">{status.execution_policy}</code> (auto-escalates only on policy block, matching UI Automation constraints).
          </div>
        ) : null}
      </section>

      {/* Computer Use Skill Setup */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[14px] font-semibold text-foreground">Keel Computer Use skill</h3>
              {skill?.installed ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-status-success/30 bg-status-success/10 px-2 py-0.5 text-[10px] font-medium text-status-success">
                  <Check className="size-3" />
                  Installed
                </span>
              ) : null}
            </div>
            <p className="text-[12px] text-muted-foreground">
              Installs instructions so Claude, Codex, Antigravity, Cursor, and OpenCode know how to inspect desktop apps safely.
            </p>
          </div>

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
            className="h-8 shrink-0 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
          >
            {installing ? 'Installing...' : skill?.installed ? 'Reinstall skill' : 'Install skill'}
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(skill?.targets ?? []).map((t) => (
            <span
              key={t.agent_id}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]',
                t.installed
                  ? 'border-status-success/35 bg-status-success/10 text-foreground'
                  : 'border-border bg-background/40 text-muted-foreground'
              )}
            >
              <AgentPresetIcon presetId={t.agent_id} name={t.agent_name} size={13} />
              <span>{t.agent_name}</span>
              <span className="text-[10px] opacity-80">{t.installed ? 'Ready' : 'Missing'}</span>
            </span>
          ))}
        </div>
      </section>
    </div>
  );
}
