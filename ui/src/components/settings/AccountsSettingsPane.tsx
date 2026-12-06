import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  KeyRound,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X
} from 'lucide-react';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type {
  AppConfig,
  ManagedProviderAccount,
  ProviderAccountsSnapshot
} from '../../lib/types';
import { AgentPresetIcon, ClaudeIcon, OpenAIIcon } from '../icons/AgentPresetIcon';

export function AccountsSettingsPane({
  draft,
  setDraft
}: {
  draft: AppConfig;
  setDraft: React.Dispatch<React.SetStateAction<AppConfig>>;
}): React.JSX.Element {
  const [snap, setSnap] = useState<ProviderAccountsSnapshot | null>(null);
  const [searchClaude, setSearchClaude] = useState('');
  const [searchCodex, setSearchCodex] = useState('');
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ provider: string; id: string; value: string } | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    const next = await engineClient.getProviderAccounts();
    setSnap(next);
  };

  useEffect(() => {
    void reload();
  }, []);

  const acc = draft.accounts;
  const updateAcc = (patch: Partial<AppConfig['accounts']>) => {
    setDraft((prev) => ({ ...prev, accounts: { ...prev.accounts, ...patch } }));
  };

  const secretByKey = (key: string) => snap?.secrets.find((s) => s.key === key) ?? null;

  const handleSaveSecret = async (key: string) => {
    const val = (secretInputs[key] ?? '').trim();
    if (!val) return;
    setBusy(true);
    try {
      await engineClient.saveProviderSecret(key, val);
      setSecretInputs((prev) => ({ ...prev, [key]: '' }));
      await reload();
      toast.success('Credential saved.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSecret = async (key: string) => {
    setBusy(true);
    try {
      await engineClient.deleteProviderSecret(key);
      await reload();
      toast.success('Credential removed.');
    } finally {
      setBusy(false);
    }
  };

  const moveSlot = async (provider: 'claude' | 'codex', id: string, dir: -1 | 1) => {
    if (!snap) return;
    const list = provider === 'claude' ? snap.claude : snap.codex;
    const ids = list.map((x) => x.id);
    const idx = ids.indexOf(id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    const next = await engineClient.reorderManagedAccounts(provider, ids);
    setSnap(next);
  };

  const renderManagedSection = (
    provider: 'claude' | 'codex',
    title: string,
    icon: React.ReactNode,
    accounts: ManagedProviderAccount[],
    systemEmail: string | null,
    query: string,
    setQuery: (q: string) => void
  ) => {
    const filtered = accounts.filter((a) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        a.email.toLowerCase().includes(q) ||
        (a.display_name ?? '').toLowerCase().includes(q)
      );
    });
    const anyActiveSlot = accounts.some((a) => a.is_active);

    return (
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {icon}
            <h3 className="text-[14px] font-semibold text-foreground">{title}</h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const next = await engineClient.addManagedAccount(provider, null);
                setSnap(next);
                toast.success(`Added managed ${title} slot from current profile.`);
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-accent"
          >
            <Plus className="size-3.5" />
            Add account
          </button>
        </div>

        {/* System default card */}
        <div
          className={cn(
            'flex items-center justify-between rounded-lg border px-3.5 py-2.5',
            !anyActiveSlot
              ? 'border-ring bg-accent/60'
              : 'border-border bg-background/40'
          )}
        >
          <div>
            <div className="font-medium text-foreground">System default</div>
            <div className="text-[11px] text-muted-foreground">
              {systemEmail ?? `Uses standard ${provider === 'claude' ? '~/.claude' : '~/.codex'} login`}
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              const next = await engineClient.selectManagedAccount(provider, null);
              setSnap(next);
            }}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-[11px] hover:bg-accent"
          >
            {!anyActiveSlot ? (
              <>
                <Check className="size-3 text-status-success" />
                Active
              </>
            ) : (
              'Use default'
            )}
          </button>
        </div>

        {accounts.length > 0 ? (
          <div className="flex items-center gap-2 rounded-md border border-input bg-background/60 px-2.5 py-1">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search accounts..."
              className="flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="cursor-pointer text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
            <span className="text-[10px] text-muted-foreground">
              {filtered.length} of {accounts.length}
            </span>
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-3 text-center text-[11.5px] text-muted-foreground">
            {accounts.length === 0
              ? `No managed ${title} slots yet. Click Add account to snapshot an isolated credential lane.`
              : `No accounts match "${query}".`}
          </div>
        ) : (
          <div className="space-y-1.5">
            {filtered.map((slot, idx) => (
              <div
                key={slot.id}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-lg border px-3 py-2',
                  slot.is_active ? 'border-ring bg-accent/60' : 'border-border bg-background/40'
                )}
              >
                <div className="min-w-0 flex-1">
                  {renaming?.id === slot.id ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const next = await engineClient.renameManagedAccount(
                          provider,
                          slot.id,
                          renaming.value
                        );
                        setSnap(next);
                        setRenaming(null);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        autoFocus
                        value={renaming.value}
                        onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                        className="h-6 rounded border border-input bg-background px-1.5 text-xs outline-none"
                      />
                      <button type="submit" className="cursor-pointer rounded bg-primary px-2 py-0.5 text-[11px] text-primary-foreground">
                        Save
                      </button>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 truncate font-medium text-foreground">
                        <span>{slot.display_name || slot.email}</span>
                        {slot.plan ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                            {slot.plan}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {slot.email} · {slot.config_dir}
                      </div>
                    </>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {acc.automatic_switching && !query ? (
                    <>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void moveSlot(provider, slot.id, -1)}
                        className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === filtered.length - 1}
                        onClick={() => void moveSlot(provider, slot.id, 1)}
                        className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="size-3.5" />
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      setRenaming({ provider, id: slot.id, value: slot.display_name ?? slot.email })
                    }
                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent"
                    title="Rename slot"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await engineClient.removeManagedAccount(provider, slot.id);
                      setSnap(next);
                    }}
                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                    title="Remove slot"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await engineClient.selectManagedAccount(provider, slot.id);
                      setSnap(next);
                    }}
                    className="ml-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 text-[11px] hover:bg-accent"
                  >
                    {slot.is_active ? (
                      <>
                        <Check className="size-3 text-status-success" />
                        Active
                      </>
                    ) : (
                      'Use'
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top global switching controls */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <label className="flex cursor-pointer items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 font-medium text-foreground">
              <span>Switch accounts automatically</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                Beta
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              Rotate to the next ordered managed account slot when a provider hits quota limits.
            </div>
          </div>
          <input
            type="checkbox"
            checked={acc.automatic_switching}
            onChange={(e) => updateAcc({ automatic_switching: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span className="font-medium text-foreground">Account location</span>
          <select
            value={acc.local_runtime}
            onChange={(e) => updateAcc({ local_runtime: e.target.value })}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="auto">Auto (Host default)</option>
            <option value="host">Windows Host</option>
            <option value="wsl">WSL</option>
          </select>
        </div>
      </section>

      {renderManagedSection(
        'claude',
        'Claude',
        <ClaudeIcon size={16} />,
        snap?.claude ?? [],
        snap?.system_claude_email ?? null,
        searchClaude,
        setSearchClaude
      )}

      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <label className="flex cursor-pointer items-center justify-between gap-4">
          <span>Claude usage polling</span>
          <input
            type="checkbox"
            checked={acc.claude_usage_polling}
            onChange={(e) => updateAcc({ claude_usage_polling: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>
        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <span>When you switch accounts while Claude is running in terminals</span>
          <select
            value={acc.claude_switch_running_sessions}
            onChange={(e) => updateAcc({ claude_switch_running_sessions: e.target.value })}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="ask">Restart idle sessions</option>
            <option value="restart">Always restart</option>
            <option value="keep">Never restart</option>
          </select>
        </div>
      </section>

      {snap?.codex_warning ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-300">
          <ShieldAlert className="size-4 shrink-0" />
          <span>{snap.codex_warning}</span>
        </div>
      ) : null}

      {renderManagedSection(
        'codex',
        'Codex',
        <OpenAIIcon size={16} />,
        snap?.codex ?? [],
        snap?.system_codex_email ?? null,
        searchCodex,
        setSearchCodex
      )}

      {/* Detected CLI logins */}
      <section className="space-y-3 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold text-foreground">
            Detected CLI logins &amp; status
          </h3>
          <button
            type="button"
            onClick={() => void reload()}
            className="cursor-pointer rounded border border-border px-2 py-1 text-[11px] hover:bg-accent"
          >
            Refresh
          </button>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(snap?.detected ?? []).map((p) => (
            <div
              key={p.provider}
              className="flex items-center justify-between rounded-lg border border-border/80 bg-background/40 px-3 py-2"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AgentPresetIcon presetId={p.provider} size={15} />
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">{p.label}</div>
                  <div className="truncate text-[10.5px] text-muted-foreground">
                    {p.email ?? p.auth_source}
                  </div>
                </div>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                  p.signed_in
                    ? 'bg-status-success/15 text-status-success'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                {p.signed_in ? 'Signed in' : 'Not detected'}
              </span>
            </div>
          ))}
        </div>

        <label className="flex cursor-pointer items-center justify-between border-t border-border/60 pt-3">
          <span>Use Gemini CLI credentials (experimental)</span>
          <input
            type="checkbox"
            checked={acc.gemini_cli_oauth_enabled}
            onChange={(e) => updateAcc({ gemini_cli_oauth_enabled: e.target.checked })}
            className="size-4 rounded border-input"
          />
        </label>
      </section>

      {/* API Keys & Usage Providers (DPAPI-protected) */}
      <section className="space-y-4 rounded-[10px] border border-border bg-card p-5 text-xs">
        <div>
          <h3 className="text-[14px] font-semibold text-foreground">
            Optional API Keys &amp; Usage Providers
          </h3>
          <p className="text-[11.5px] text-muted-foreground">
            Secrets are sealed on Windows using CurrentUser DPAPI and never echoed back in full.
          </p>
        </div>

        {(
          [
            { key: 'opencode_go_api_key', label: 'OpenCode Go API key', placeholder: 'oc_...' },
            { key: 'minimax_api_key', label: 'MiniMax API key', placeholder: 'eyJ...' },
            { key: 'zcode_api_key', label: 'GLM Coding Plan (Z.AI) API key', placeholder: 'zai_...' },
            { key: 'deepseek_api_key', label: 'DeepSeek API key', placeholder: 'sk-...' }
          ] as const
        ).map((item) => {
          const status = secretByKey(item.key);
          return (
            <div key={item.key} className="space-y-1.5 rounded-lg border border-border/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <KeyRound className="size-3.5 text-muted-foreground" />
                  {item.label}
                </span>
                {status?.configured ? (
                  <span className="rounded bg-status-success/15 px-2 py-0.5 font-mono text-[10px] text-status-success">
                    {status.hint} ({status.protection})
                  </span>
                ) : (
                  <span className="text-[10.5px] text-muted-foreground">Not set</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={secretInputs[item.key] ?? ''}
                  onChange={(e) =>
                    setSecretInputs((prev) => ({ ...prev, [item.key]: e.target.value }))
                  }
                  placeholder={status?.configured ? 'Replace existing key...' : item.placeholder}
                  className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 font-mono text-xs outline-none"
                />
                <button
                  type="button"
                  disabled={busy || !(secretInputs[item.key] ?? '').trim()}
                  onClick={() => void handleSaveSecret(item.key)}
                  className="h-8 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
                >
                  Save
                </button>
                {status?.configured ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteSecret(item.key)}
                    className="h-8 cursor-pointer rounded-md border border-border px-2.5 text-xs hover:bg-destructive/15 hover:text-destructive"
                  >
                    Forget
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}

        <div className="grid grid-cols-1 gap-3 border-t border-border/60 pt-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-muted-foreground">MiniMax endpoint</span>
            <select
              value={acc.minimax_endpoint}
              onChange={(e) => updateAcc({ minimax_endpoint: e.target.value })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="overseas">Overseas (platform.minimax.io)</option>
              <option value="cn">China (platform.minimaxi.com)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-muted-foreground">GLM Coding Plan site</span>
            <select
              value={acc.zcode_plan_site}
              onChange={(e) => updateAcc({ zcode_plan_site: e.target.value })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="zai">Z.AI (z.ai)</option>
              <option value="bigmodel">Zhipu · BigModel (open.bigmodel.cn)</option>
            </select>
          </label>
        </div>
      </section>
    </div>
  );
}
