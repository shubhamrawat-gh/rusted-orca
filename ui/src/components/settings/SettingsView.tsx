import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Bot,
  Info,
  Keyboard,
  Mic,
  MousePointerClick,
  Network,
  Palette,
  Search,
  UserCog
} from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type {
  AppConfig,
  KeybindingsConfig,
  OnboardingProgressSnapshot
} from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { KeelMark } from '../icons/KeelIcons';
import { AccountsSettingsPane } from './AccountsSettingsPane';
import { AgentsSettingsPane } from './AgentsSettingsPane';
import { ComputerUseSettingsPane } from './ComputerUseSettingsPane';
import { OnboardingChecklistPane } from './OnboardingChecklistPane';
import { OrchestrationSettingsPane } from './OrchestrationSettingsPane';
import { VoiceSettingsPane } from './VoiceSettingsPane';

type SectionId =
  | 'setup-guide'
  | 'appearance'
  | 'shortcuts'
  | 'notifications'
  | 'agents'
  | 'accounts'
  | 'orchestration'
  | 'computer-use'
  | 'voice'
  | 'about';

interface NavSectionItem {
  id: SectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const NAV_GROUPS: { id: string; title: string; items: NavSectionItem[] }[] = [
  {
    id: 'general',
    title: 'General',
    items: [
      { id: 'appearance', label: 'Appearance', icon: Palette },
      { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
      { id: 'notifications', label: 'Notifications', icon: Bell }
    ]
  },
  {
    id: 'capabilities',
    title: 'AI Capabilities',
    items: [
      { id: 'agents', label: 'Agents', icon: Bot },
      { id: 'accounts', label: 'AI Provider Accounts', icon: UserCog, badge: 'Optional' },
      { id: 'orchestration', label: 'Orchestration', icon: Network },
      { id: 'computer-use', label: 'Computer Use', icon: MousePointerClick },
      { id: 'voice', label: 'Voice', icon: Mic }
    ]
  },
  {
    id: 'system',
    title: 'System',
    items: [{ id: 'about', label: 'About Keel', icon: Info }]
  }
];

const ALL_SECTION_LABELS: Record<SectionId, string> = {
  'setup-guide': 'Onboarding checklist',
  appearance: 'Appearance',
  shortcuts: 'Shortcuts',
  notifications: 'Notifications',
  agents: 'Agents',
  accounts: 'AI Provider Accounts',
  orchestration: 'Orchestration',
  'computer-use': 'Computer Use',
  voice: 'Voice',
  about: 'About Keel'
};

const KEYBINDING_FIELDS: { key: keyof KeybindingsConfig; label: string }[] = [
  { key: 'command_palette', label: 'Search Everything' },
  { key: 'new_tab', label: 'New Terminal Tab' },
  { key: 'close_pane', label: 'Close Pane / Tab' },
  { key: 'split_right', label: 'Split Pane Right' },
  { key: 'split_down', label: 'Split Pane Down' },
  { key: 'zoom_pane', label: 'Zoom / Expand Pane' },
  { key: 'open_settings', label: 'Open Settings' },
  { key: 'toggle_git', label: 'Source Control Panel' },
  { key: 'toggle_files', label: 'File Explorer Panel' },
  { key: 'dictation', label: 'Voice Dictation' }
];

function OnboardingRing({ done, total }: { done: number; total: number }): React.JSX.Element {
  const safeTotal = Math.max(1, total);
  const ratio = Math.min(1, Math.max(0, done / safeTotal));
  const r = 7;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - ratio);
  return (
    <svg className="size-4 shrink-0 -rotate-90 text-muted-foreground" viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r={r} fill="none" stroke="currentColor" strokeWidth="2" opacity="0.25" />
      <circle
        cx="10"
        cy="10"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
      />
    </svg>
  );
}

export function SettingsView(): React.JSX.Element {
  const config = useAppStore((s) => s.config);
  const configPath = useAppStore((s) => s.configPath);
  const shells = useAppStore((s) => s.shells);
  const presets = useAppStore((s) => s.presets);
  const activeSection = useAppStore((s) => s.settingsActiveSection) as SectionId;
  const setSection = useAppStore((s) => s.setSettingsSection);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const saveConfig = useAppStore((s) => s.saveConfig);

  const [draft, setDraft] = useState<AppConfig>(() => structuredClone(config));
  const [scrollbackMb, setScrollbackMb] = useState(() =>
    Math.max(1, Math.round(config.scrollback_cap_bytes / (1024 * 1024)))
  );
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [onboarding, setOnboarding] = useState<OnboardingProgressSnapshot | null>(null);

  useEffect(() => {
    setDraft(structuredClone(config));
    setScrollbackMb(Math.max(1, Math.round(config.scrollback_cap_bytes / (1024 * 1024))));
  }, [config]);

  useEffect(() => {
    void engineClient.getOnboardingStatus().then(setOnboarding).catch(() => {});
  }, []);

  const q = search.trim().toLowerCase();
  const currentSection: SectionId =
    activeSection in ALL_SECTION_LABELS ? activeSection : 'appearance';

  const commitSave = async () => {
    setSaving(true);
    try {
      await saveConfig({
        ...draft,
        scrollback_cap_bytes: Math.max(1, Math.min(64, Math.round(scrollbackMb))) * 1024 * 1024
      });
      const updatedOnboarding = await engineClient.getOnboardingStatus();
      setOnboarding(updatedOnboarding);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-keel-settings=""
      className="flex min-h-0 flex-1 overflow-hidden bg-background text-foreground"
    >
      {/* Left 280px Settings Navigation Sidebar (matching upstream SettingsSidebar.tsx) */}
      <aside className="flex w-[280px] shrink-0 flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar text-worktree-sidebar-foreground select-none">
        <div className="flex h-[var(--app-header-height)] items-center gap-2 border-b border-worktree-sidebar-border px-2.5">
          <button
            type="button"
            onClick={closeSettings}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to workspace
          </button>
        </div>

        <div className="p-2.5">
          <div className="flex items-center gap-2 rounded-md border border-worktree-sidebar-border bg-background/40 px-2.5 py-1.5">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search settings..."
              className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>

        {/* Pinned Onboarding checklist row matching upstream layout */}
        {!q || 'onboarding checklist setup guide'.includes(q) ? (
          <div className="border-b border-worktree-sidebar-border/80 px-2.5 pb-2">
            <button
              type="button"
              onClick={() => setSection('setup-guide')}
              aria-current={currentSection === 'setup-guide' ? 'page' : undefined}
              className={cn(
                'flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors',
                currentSection === 'setup-guide'
                  ? 'bg-worktree-sidebar-accent text-foreground ring-1 ring-worktree-sidebar-ring/30'
                  : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8 hover:text-foreground'
              )}
            >
              <OnboardingRing
                done={onboarding?.done_count ?? 0}
                total={onboarding?.total ?? 6}
              />
              <span className="flex-1 truncate">Onboarding checklist</span>
            </button>
          </div>
        ) : null}

        <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3 scrollbar-sleek">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (sec) => !q || sec.label.toLowerCase().includes(q) || group.title.toLowerCase().includes(q)
            );
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.id} className="space-y-1.5">
                <p className="px-3 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                  {group.title}
                </p>
                <div className="space-y-0.5">
                  {visibleItems.map((sec) => {
                    const Icon = sec.icon;
                    const active = currentSection === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setSection(sec.id)}
                        className={cn(
                          'flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] transition-colors',
                          active
                            ? 'bg-worktree-sidebar-accent font-medium text-foreground ring-1 ring-worktree-sidebar-ring/30'
                            : 'text-worktree-sidebar-foreground/70 hover:bg-worktree-sidebar-foreground/8 hover:text-foreground'
                        )}
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{sec.label}</span>
                        {sec.badge ? (
                          <span className="ml-auto rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                            {sec.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          data-tauri-drag-region
          className="flex h-[var(--app-header-height)] min-h-[36px] shrink-0 items-center justify-between border-b border-border bg-card px-5"
        >
          <h1 className="text-[15px] font-semibold tracking-tight text-foreground">
            Settings — {ALL_SECTION_LABELS[currentSection]}
          </h1>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void commitSave()}
              className="inline-flex h-7 cursor-pointer items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {saving ? 'Saving...' : 'Save changes'}
            </button>
            <div className="window-controls-titlebar-spacer" />
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-6 scrollbar-sleek">
          <div className="mx-auto max-w-3xl space-y-6">
            {currentSection === 'setup-guide' ? (
              <OnboardingChecklistPane
                draft={draft}
                setDraft={setDraft}
                onNavigateSection={(id) => setSection(id)}
                onProgressUpdated={setOnboarding}
              />
            ) : null}

            {currentSection === 'appearance' ? (
              <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
                <div>
                  <h2 className="text-[15px] font-semibold">Appearance &amp; Terminal</h2>
                  <p className="text-[12.5px] text-muted-foreground">
                    Synced live with hot-reloaded TOML configuration
                    {configPath ? `: ${configPath}` : ''}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Color Theme</span>
                    <select
                      value={draft.theme}
                      onChange={(e) =>
                        setDraft({ ...draft, theme: e.target.value as 'dark' | 'light' })
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
                    >
                      <option value="dark">Dark</option>
                      <option value="light">Light</option>
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Default Shell</span>
                    <select
                      value={draft.default_shell ?? ''}
                      onChange={(e) =>
                        setDraft({ ...draft, default_shell: e.target.value || null })
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
                    >
                      <option value="">Auto-detect</option>
                      {shells.map((sh) => (
                        <option key={sh.id} value={sh.id}>
                          {sh.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Terminal Font Size (px)</span>
                    <input
                      type="number"
                      min={9}
                      max={28}
                      value={draft.font_size}
                      onChange={(e) =>
                        setDraft({ ...draft, font_size: Number(e.target.value) || 14 })
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
                    />
                  </label>

                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Scrollback Cap (MiB)</span>
                    <input
                      type="number"
                      min={1}
                      max={64}
                      value={scrollbackMb}
                      onChange={(e) => setScrollbackMb(Number(e.target.value) || 4)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
                    />
                  </label>
                </div>

                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium text-foreground">Terminal Font Family</span>
                  <input
                    type="text"
                    value={draft.font_family}
                    onChange={(e) => setDraft({ ...draft, font_family: e.target.value })}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs">
                    <span className="font-medium text-foreground">Terminal Right-Click Action</span>
                    <select
                      value={draft.terminal_right_click_action}
                      onChange={(e) =>
                        setDraft({ ...draft, terminal_right_click_action: e.target.value })
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
                    >
                      <option value="menu">Context menu (Copy, Paste, Diagnostics)</option>
                      <option value="paste">Paste directly</option>
                    </select>
                  </label>
                  <div className="flex flex-col justify-end gap-2 text-xs">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.terminal_copy_on_select}
                        onChange={(e) =>
                          setDraft({ ...draft, terminal_copy_on_select: e.target.checked })
                        }
                        className="size-3.5 accent-keel-accent"
                      />
                      <span>Copy selected terminal text automatically</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.terminal_confirm_multiline_paste}
                        onChange={(e) =>
                          setDraft({ ...draft, terminal_confirm_multiline_paste: e.target.checked })
                        }
                        className="size-3.5 accent-keel-accent"
                      />
                      <span>Confirm before multi-line paste</span>
                    </label>
                  </div>
                </div>
              </section>
            ) : null}

            {currentSection === 'agents' ? (
              <AgentsSettingsPane draft={draft} setDraft={setDraft} presets={presets} />
            ) : null}

            {currentSection === 'accounts' ? (
              <AccountsSettingsPane draft={draft} setDraft={setDraft} />
            ) : null}

            {currentSection === 'orchestration' ? (
              <OrchestrationSettingsPane draft={draft} setDraft={setDraft} />
            ) : null}

            {currentSection === 'computer-use' ? <ComputerUseSettingsPane /> : null}

            {currentSection === 'voice' ? (
              <VoiceSettingsPane
                draft={draft}
                setDraft={setDraft}
                onOpenShortcuts={() => setSection('shortcuts')}
              />
            ) : null}

            {currentSection === 'shortcuts' ? (
              <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
                <div>
                  <h2 className="text-[15px] font-semibold">Keyboard Shortcuts</h2>
                  <p className="text-[12.5px] text-muted-foreground">
                    Use <code className="font-mono">Mod</code> for Ctrl on Windows/Linux or Cmd on macOS.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {KEYBINDING_FIELDS.map((field) => (
                    <label key={field.key} className="space-y-1 text-xs">
                      <span className="text-muted-foreground">{field.label}</span>
                      <input
                        type="text"
                        value={draft.keybindings[field.key] ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            keybindings: { ...draft.keybindings, [field.key]: e.target.value }
                          })
                        }
                        className="h-8 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none"
                      />
                    </label>
                  ))}
                </div>
              </section>
            ) : null}

            {currentSection === 'notifications' ? (
              <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
                <div>
                  <h2 className="text-[15px] font-semibold">Notifications</h2>
                  <p className="text-[12.5px] text-muted-foreground">
                    Keel fires one alert per agent transition into Needs Input or Done.
                  </p>
                </div>

                <label className="flex cursor-pointer items-center gap-3 text-xs">
                  <input
                    type="checkbox"
                    checked={draft.notifications_muted}
                    onChange={(e) =>
                      setDraft({ ...draft, notifications_muted: e.target.checked })
                    }
                    className="size-4 rounded border-input"
                  />
                  <span>Mute desktop &amp; in-app agent notifications</span>
                </label>
              </section>
            ) : null}

            {currentSection === 'about' ? (
              <section className="space-y-4 rounded-[10px] border border-border bg-card p-5">
                <div className="flex items-center gap-3.5">
                  <KeelMark className="size-12 shrink-0" />
                  <div>
                    <h2 className="text-[15px] font-semibold">Keel v0.1.0</h2>
                    <p className="text-[12.5px] text-muted-foreground">
                      Rust-native multi-worktree agent &amp; terminal workbench
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-muted/30 p-3.5 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-medium text-foreground">Third-Party &amp; Upstream MIT Notices</p>
                  <p className="mt-1">
                    Keel&apos;s interface layout, design tokens, and interaction architecture follow
                    the MIT-licensed upstream desktop workbench. The full copyright and permission
                    notice is preserved in{' '}
                    <code className="font-mono">THIRD_PARTY_NOTICES.md</code> and its companion
                    root MIT license file.
                  </p>
                  <p className="mt-2">
                    Bundled <code className="font-mono">Geist-Variable.woff2</code> font is licensed
                    under the SIL Open Font License 1.1.
                  </p>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
