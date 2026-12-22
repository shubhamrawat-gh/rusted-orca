import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, RefreshCw } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentCatalogStatus, AgentPreset, AppConfig } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { AgentInstallButton, AgentPresetIcon } from '../icons/AgentPresetIcon';
import {
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSelect,
  SettingsSwitch,
  SettingsVisualCard
} from './SettingsPrimitives';

const PERMISSION_OPTIONS = [
  { value: 'own', label: "Each agent's own settings" },
  { value: 'ask', label: 'Ask before running tools' },
  { value: 'accept-edits', label: 'Accept edits automatically' },
  { value: 'auto', label: 'Approve for me (Auto)' },
  { value: 'full-access', label: 'Full access (YOLO)' }
];

function SurfacePreviewCard({ surface }: { surface: 'terminal' | 'chat' }): React.JSX.Element {
  if (surface === 'terminal') {
    return (
      <div className="flex h-full w-full flex-col justify-between bg-[var(--settings-canvas)] p-2">
        <div className="flex items-center gap-1">
          <span className="h-1 w-4 rounded-full bg-foreground/30" />
          <span className="h-1 w-3 rounded-full bg-foreground/15" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-1">
            <span className="font-mono text-[8px] leading-none text-[var(--settings-pick)]">&gt;_</span>
            <span className="h-1 w-10 rounded-full bg-foreground/25" />
          </div>
          <span className="block h-1 w-12 rounded-full bg-foreground/15" />
          <span className="block h-1 w-8 rounded-full bg-foreground/10" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col justify-between bg-[var(--settings-canvas)] p-2">
      <div className="space-y-1.5">
        <div className="ml-auto h-2.5 w-10 rounded-[4px] bg-[var(--settings-pick)]/35" />
        <div className="h-3 w-14 rounded-[4px] bg-foreground/12" />
      </div>
      <div className="h-2.5 w-full rounded-[4px] border border-[var(--settings-border)] bg-[var(--settings-card)]" />
    </div>
  );
}

export function AgentsSettingsPane({
  draft,
  onUpdate,
  onFlush,
  presets
}: {
  draft: AppConfig;
  onUpdate: (updater: AppConfig | ((prev: AppConfig) => AppConfig), options?: { immediate?: boolean }) => void;
  onFlush: () => void;
  presets: AgentPreset[];
}): React.JSX.Element {
  const installAgentCli = useAppStore((s) => s.installAgentCli);
  const [catalog, setCatalog] = useState<AgentCatalogStatus[]>([]);
  const [wslSupported, setWslSupported] = useState(false);
  const [wslDistros, setWslDistros] = useState<string[]>([]);
  const [probing, setProbing] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const probe = async () => {
    setProbing(true);
    try {
      const res = await engineClient.detectAgentCatalog();
      setCatalog(res.catalog);
      setWslSupported(res.wsl_supported);
      setWslDistros(res.wsl_distros);
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    void probe();
  }, []);

  const ag = draft.agents;
  const updateAgents = (patch: Partial<AppConfig['agents']>, immediate = false) => {
    onUpdate(
      (prev) => ({
        ...prev,
        agents: { ...prev.agents, ...patch }
      }),
      { immediate }
    );
  };

  const detectedCount = catalog.filter((c) => c.installed).length;

  const defaultAgentOptions = useMemo(
    () => [
      { value: 'auto', label: 'Auto (first installed CLI)' },
      { value: 'blank', label: 'Blank Terminal' },
      ...presets.filter((p) => p.id !== 'shell').map((p) => ({ value: p.id, label: p.name }))
    ],
    [presets]
  );

  return (
    <div className="space-y-8">
      <SettingsSection title="Defaults">
        <SettingsRow
          title="Open agents as"
          description="Choose whether new agent launches open in native terminal CLIs or structured chat views"
          align="start"
        >
          <div className="flex items-center gap-2.5">
            <SettingsVisualCard
              label="Terminal"
              selected={ag.default_surface === 'terminal'}
              onClick={() => updateAgents({ default_surface: 'terminal' }, true)}
              preview={<SurfacePreviewCard surface="terminal" />}
            />
            <SettingsVisualCard
              label="Chat"
              selected={ag.default_surface === 'chat'}
              onClick={() => updateAgents({ default_surface: 'chat' }, true)}
              preview={<SurfacePreviewCard surface="chat" />}
            />
          </div>
        </SettingsRow>

        <SettingsRow
          title="Default agent"
          description="Agent CLI selected by default for quick launches"
        >
          <SettingsSelect
            value={ag.default_agent}
            options={defaultAgentOptions}
            ariaLabel="Default agent"
            onValueChange={(next) => updateAgents({ default_agent: next }, true)}
          />
        </SettingsRow>

        <SettingsRow
          title="Default permissions"
          description="Approval policy applied to newly spawned agent sessions"
        >
          <SettingsSelect
            value={ag.permission_default}
            options={PERMISSION_OPTIONS}
            ariaLabel="Default permissions"
            onValueChange={(next) => updateAgents({ permission_default: next }, true)}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title={
          <span className="inline-flex items-center gap-2">
            <span>Installed &amp; available agents</span>
            <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[11px] font-normal text-muted-foreground tabular-nums">
              {detectedCount} detected
            </span>
          </span>
        }
        description="Probed directly on your system PATH; overrides merge with config.toml / agents.toml."
        action={
          <button
            type="button"
            disabled={probing}
            onClick={() => void probe()}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--settings-border)] bg-[var(--settings-card)] px-2.5 text-[12px] text-foreground transition-colors hover:bg-[var(--settings-nav-hover)] disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3', probing && 'animate-spin')} />
            Refresh
          </button>
        }
      >
        {catalog.length === 0 ? (
          <div className="px-5 py-6 text-center text-[12.5px] text-muted-foreground">
            {probing ? 'Scanning PATH for agent CLIs...' : 'No agent presets registered.'}
          </div>
        ) : (
          catalog.map((item) => {
            const expanded = expandedId === item.id;
            const disabled = ag.disabled_agents.includes(item.id);
            const permOverride = ag.permission_overrides[item.id] ?? '';
            const cmdOverride = ag.cmd_overrides[item.id] ?? '';
            const extraArgs = ag.default_args[item.id] ?? '';

            return (
              <div key={item.id}>
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : item.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left outline-none"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <AgentPresetIcon
                      presetId={item.id}
                      command={item.command}
                      name={item.name}
                      size={16}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium text-foreground">{item.name}</span>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                            item.installed
                              ? 'bg-status-success/12 text-status-success'
                              : 'bg-foreground/[0.06] text-muted-foreground'
                          )}
                        >
                          {item.installed ? 'Installed' : 'Not on PATH'}
                        </span>
                        {permOverride ? (
                          <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[10.5px] text-foreground">
                            {permOverride}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {item.resolved_path ?? item.command}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-3">
                    {!item.installed && item.install_available ? (
                      <AgentInstallButton
                        installCommand={item.install_command}
                        onInstall={() => void installAgentCli(item.id)}
                        className="h-6 px-2 text-[11px]"
                      />
                    ) : null}
                    <a
                      href={item.docs_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Docs <ExternalLink className="size-3" />
                    </a>
                    <SettingsSwitch
                      checked={!disabled}
                      ariaLabel={`Enable ${item.name}`}
                      onCheckedChange={(checked) => {
                        const next = checked
                          ? ag.disabled_agents.filter((x) => x !== item.id)
                          : [...ag.disabled_agents, item.id];
                        updateAgents({ disabled_agents: next }, true);
                      }}
                    />
                  </div>
                </div>

                {expanded ? (
                  <div className="space-y-3 border-t border-[var(--settings-divider)] bg-[var(--settings-card-subtle)] px-5 py-3.5">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="space-y-1.5">
                        <span className="text-[11.5px] font-medium text-muted-foreground">
                          Permissions override
                        </span>
                        <SettingsSelect
                          value={permOverride}
                          variant="field"
                          ariaLabel={`${item.name} permissions override`}
                          options={[
                            { value: '', label: `Use default (${ag.permission_default})` },
                            ...item.supported_permissions.map((mode) => ({
                              value: mode,
                              label: mode
                            }))
                          ]}
                          onValueChange={(val) => {
                            const nextMap = { ...ag.permission_overrides };
                            if (val) nextMap[item.id] = val;
                            else delete nextMap[item.id];
                            updateAgents({ permission_overrides: nextMap }, true);
                          }}
                        />
                      </label>

                      <label className="space-y-1.5">
                        <span className="text-[11.5px] font-medium text-muted-foreground">
                          Command path override
                        </span>
                        <SettingsInput
                          value={cmdOverride}
                          onChange={(e) => {
                            const nextMap = { ...ag.cmd_overrides };
                            if (e.target.value) nextMap[item.id] = e.target.value;
                            else delete nextMap[item.id];
                            updateAgents({ cmd_overrides: nextMap });
                          }}
                          onBlur={onFlush}
                          placeholder={item.command}
                          className="w-full font-mono text-xs"
                        />
                      </label>

                      <label className="space-y-1.5">
                        <span className="text-[11.5px] font-medium text-muted-foreground">
                          Default arguments
                        </span>
                        <SettingsInput
                          value={extraArgs}
                          onChange={(e) => {
                            const nextMap = { ...ag.default_args };
                            if (e.target.value) nextMap[item.id] = e.target.value;
                            else delete nextMap[item.id];
                            updateAgents({ default_args: nextMap });
                          }}
                          onBlur={onFlush}
                          placeholder="--model sonnet"
                          className="w-full font-mono text-xs"
                        />
                      </label>
                    </div>
                    {item.install_command ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--settings-border)] bg-[var(--settings-card)] px-3 py-2 text-[11.5px]">
                        <span className="truncate font-mono text-muted-foreground">
                          {item.install_command}
                        </span>
                        {!item.installed && item.install_available ? (
                          <AgentInstallButton
                            installCommand={item.install_command}
                            onInstall={() => void installAgentCli(item.id)}
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection title="Host behavior & lifecycle">
        {wslSupported ? (
          <SettingsRow
            title="Agent runtime"
            description="Run new agents directly on Windows or inside WSL"
          >
            <div className="flex items-center gap-2">
              <SettingsSelect
                value={ag.local_runtime}
                ariaLabel="Agent runtime"
                options={[
                  { value: 'windows-host', label: 'Windows' },
                  { value: 'wsl', label: 'WSL' }
                ]}
                onValueChange={(val) => updateAgents({ local_runtime: val }, true)}
              />
              {ag.local_runtime === 'wsl' && wslDistros.length > 0 ? (
                <SettingsSelect
                  value={ag.wsl_distro ?? wslDistros[0]}
                  ariaLabel="WSL distribution"
                  options={wslDistros.map((d) => ({ value: d, label: d }))}
                  onValueChange={(val) => updateAgents({ wsl_distro: val }, true)}
                />
              ) : null}
            </div>
          </SettingsRow>
        ) : null}

        {(
          [
            [
              'status_hooks_enabled',
              'Agent status hooks',
              'Track live terminal OSC titles & permission prompts to notify once per state transition'
            ],
            [
              'check_cli_updates',
              'Check for agent CLI updates',
              'Detect newer releases for installed coding agents'
            ],
            [
              'claude_subagent_navigation',
              'Claude subagent navigation',
              'Allow quick inspection and jump links for spawned Claude subagents'
            ],
            [
              'workspace_trust_enabled',
              'Trust the folder when Keel starts an agent',
              'Pre-approve repository directories managed inside Keel worktrees'
            ],
            [
              'codex_share_history',
              'Share Codex history across accounts',
              'Share session transcripts when switching between Codex account slots'
            ],
            [
              'codex_terminal_isolation',
              'Run each Codex terminal on its own server',
              'Isolate parallel Codex CLI processes per terminal pane'
            ],
            [
              'auto_generate_tab_titles',
              'Auto-generate tab titles',
              'Update terminal tab titles from live agent activity marks'
            ],
            [
              'prompt_cache_timer_enabled',
              'Prompt cache timer',
              'Show a countdown in the sidebar after a Claude agent becomes idle'
            ]
          ] as const
        ).map(([key, label, desc]) => (
          <SettingsRow key={key} htmlFor={`keel-ag-${key}`} title={label} description={desc}>
            <SettingsSwitch
              id={`keel-ag-${key}`}
              checked={Boolean(ag[key])}
              onCheckedChange={(checked) => updateAgents({ [key]: checked }, true)}
            />
          </SettingsRow>
        ))}

        {ag.prompt_cache_timer_enabled ? (
          <SettingsRow
            title="Prompt cache timer duration"
            description="Duration displayed after a Claude session goes idle"
          >
            <SettingsSelect
              value={String(ag.prompt_cache_ttl_ms)}
              ariaLabel="Prompt cache timer duration"
              options={[
                { value: '300000', label: '5 minutes' },
                { value: '3600000', label: '1 hour' }
              ]}
              onValueChange={(val) => updateAgents({ prompt_cache_ttl_ms: Number(val) }, true)}
            />
          </SettingsRow>
        ) : null}

        <SettingsRow
          title="Keep computer awake"
          description="Prevent idle sleep while agents are actively running"
        >
          <SettingsSegmented
            value={ag.computer_awake_mode as 'off' | 'agent' | 'on'}
            ariaLabel="Keep computer awake"
            options={[
              { value: 'off', label: 'Off' },
              { value: 'agent', label: 'Agent' },
              { value: 'on', label: 'On' }
            ]}
            onValueChange={(mode) => updateAgents({ computer_awake_mode: mode }, true)}
          />
        </SettingsRow>

        <SettingsRow
          htmlFor="keel-ag-delete-history"
          title="Delete Claude Code and Codex history with workspace"
          description="Remove workspace transcript state together with deleted git worktrees"
        >
          <SettingsSwitch
            id="keel-ag-delete-history"
            checked={ag.delete_agent_history_with_workspace}
            onCheckedChange={(checked) => {
              if (checked) setConfirmDeleteOpen(true);
              else updateAgents({ delete_agent_history_with_workspace: false }, true);
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <Dialog.Root open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[420px] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-floating-border bg-[var(--dialog-surface)] p-5 text-xs shadow-floating outline-none">
            <Dialog.Title className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <AlertTriangle className="size-4 text-status-warning" />
              Delete Claude Code and Codex history?
            </Dialog.Title>
            <p className="mt-2 leading-relaxed text-muted-foreground">
              When turned on, removing a worktree in Keel also deletes matching workspace transcripts.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-8 cursor-pointer rounded-md border border-[var(--settings-border)] px-3 hover:bg-[var(--settings-nav-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateAgents({ delete_agent_history_with_workspace: true }, true);
                  setConfirmDeleteOpen(false);
                }}
                className="h-8 cursor-pointer rounded-md bg-destructive px-3 font-medium text-destructive-foreground"
              >
                Turn on
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
