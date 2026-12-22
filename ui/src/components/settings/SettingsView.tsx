import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Bot,
  Check,
  Info,
  Keyboard,
  Loader2,
  Mic,
  MousePointerClick,
  Network,
  Search,
  SlidersHorizontal,
  UserCog,
  X
} from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type {
  AppConfig,
  KeybindingsConfig,
  OnboardingProgressSnapshot
} from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { KeelMark, ShortcutKeyCombo } from '../icons/KeelIcons';
import { AccountsSettingsPane } from './AccountsSettingsPane';
import { AgentsSettingsPane } from './AgentsSettingsPane';
import { ComputerUseSettingsPane } from './ComputerUseSettingsPane';
import { OnboardingChecklistPane } from './OnboardingChecklistPane';
import { OrchestrationSettingsPane } from './OrchestrationSettingsPane';
import {
  SettingsInput,
  SettingsPageHeader,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  SettingsVisualCard
} from './SettingsPrimitives';
import { VoiceSettingsPane } from './VoiceSettingsPane';

export type SectionId =
  | 'setup-guide'
  | 'appearance'
  | 'notifications'
  | 'shortcuts'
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
  keywords: string;
}

const NAV_GROUPS: { id: string; items: NavSectionItem[] }[] = [
  {
    id: 'general',
    items: [
      {
        id: 'appearance',
        label: 'Appearance',
        icon: SlidersHorizontal,
        keywords: 'theme dark light shell font family size scrollback buffer terminal right click copy paste'
      },
      {
        id: 'notifications',
        label: 'Notifications',
        icon: Bell,
        keywords: 'notifications mute desktop alerts needs input done'
      },
      {
        id: 'shortcuts',
        label: 'Shortcuts',
        icon: Keyboard,
        keywords: 'keyboard keybindings command palette split tab zoom dictation'
      }
    ]
  },
  {
    id: 'capabilities',
    items: [
      {
        id: 'agents',
        label: 'Agents',
        icon: Bot,
        keywords: 'agents cli terminal chat default permissions wsl hooks updates subagent trust codex history awake cache'
      },
      {
        id: 'accounts',
        label: 'AI Provider Accounts',
        icon: UserCog,
        keywords: 'accounts claude codex switching polling api key dpapi minimax deepseek opencode glm zai'
      },
      {
        id: 'orchestration',
        label: 'Orchestration',
        icon: Network,
        keywords: 'orchestration skill workers nested depth file locks coordinator approvals'
      },
      {
        id: 'computer-use',
        label: 'Computer Use',
        icon: MousePointerClick,
        keywords: 'computer use accessibility screen recording desktop automation skill'
      },
      {
        id: 'voice',
        label: 'Voice',
        icon: Mic,
        keywords: 'voice dictation speech model whisper parakeet microphone filler words vocabulary ai cleanup gpu'
      }
    ]
  },
  {
    id: 'system',
    items: [
      {
        id: 'about',
        label: 'About Keel',
        icon: Info,
        keywords: 'about version license mit geist notices config path'
      }
    ]
  }
];

const ALL_SECTION_LABELS: Record<SectionId, string> = {
  'setup-guide': 'Onboarding checklist',
  appearance: 'Appearance',
  notifications: 'Notifications',
  shortcuts: 'Shortcuts',
  agents: 'Agents',
  accounts: 'AI Provider Accounts',
  orchestration: 'Orchestration',
  'computer-use': 'Computer Use',
  voice: 'Voice',
  about: 'About Keel'
};

const KEYBINDING_FIELDS: { key: keyof KeybindingsConfig; label: string; hint: string }[] = [
  { key: 'command_palette', label: 'Search everything', hint: 'Open the command palette' },
  { key: 'new_tab', label: 'New terminal tab', hint: 'Create a shell tab in the active worktree' },
  { key: 'close_pane', label: 'Close pane or tab', hint: 'Close the focused terminal or chat' },
  { key: 'split_right', label: 'Split pane right', hint: 'Split the active pane horizontally' },
  { key: 'split_down', label: 'Split pane down', hint: 'Split the active pane vertically' },
  { key: 'zoom_pane', label: 'Zoom pane', hint: 'Toggle full-area zoom on the focused pane' },
  { key: 'open_settings', label: 'Open settings', hint: 'Switch between workspace and settings' },
  { key: 'toggle_git', label: 'Source control panel', hint: 'Toggle git changes in the right inspector' },
  { key: 'toggle_files', label: 'File explorer panel', hint: 'Toggle files and locks in the right inspector' },
  { key: 'dictation', label: 'Voice dictation', hint: 'Trigger speech-to-text dictation' }
];

function OnboardingRing({ done, total }: { done: number; total: number }): React.JSX.Element {
  const safeTotal = Math.max(1, total);
  const ratio = Math.min(1, Math.max(0, done / safeTotal));
  const r = 6.5;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - ratio);
  return (
    <svg className="size-4 shrink-0 -rotate-90 text-muted-foreground" viewBox="0 0 18 18" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="1.75" opacity="0.25" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
      />
    </svg>
  );
}

function ThemePreviewCard({ mode }: { mode: 'dark' | 'light' }): React.JSX.Element {
  const dark = mode === 'dark';
  return (
    <div className={cn('flex h-full w-full', dark ? 'bg-[#101114]' : 'bg-[#f4f4f6]')}>
      <div
        className={cn(
          'flex w-[32%] flex-col gap-1.5 border-r p-1.5',
          dark ? 'border-white/[0.06] bg-[#18191d]' : 'border-black/[0.07] bg-[#e9eaee]'
        )}
      >
        <div className="flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-[#3b82f6]" />
          <span className={cn('h-1 flex-1 rounded-full', dark ? 'bg-white/20' : 'bg-black/20')} />
        </div>
        <span className={cn('h-1 w-4/5 rounded-full', dark ? 'bg-white/12' : 'bg-black/12')} />
        <span className={cn('h-1 w-3/5 rounded-full', dark ? 'bg-white/10' : 'bg-black/10')} />
      </div>
      <div className={cn('flex flex-1 flex-col gap-1.5 p-2', dark ? 'bg-[#101114]' : 'bg-white')}>
        <div className="flex items-center gap-1">
          <span className={cn('h-1 w-5 rounded-full', dark ? 'bg-white/25' : 'bg-black/25')} />
          <span className={cn('h-1 w-4 rounded-full', dark ? 'bg-white/10' : 'bg-black/10')} />
        </div>
        <span className={cn('mt-0.5 h-1.5 w-4/5 rounded-full', dark ? 'bg-white/15' : 'bg-black/15')} />
        <span className={cn('h-1.5 w-3/5 rounded-full', dark ? 'bg-white/10' : 'bg-black/10')} />
      </div>
    </div>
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
  const [dirty, setDirty] = useState(false);
  const [onboarding, setOnboarding] = useState<OnboardingProgressSnapshot | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef(draft);
  const scrollbackRef = useRef(scrollbackMb);
  const debounceTimerRef = useRef<number | null>(null);

  draftRef.current = draft;
  scrollbackRef.current = scrollbackMb;

  useEffect(() => {
    setDraft(structuredClone(config));
    setScrollbackMb(Math.max(1, Math.round(config.scrollback_cap_bytes / (1024 * 1024))));
    setDirty(false);
  }, [config]);

  useEffect(() => {
    void engineClient.getOnboardingStatus().then(setOnboarding).catch(() => {});
  }, []);

  const persistSnapshot = useCallback(
    async (nextDraft: AppConfig, nextScrollbackMb: number) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setSaving(true);
      try {
        await saveConfig({
          ...nextDraft,
          scrollback_cap_bytes:
            Math.max(1, Math.min(64, Math.round(nextScrollbackMb || 4))) * 1024 * 1024
        });
        setDirty(false);
        const updatedOnboarding = await engineClient.getOnboardingStatus();
        setOnboarding(updatedOnboarding);
      } finally {
        setSaving(false);
      }
    },
    [saveConfig]
  );

  const updateConfigDraft = useCallback(
    (
      updater: AppConfig | ((prev: AppConfig) => AppConfig),
      options?: { immediate?: boolean }
    ) => {
      const next =
        typeof updater === 'function' ? updater(draftRef.current) : updater;
      draftRef.current = next;
      setDraft(next);
      setDirty(true);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (options?.immediate) {
        void persistSnapshot(next, scrollbackRef.current);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          void persistSnapshot(draftRef.current, scrollbackRef.current);
        }, 450);
      }
    },
    [persistSnapshot]
  );

  const updateScrollbackDraft = useCallback(
    (nextMb: number, immediate = false) => {
      scrollbackRef.current = nextMb;
      setScrollbackMb(nextMb);
      setDirty(true);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (immediate) {
        void persistSnapshot(draftRef.current, nextMb);
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          void persistSnapshot(draftRef.current, scrollbackRef.current);
        }, 450);
      }
    },
    [persistSnapshot]
  );

  const flushPendingSave = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      void persistSnapshot(draftRef.current, scrollbackRef.current);
    }
  }, [persistSnapshot]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleClose = () => {
    flushPendingSave();
    closeSettings();
  };

  const q = search.trim().toLowerCase();
  const setupMatches =
    !q ||
    'onboarding checklist setup guide worktrees notifications default agent skills script repos'.includes(
      q
    );

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            !q ||
            item.label.toLowerCase().includes(q) ||
            item.keywords.toLowerCase().includes(q)
        )
      })).filter((g) => g.items.length > 0),
    [q]
  );

  const allMatchingIds = useMemo(() => {
    const ids: SectionId[] = [];
    if (setupMatches) ids.push('setup-guide');
    for (const g of visibleGroups) {
      for (const item of g.items) ids.push(item.id);
    }
    return ids;
  }, [setupMatches, visibleGroups]);

  const currentSection: SectionId =
    activeSection in ALL_SECTION_LABELS ? activeSection : 'appearance';

  useEffect(() => {
    if (q && allMatchingIds.length > 0 && !allMatchingIds.includes(currentSection)) {
      setSection(allMatchingIds[0]);
    }
  }, [q, allMatchingIds, currentSection, setSection]);

  const shellOptions = useMemo(
    () => [
      { value: '', label: 'Auto-detect' },
      ...shells.map((sh) => ({ value: sh.id, label: sh.label }))
    ],
    [shells]
  );

  const headerSaveControl = (
    <div className="flex items-center gap-2">
      {saving ? (
        <span className="inline-flex items-center gap-1.5 px-2 py-1 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Saving...
        </span>
      ) : dirty ? (
        <button
          type="button"
          onClick={() => void persistSnapshot(draftRef.current, scrollbackRef.current)}
          className="inline-flex h-7 cursor-pointer items-center rounded-md bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          Save changes
        </button>
      ) : (
        <span className="inline-flex items-center gap-1.5 px-2 py-1 text-[12px] text-muted-foreground/80">
          <Check className="size-3.5 text-status-success" />
          Saved
        </span>
      )}
    </div>
  );

  const mobileNavOptions = useMemo(
    () =>
      (Object.keys(ALL_SECTION_LABELS) as SectionId[]).map((id) => ({
        value: id,
        label: ALL_SECTION_LABELS[id]
      })),
    []
  );

  return (
    <div
      data-keel-settings=""
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--settings-shell)] text-foreground"
    >
      {/* Top window drag strip leaving top-right window controls unobstructed */}
      <div
        data-tauri-drag-region
        className="flex h-[var(--app-header-height)] min-h-[36px] shrink-0 items-center justify-between px-4 select-none"
      >
        <div className="flex items-center gap-2 md:hidden">
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-[var(--settings-nav-hover)] hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to workspace
          </button>
        </div>
        <div data-tauri-drag-region className="hidden flex-1 md:block" />
        <div className="window-controls-titlebar-spacer" />
      </div>

      {/* Unified elevated settings surface */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[12px] border-t border-[var(--settings-border)] bg-[var(--settings-canvas)] md:flex-row">
        {/* Mobile section bar */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--settings-divider)] px-4 py-2.5 md:hidden">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
              className="h-8 w-full rounded-md bg-[var(--settings-nav-hover)] pr-7 pl-8 text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <SettingsSelect
            value={currentSection}
            options={mobileNavOptions}
            onValueChange={(next) => setSection(next)}
            ariaLabel="Settings section"
            variant="field"
            className="w-44"
          />
        </div>

        {/* Left Navigation Rail */}
        <aside className="hidden w-[248px] shrink-0 flex-col px-3.5 pt-6 pb-4 select-none md:flex">
          <button
            type="button"
            onClick={handleClose}
            className="mb-4 inline-flex w-fit cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-[var(--settings-nav-hover)] hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to workspace
          </button>

          <div className="mb-3">
            <div className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-[var(--settings-nav-hover)] focus-within:bg-[var(--settings-nav-hover)]">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={searchInputRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search"
                aria-label="Search settings"
                className="w-full bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
              />
              {search ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </div>
          </div>

          <nav className="flex-1 space-y-5 overflow-y-auto py-1 scrollbar-none">
            {setupMatches ? (
              <div>
                <button
                  type="button"
                  onClick={() => setSection('setup-guide')}
                  aria-current={currentSection === 'setup-guide' ? 'page' : undefined}
                  className={cn(
                    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
                    currentSection === 'setup-guide'
                      ? 'bg-[var(--settings-nav-active)] font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground'
                  )}
                >
                  <OnboardingRing
                    done={onboarding?.done_count ?? 0}
                    total={onboarding?.total ?? 6}
                  />
                  <span className="flex-1 truncate">Onboarding checklist</span>
                  {onboarding ? (
                    <span className="text-[11px] tabular-nums text-muted-foreground/75">
                      {onboarding.done_count}/{onboarding.total}
                    </span>
                  ) : null}
                </button>
              </div>
            ) : null}

            {visibleGroups.map((group) => (
              <div key={group.id} className="space-y-0.5">
                {group.items.map((sec) => {
                  const Icon = sec.icon;
                  const active = currentSection === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setSection(sec.id)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
                        active
                          ? 'bg-[var(--settings-nav-active)] font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-[var(--settings-nav-hover)] hover:text-foreground'
                      )}
                    >
                      <Icon
                        className={cn(
                          'size-4 shrink-0',
                          active ? 'text-foreground' : 'text-muted-foreground'
                        )}
                      />
                      <span className="truncate">{sec.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}

            {allMatchingIds.length === 0 ? (
              <div className="px-2.5 py-4 text-[12px] text-muted-foreground">
                No matching sections.
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="mt-1.5 block cursor-pointer text-foreground underline underline-offset-4"
                >
                  Clear search
                </button>
              </div>
            ) : null}
          </nav>
        </aside>

        {/* Main Content Canvas */}
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek">
          <div className="mx-auto w-full max-w-[780px] px-5 pt-6 pb-16 sm:px-10 sm:pt-7">
            {currentSection === 'setup-guide' ? (
              <>
                <SettingsPageHeader
                  title="Onboarding checklist"
                  description="Set up parallel worktrees, alerts, and agent skills for your repositories."
                  action={headerSaveControl}
                />
                <OnboardingChecklistPane
                  draft={draft}
                  setDraft={(updater) => updateConfigDraft(updater, { immediate: true })}
                  onNavigateSection={(id) => setSection(id)}
                  onProgressUpdated={setOnboarding}
                />
              </>
            ) : null}

            {currentSection === 'appearance' ? (
              <div className="space-y-8">
                <SettingsPageHeader
                  title="Appearance"
                  description="Customize Keel's visual theme, default shell, and terminal behavior."
                  action={headerSaveControl}
                />

                <SettingsSection title="General">
                  <SettingsRow
                    title="Color theme"
                    description="Choose between dark and light workbench surfaces"
                    align="start"
                  >
                    <div className="flex items-center gap-2.5">
                      <SettingsVisualCard
                        label="Dark"
                        selected={draft.theme === 'dark'}
                        onClick={() =>
                          updateConfigDraft(
                            (prev) => ({ ...prev, theme: 'dark' }),
                            { immediate: true }
                          )
                        }
                        preview={<ThemePreviewCard mode="dark" />}
                      />
                      <SettingsVisualCard
                        label="Light"
                        selected={draft.theme === 'light'}
                        onClick={() =>
                          updateConfigDraft(
                            (prev) => ({ ...prev, theme: 'light' }),
                            { immediate: true }
                          )
                        }
                        preview={<ThemePreviewCard mode="light" />}
                      />
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    title="Default shell"
                    description="Shell executable used for new terminal tabs and panes"
                  >
                    <SettingsSelect
                      value={draft.default_shell ?? ''}
                      options={shellOptions}
                      ariaLabel="Default shell"
                      onValueChange={(next) =>
                        updateConfigDraft(
                          (prev) => ({ ...prev, default_shell: next || null }),
                          { immediate: true }
                        )
                      }
                    />
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection title="Terminal">
                  <SettingsRow
                    htmlFor="keel-font-family"
                    title="Font family"
                    description="Monospace font stack rendered inside terminal panes"
                  >
                    <SettingsInput
                      id="keel-font-family"
                      type="text"
                      value={draft.font_family}
                      onChange={(e) =>
                        updateConfigDraft((prev) => ({ ...prev, font_family: e.target.value }))
                      }
                      onBlur={flushPendingSave}
                      className="w-full font-mono sm:w-[270px]"
                    />
                  </SettingsRow>

                  <SettingsRow
                    htmlFor="keel-font-size"
                    title="Font size"
                    description="Terminal text size in pixels (9 to 28)"
                  >
                    <div className="flex items-center gap-1.5">
                      <SettingsInput
                        id="keel-font-size"
                        type="number"
                        min={9}
                        max={28}
                        value={draft.font_size}
                        onChange={(e) =>
                          updateConfigDraft((prev) => ({
                            ...prev,
                            font_size: Math.max(9, Math.min(28, Number(e.target.value) || 14))
                          }))
                        }
                        onBlur={flushPendingSave}
                        className="w-20 text-right font-mono tabular-nums"
                      />
                      <span className="w-7 text-[12px] text-muted-foreground">px</span>
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    htmlFor="keel-scrollback-mb"
                    title="Scrollback buffer"
                    description="Maximum output ring history kept per terminal pane (1 to 64 MiB)"
                  >
                    <div className="flex items-center gap-1.5">
                      <SettingsInput
                        id="keel-scrollback-mb"
                        type="number"
                        min={1}
                        max={64}
                        value={scrollbackMb}
                        onChange={(e) =>
                          updateScrollbackDraft(
                            Math.max(1, Math.min(64, Number(e.target.value) || 4))
                          )
                        }
                        onBlur={flushPendingSave}
                        className="w-20 text-right font-mono tabular-nums"
                      />
                      <span className="w-7 text-[12px] text-muted-foreground">MiB</span>
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    title="Right-click action"
                    description="Behavior when right-clicking inside a terminal pane"
                  >
                    <SettingsSelect
                      value={draft.terminal_right_click_action}
                      ariaLabel="Terminal right-click action"
                      options={[
                        { value: 'menu', label: 'Context menu' },
                        { value: 'paste', label: 'Paste directly' }
                      ]}
                      onValueChange={(next) =>
                        updateConfigDraft(
                          (prev) => ({ ...prev, terminal_right_click_action: next }),
                          { immediate: true }
                        )
                      }
                    />
                  </SettingsRow>

                  <SettingsRow
                    htmlFor="keel-copy-on-select"
                    title="Copy on select"
                    description="Automatically copy selected terminal text to the clipboard"
                  >
                    <SettingsSwitch
                      id="keel-copy-on-select"
                      checked={draft.terminal_copy_on_select}
                      onCheckedChange={(checked) =>
                        updateConfigDraft(
                          (prev) => ({ ...prev, terminal_copy_on_select: checked }),
                          { immediate: true }
                        )
                      }
                    />
                  </SettingsRow>

                  <SettingsRow
                    htmlFor="keel-confirm-paste"
                    title="Confirm multi-line paste"
                    description="Ask for confirmation before pasting multiple lines into a terminal"
                  >
                    <SettingsSwitch
                      id="keel-confirm-paste"
                      checked={draft.terminal_confirm_multiline_paste}
                      onCheckedChange={(checked) =>
                        updateConfigDraft(
                          (prev) => ({
                            ...prev,
                            terminal_confirm_multiline_paste: checked
                          }),
                          { immediate: true }
                        )
                      }
                    />
                  </SettingsRow>
                </SettingsSection>
              </div>
            ) : null}

            {currentSection === 'notifications' ? (
              <div className="space-y-8">
                <SettingsPageHeader
                  title="Notifications"
                  description="Control desktop and in-app notifications when agents need input or finish."
                  action={headerSaveControl}
                />

                <SettingsSection title="Alerts">
                  <SettingsRow
                    htmlFor="keel-mute-notifications"
                    title="Mute agent notifications"
                    description="Keel fires one alert per transition into Needs Input or Done"
                  >
                    <SettingsSwitch
                      id="keel-mute-notifications"
                      checked={draft.notifications_muted}
                      onCheckedChange={(checked) =>
                        updateConfigDraft(
                          (prev) => ({ ...prev, notifications_muted: checked }),
                          { immediate: true }
                        )
                      }
                    />
                  </SettingsRow>
                </SettingsSection>
              </div>
            ) : null}

            {currentSection === 'shortcuts' ? (
              <div className="space-y-8">
                <SettingsPageHeader
                  title="Shortcuts"
                  description="Use Mod for Ctrl on Windows/Linux or Cmd on macOS."
                  action={headerSaveControl}
                />

                <SettingsSection title="Workspace & terminal">
                  {KEYBINDING_FIELDS.map((field) => (
                    <SettingsRow
                      key={field.key}
                      htmlFor={`keel-kb-${field.key}`}
                      title={field.label}
                      description={field.hint}
                    >
                      <div className="flex items-center gap-2.5">
                        {draft.keybindings[field.key] ? (
                          <ShortcutKeyCombo spec={draft.keybindings[field.key]} />
                        ) : null}
                        <SettingsInput
                          id={`keel-kb-${field.key}`}
                          type="text"
                          value={draft.keybindings[field.key] ?? ''}
                          onChange={(e) =>
                            updateConfigDraft((prev) => ({
                              ...prev,
                              keybindings: {
                                ...prev.keybindings,
                                [field.key]: e.target.value
                              }
                            }))
                          }
                          onBlur={flushPendingSave}
                          className="w-36 font-mono text-xs"
                        />
                      </div>
                    </SettingsRow>
                  ))}
                </SettingsSection>
              </div>
            ) : null}

            {currentSection === 'agents' ? (
              <>
                <SettingsPageHeader
                  title="Agents"
                  description="Configure launch surfaces, installed agent CLIs, permissions, and host lifecycle."
                  action={headerSaveControl}
                />
                <AgentsSettingsPane
                  draft={draft}
                  onUpdate={updateConfigDraft}
                  onFlush={flushPendingSave}
                  presets={presets}
                />
              </>
            ) : null}

            {currentSection === 'accounts' ? (
              <>
                <SettingsPageHeader
                  title="AI Provider Accounts"
                  description="Manage multi-account slots, CLI logins, and DPAPI-protected API keys."
                  action={headerSaveControl}
                />
                <AccountsSettingsPane
                  draft={draft}
                  onUpdate={updateConfigDraft}
                />
              </>
            ) : null}

            {currentSection === 'orchestration' ? (
              <>
                <SettingsPageHeader
                  title="Orchestration"
                  description="Coordinate multiple coding agents across isolated git worktrees and Keel CLI terminals."
                  action={headerSaveControl}
                />
                <OrchestrationSettingsPane
                  draft={draft}
                  onUpdate={updateConfigDraft}
                  onFlush={flushPendingSave}
                />
              </>
            ) : null}

            {currentSection === 'computer-use' ? (
              <>
                <SettingsPageHeader
                  title="Computer Use"
                  description="Inspect desktop application UI trees and verify host automation permissions."
                  action={headerSaveControl}
                />
                <ComputerUseSettingsPane />
              </>
            ) : null}

            {currentSection === 'voice' ? (
              <>
                <SettingsPageHeader
                  title="Voice"
                  description="Configure local and cloud speech-to-text dictation into terminal panes and prompts."
                  action={headerSaveControl}
                />
                <VoiceSettingsPane
                  draft={draft}
                  onUpdate={updateConfigDraft}
                  onFlush={flushPendingSave}
                  onOpenShortcuts={() => setSection('shortcuts')}
                />
              </>
            ) : null}

            {currentSection === 'about' ? (
              <div className="space-y-8">
                <SettingsPageHeader
                  title="About Keel"
                  description="Rust-native multi-worktree agent and terminal workbench."
                />

                <SettingsSection title="Application">
                  <SettingsRow
                    title={
                      <span className="inline-flex items-center gap-2.5">
                        <KeelMark className="size-7" />
                        <span>Keel v0.1.4</span>
                      </span>
                    }
                    description="Tauri v2 desktop workbench powered by the Rust PTY & git engine"
                  >
                    <span className="rounded-full border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      MIT
                    </span>
                  </SettingsRow>

                  {configPath ? (
                    <SettingsRow
                      title="Configuration file"
                      description="Live hot-reloaded TOML configuration on disk"
                    >
                      <code className="max-w-[320px] truncate rounded-md border border-[var(--settings-border)] bg-[var(--settings-card-subtle)] px-2.5 py-1 font-mono text-[11.5px] text-muted-foreground">
                        {configPath}
                      </code>
                    </SettingsRow>
                  ) : null}
                </SettingsSection>

                <SettingsSection title="Notices">
                  <div className="space-y-2 px-5 py-4 text-[12.5px] leading-relaxed text-muted-foreground">
                    <p className="font-medium text-foreground">
                      Third-Party &amp; Upstream MIT Notices
                    </p>
                    <p>
                      Keel&apos;s interface architecture and design tokens build on MIT-licensed
                      components. Full copyright and permission notices are preserved in{' '}
                      <code className="font-mono text-foreground/90">THIRD_PARTY_NOTICES.md</code>{' '}
                      and companion root license files.
                    </p>
                    <p>
                      Bundled <code className="font-mono text-foreground/90">Geist-Variable.woff2</code>{' '}
                      font is licensed under the SIL Open Font License 1.1.
                    </p>
                  </div>
                </SettingsSection>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
