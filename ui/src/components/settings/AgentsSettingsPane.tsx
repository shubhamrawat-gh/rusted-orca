import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, RefreshCw } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentCatalogStatus, AgentPreset, AppConfig } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { AgentInstallButton, AgentPresetIcon } from '../icons/AgentPresetIcon';

const PERMISSION_OPTIONS = [
  { id: 'own', label: "Each agent's own settings" },
  { id: 'ask', label: 'Ask before running tools' },
  { id: 'accept-edits', label: 'Accept edits automatically' },
  { id: 'auto', label: 'Approve for me (Auto)' },
  { id: 'full-access', label: 'Full access (YOLO)' }
];

export function AgentsSettingsPane({
  draft,
  setDraft,
  presets
}: {
  draft: AppConfig;
  setDraft: React.Dispatch<React.SetStateAction<AppConfig>>;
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
  const updateAgents = (patch: Partial<AppConfig['agents']>) => {
    setDraft((prev) => ({
      ...prev,
      agents: { ...prev.agents, ...patch }
    }));
  };

  const detectedCount = catalog.filter((c) => c.installed).length;

  return (
    <div className="space-y-6">
      {/* Open agents as */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <div>
          <h2 className="text-[15px] font-semibold">Open agents as</h2>
          <p className="text-[12.5px] text-muted-foreground">
            Choose whether new agent launches open inside native agent CLIs or structured chat views.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              {
                id: 'terminal',
                title: 'Terminal',
                desc: "Each agent's own fast Rust ConPTY CLI."
              },
              {
                id: 'chat',
                title: 'Chat',
                desc: 'Structured messages, prompts, and visual responses.'
              }
            ] as const
          ).map((opt) => {
            const active = ag.default_surface === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateAgents({ default_surface: opt.id })}
                className={cn(
                  'cursor-pointer rounded-lg border p-3.5 text-left transition-colors',
                  active
                    ? 'border-ring bg-accent text-foreground'
                    : 'border-border bg-background/40 text-muted-foreground hover:text-foreground'
                )}
              >
                <div className="text-xs font-semibold text-foreground">{opt.title}</div>
                <div className="mt-1 text-[11.5px]">{opt.desc}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* New agents defaults */}
      <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
        <h2 className="text-[15px] font-semibold">New agents</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-foreground">Default agent</span>
            <select
              value={ag.default_agent}
              onChange={(e) => updateAgents({ default_agent: e.target.value })}
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
            >
              <option value="auto">Auto (first installed CLI)</option>
              <option value="blank">Blank Terminal</option>
              {presets
                .filter((p) => p.id !== 'shell')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-foreground">Permissions</span>
            <select
              value={ag.permission_default}
              onChange={(e) => updateAgents({ permission_default: e.target.value })}
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
            >
              {PERMISSION_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* Installed & Available Agents */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-semibold">Installed &amp; available agents</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {detectedCount} detected
              </span>
            </div>
            <p className="text-[12.5px] text-muted-foreground">
              Probed directly on your system PATH; overrides merge with{' '}
              <code className="font-mono">config.toml</code> / <code className="font-mono">agents.toml</code>.
            </p>
          </div>
          <button
            type="button"
            disabled={probing}
            onClick={() => void probe()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 text-xs hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className={cn('size-3.5', probing && 'animate-spin')} />
            Refresh
          </button>
        </div>

        <div className="divide-y divide-border rounded-lg border border-border">
          {catalog.map((item) => {
            const expanded = expandedId === item.id;
            const disabled = ag.disabled_agents.includes(item.id);
            const permOverride = ag.permission_overrides[item.id] ?? '';
            const cmdOverride = ag.cmd_overrides[item.id] ?? '';
            const extraArgs = ag.default_args[item.id] ?? '';

            return (
              <div key={item.id} className="text-xs">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : item.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <AgentPresetIcon presetId={item.id} command={item.command} name={item.name} size={16} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{item.name}</span>
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px]',
                            item.installed
                              ? 'bg-status-success/15 text-status-success'
                              : 'bg-muted text-muted-foreground'
                          )}
                        >
                          {item.installed ? 'Installed' : 'Not on PATH'}
                        </span>
                        {permOverride ? (
                          <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] text-foreground">
                            {permOverride}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {item.resolved_path ?? item.command}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2.5">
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
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      Docs <ExternalLink className="size-3" />
                    </a>
                    <input
                      type="checkbox"
                      aria-label={`Enable ${item.name}`}
                      checked={!disabled}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? ag.disabled_agents.filter((x) => x !== item.id)
                          : [...ag.disabled_agents, item.id];
                        updateAgents({ disabled_agents: next });
                      }}
                      className="size-4 cursor-pointer rounded border-input"
                    />
                  </div>
                </div>

                {expanded ? (
                  <div className="space-y-3 border-t border-border/60 bg-background/40 px-4 py-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">Permissions override</span>
                        <select
                          value={permOverride}
                          onChange={(e) => {
                            const nextMap = { ...ag.permission_overrides };
                            if (e.target.value) nextMap[item.id] = e.target.value;
                            else delete nextMap[item.id];
                            updateAgents({ permission_overrides: nextMap });
                          }}
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none"
                        >
                          <option value="">Use default ({ag.permission_default})</option>
                          {item.supported_permissions.map((mode) => (
                            <option key={mode} value={mode}>
                              {mode}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">Command path override</span>
                        <input
                          value={cmdOverride}
                          onChange={(e) => {
                            const nextMap = { ...ag.cmd_overrides };
                            if (e.target.value) nextMap[item.id] = e.target.value;
                            else delete nextMap[item.id];
                            updateAgents({ cmd_overrides: nextMap });
                          }}
                          placeholder={item.command}
                          className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground outline-none"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">Default arguments</span>
                        <input
                          value={extraArgs}
                          onChange={(e) => {
                            const nextMap = { ...ag.default_args };
                            if (e.target.value) nextMap[item.id] = e.target.value;
                            else delete nextMap[item.id];
                            updateAgents({ default_args: nextMap });
                          }}
                          placeholder="--model sonnet"
                          className="h-8 w-full rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground outline-none"
                        />
                      </label>
                    </div>
                    {item.install_command ? (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card/60 px-2.5 py-1.5 text-[11px]">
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
          })}
        </div>
      </section>

      {/* Local Host Behavior & History */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <h2 className="text-[15px] font-semibold">Host behavior &amp; lifecycle</h2>

        {wslSupported ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-2.5">
            <div>
              <div className="font-medium text-foreground">Agent runtime</div>
              <div className="text-[11px] text-muted-foreground">
                Run new agents directly on Windows or inside WSL.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={ag.local_runtime}
                onChange={(e) => updateAgents({ local_runtime: e.target.value })}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="windows-host">Windows</option>
                <option value="wsl">WSL</option>
              </select>
              {ag.local_runtime === 'wsl' && wslDistros.length > 0 ? (
                <select
                  value={ag.wsl_distro ?? wslDistros[0]}
                  onChange={(e) => updateAgents({ wsl_distro: e.target.value })}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {wslDistros.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </div>
        ) : null}

        {(
          [
            [
              'status_hooks_enabled',
              'Agent status hooks',
              'Track live terminal OSC titles & permission prompts to notify once per state transition.'
            ],
            [
              'check_cli_updates',
              'Check for agent CLI updates',
              'Detect newer releases for installed coding agents.'
            ],
            [
              'claude_subagent_navigation',
              'Claude subagent navigation',
              'Allow quick inspection and jump links for spawned Claude subagents.'
            ],
            [
              'workspace_trust_enabled',
              'Trust the folder when Keel starts an agent',
              'Pre-approve repository directories managed inside Keel worktrees.'
            ],
            [
              'codex_share_history',
              'Share Codex history across accounts',
              'Share session transcripts when switching between Codex account slots.'
            ],
            [
              'codex_terminal_isolation',
              'Run each Codex terminal on its own server',
              'Isolate parallel Codex CLI processes per terminal pane.'
            ],
            [
              'auto_generate_tab_titles',
              'Auto-generate tab titles',
              'Update terminal tab titles from live agent activity marks.'
            ],
            [
              'prompt_cache_timer_enabled',
              'Prompt cache timer',
              'Show a countdown in the sidebar after a Claude agent becomes idle.'
            ]
          ] as const
        ).map(([key, label, desc]) => (
          <label
            key={key}
            className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5"
          >
            <div>
              <div className="font-medium text-foreground">{label}</div>
              <div className="text-[11px] text-muted-foreground">{desc}</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(ag[key])}
              onChange={(e) => updateAgents({ [key]: e.target.checked })}
              className="size-4 shrink-0 rounded border-input"
            />
          </label>
        ))}

        {ag.prompt_cache_timer_enabled ? (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
            <span className="font-medium text-foreground">Prompt cache timer duration</span>
            <select
              value={ag.prompt_cache_ttl_ms}
              onChange={(e) => updateAgents({ prompt_cache_ttl_ms: Number(e.target.value) })}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value={300_000}>5 minutes</option>
              <option value={3_600_000}>1 hour</option>
            </select>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
          <div>
            <div className="font-medium text-foreground">Keep computer awake</div>
            <div className="text-[11px] text-muted-foreground">
              Prevent idle sleep while agents are actively running.
            </div>
          </div>
          <div className="inline-flex rounded-md border border-border p-0.5">
            {(['off', 'agent', 'on'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateAgents({ computer_awake_mode: m })}
                className={cn(
                  'cursor-pointer rounded px-2.5 py-1 text-[11px] capitalize transition-colors',
                  ag.computer_awake_mode === m
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {m === 'agent' ? 'Agent' : m === 'on' ? 'On' : 'Off'}
              </button>
            ))}
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/70 px-3.5 py-2.5">
          <div>
            <div className="font-medium text-foreground">
              Delete Claude Code and Codex history when a workspace is deleted
            </div>
            <div className="text-[11px] text-muted-foreground">
              Remove workspace transcript state together with deleted git worktrees.
            </div>
          </div>
          <input
            type="checkbox"
            checked={ag.delete_agent_history_with_workspace}
            onChange={(e) => {
              if (e.target.checked) {
                setConfirmDeleteOpen(true);
              } else {
                updateAgents({ delete_agent_history_with_workspace: false });
              }
            }}
            className="size-4 shrink-0 rounded border-input"
          />
        </label>
      </section>

      <Dialog.Root open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-border bg-card p-5 text-xs shadow-floating">
            <Dialog.Title className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <AlertTriangle className="size-4 text-amber-500" />
              Delete Claude Code and Codex history?
            </Dialog.Title>
            <p className="mt-2 text-muted-foreground">
              When turned on, removing a worktree in Keel also deletes matching workspace transcripts.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-8 cursor-pointer rounded-md border border-border px-3 hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateAgents({ delete_agent_history_with_workspace: true });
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
