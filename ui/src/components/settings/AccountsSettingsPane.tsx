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
import {
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch
} from './SettingsPrimitives';

export function AccountsSettingsPane({
  draft,
  onUpdate
}: {
  draft: AppConfig;
  onUpdate: (updater: AppConfig | ((prev: AppConfig) => AppConfig), options?: { immediate?: boolean }) => void;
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
    onUpdate((prev) => ({ ...prev, accounts: { ...prev.accounts, ...patch } }), {
      immediate: true
    });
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
      <SettingsSection
        title={
          <span className="inline-flex items-center gap-2">
            {icon}
            <span>{title}</span>
          </span>
        }
        action={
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
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] bg-[var(--settings-card)] px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-[var(--settings-nav-hover)]"
          >
            <Plus className="size-3.5" />
            Add account
          </button>
        }
      >
        <div
          className={cn(
            'flex items-center justify-between gap-4 px-5 py-3.5',
            !anyActiveSlot && 'bg-foreground/[0.03]'
          )}
        >
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-foreground">System default</div>
            <div className="truncate text-[12px] text-muted-foreground">
              {systemEmail ?? `Uses standard ${provider === 'claude' ? '~/.claude' : '~/.codex'} login`}
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              const next = await engineClient.selectManagedAccount(provider, null);
              setSnap(next);
            }}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-2.5 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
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
          <div className="flex items-center gap-2 bg-[var(--settings-card-subtle)] px-5 py-2.5">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${title} slots...`}
              className="flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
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
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {filtered.length} of {accounts.length}
            </span>
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <div className="px-5 py-5 text-center text-[12px] text-muted-foreground">
            {accounts.length === 0
              ? `No managed ${title} slots yet. Add a profile and sign in from the official CLI.`
              : `No accounts match "${query}".`}
          </div>
        ) : (
          filtered.map((slot, idx) => (
            <div
              key={slot.id}
              className={cn(
                'flex items-center justify-between gap-3 px-5 py-3.5',
                slot.is_active && 'bg-foreground/[0.03]'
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
                    <SettingsInput
                      autoFocus
                      value={renaming.value}
                      onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                      className="h-7 text-xs"
                    />
                    <button
                      type="submit"
                      className="h-7 cursor-pointer rounded-md bg-primary px-2.5 text-[11px] font-medium text-primary-foreground"
                    >
                      Save
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="flex items-center gap-2 truncate text-[13px] font-medium text-foreground">
                      <span>{slot.display_name || slot.email}</span>
                      {slot.plan ? (
                        <span className="rounded bg-foreground/[0.08] px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                          {slot.plan}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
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
                      className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === filtered.length - 1}
                      onClick={() => void moveSlot(provider, slot.id, 1)}
                      className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground disabled:opacity-30"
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
                  className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground"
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
                  className="ml-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-[var(--settings-border)] px-2.5 text-[11.5px] font-medium text-foreground hover:bg-[var(--settings-nav-hover)]"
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
          ))
        )}
      </SettingsSection>
    );
  };

  return (
    <div className="space-y-8">
      <SettingsSection title="Account routing">
        <SettingsRow
          htmlFor="keel-acc-auto-switch"
          title="Switch accounts automatically"
          badge={
            <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              Beta
            </span>
          }
          description="Rotate to the next ordered managed account slot when a provider hits quota limits"
        >
          <SettingsSwitch
            id="keel-acc-auto-switch"
            checked={acc.automatic_switching}
            onCheckedChange={(checked) => updateAcc({ automatic_switching: checked })}
          />
        </SettingsRow>

        <SettingsRow
          title="Account location"
          description="Host environment used when reading and switching managed CLI credentials"
        >
          <SettingsSelect
            value={acc.local_runtime}
            ariaLabel="Account location"
            options={[
              { value: 'auto', label: 'Auto (Host default)' },
              { value: 'host', label: 'Windows Host' },
              { value: 'wsl', label: 'WSL' }
            ]}
            onValueChange={(val) => updateAcc({ local_runtime: val })}
          />
        </SettingsRow>
      </SettingsSection>

      {renderManagedSection(
        'claude',
        'Claude',
        <ClaudeIcon size={16} />,
        snap?.claude ?? [],
        snap?.system_claude_email ?? null,
        searchClaude,
        setSearchClaude
      )}

      <SettingsSection title="Claude session behavior">
        <SettingsRow
          htmlFor="keel-acc-claude-polling"
          title="Claude usage polling"
          description="Periodically read active Claude account quota state"
        >
          <SettingsSwitch
            id="keel-acc-claude-polling"
            checked={acc.claude_usage_polling}
            onCheckedChange={(checked) => updateAcc({ claude_usage_polling: checked })}
          />
        </SettingsRow>

        <SettingsRow
          title="Switch behavior for running terminals"
          description="Action taken when switching accounts while Claude is running"
        >
          <SettingsSelect
            value={acc.claude_switch_running_sessions}
            ariaLabel="Switch behavior for running Claude sessions"
            options={[
              { value: 'ask', label: 'Restart idle sessions' },
              { value: 'restart', label: 'Always restart' },
              { value: 'keep', label: 'Never restart' }
            ]}
            onValueChange={(val) => updateAcc({ claude_switch_running_sessions: val })}
          />
        </SettingsRow>
      </SettingsSection>

      {snap?.codex_warning ? (
        <div className="flex items-center gap-2.5 rounded-[10px] border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-4 py-3 text-[12.5px] text-[var(--status-warning-text)]">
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

      <SettingsSection
        title="Official CLI authentication"
        action={
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[var(--settings-border)] bg-[var(--settings-card)] px-2.5 text-[12px] text-foreground hover:bg-[var(--settings-nav-hover)]"
          >
            Refresh
          </button>
        }
      >
        {(snap?.detected ?? []).length === 0 ? (
          <div className="px-5 py-5 text-[12.5px] text-muted-foreground">
            No CLI logins detected yet.
          </div>
        ) : (
          (snap?.detected ?? []).map((p) => (
            <div key={p.provider} className="flex items-center justify-between gap-4 px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <AgentPresetIcon presetId={p.provider} size={16} />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-foreground">{p.label}</div>
                  <div className="truncate text-[11.5px] text-muted-foreground">
                    {p.email ?? p.auth_source}
                  </div>
                </div>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium',
                  p.signed_in
                    ? 'bg-status-success/12 text-status-success'
                    : 'bg-foreground/[0.06] text-muted-foreground'
                )}
              >
                {p.signed_in ? 'Signed in' : 'Managed by CLI'}
              </span>
            </div>
          ))
        )}
      </SettingsSection>

      <SettingsSection
        title="Optional API keys & usage providers"
        description="Secrets are sealed on Windows using CurrentUser DPAPI and never echoed back in full."
      >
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
            <div key={item.key} className="space-y-2 px-5 py-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                  <KeyRound className="size-3.5 text-muted-foreground" />
                  {item.label}
                </span>
                {status?.configured ? (
                  <span className="rounded-full bg-status-success/12 px-2 py-0.5 font-mono text-[10.5px] text-status-success">
                    {status.hint} ({status.protection})
                  </span>
                ) : (
                  <span className="text-[11.5px] text-muted-foreground">Not set</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <SettingsInput
                  type="password"
                  value={secretInputs[item.key] ?? ''}
                  onChange={(e) =>
                    setSecretInputs((prev) => ({ ...prev, [item.key]: e.target.value }))
                  }
                  placeholder={status?.configured ? 'Replace existing key...' : item.placeholder}
                  className="flex-1 font-mono"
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
                    className="h-8 cursor-pointer rounded-md border border-[var(--settings-border)] px-2.5 text-xs text-foreground hover:bg-destructive/15 hover:text-destructive"
                  >
                    Forget
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}

        <SettingsRow title="MiniMax endpoint" description="Regional API host for MiniMax accounts">
          <SettingsSelect
            value={acc.minimax_endpoint}
            ariaLabel="MiniMax endpoint"
            options={[
              { value: 'overseas', label: 'Overseas (platform.minimax.io)' },
              { value: 'cn', label: 'China (platform.minimaxi.com)' }
            ]}
            onValueChange={(val) => updateAcc({ minimax_endpoint: val })}
          />
        </SettingsRow>

        <SettingsRow
          title="GLM Coding Plan site"
          description="Regional host used for GLM Coding Plan usage queries"
        >
          <SettingsSelect
            value={acc.zcode_plan_site}
            ariaLabel="GLM Coding Plan site"
            options={[
              { value: 'zai', label: 'Z.AI (z.ai)' },
              { value: 'bigmodel', label: 'Zhipu · BigModel (open.bigmodel.cn)' }
            ]}
            onValueChange={(val) => updateAcc({ zcode_plan_site: val })}
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
