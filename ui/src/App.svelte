<script lang="ts">
  import { onMount, type Component } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen, type UnlistenFn } from '@tauri-apps/api/event';
  import SplitTree from './lib/SplitTree.svelte';
  import GitPanel from './lib/GitPanel.svelte';
  import FileExplorer from './lib/FileExplorer.svelte';
  import CommandPalette, { type PaletteItem } from './lib/CommandPalette.svelte';
  import { matchesShortcut } from './lib/fuzzy';
  import {
    buildBalancedSplitTree,
    closePane,
    collectPaneRects,
    collectSessionIds,
    createSinglePaneTab,
    findSpatialNeighbor,
    nextLayoutId,
    pruneDeadSessions,
    reconcileLayoutWithSessions,
    splitPane,
    updateSplitRatio,
    type NavDirection,
    type SplitDirection,
    type SplitNode,
    type WorkspaceTab,
    type WorktreeLayout
  } from './lib/layout';
  import type {
    AgentPreset,
    AgentStatus,
    AppConfig,
    BootstrapPayload,
    EngineEvent,
    FanOutResult,
    FileDiff,
    FileDocument,
    FileTreeEntry,
    GitFileChange,
    GitWorktreeDetails,
    HudSnapshot,
    ProjectInfo,
    ShellOption,
    TerminalSessionInfo,
    WorktreeInfo
  } from './lib/types';

  const DEFAULT_APP_CONFIG: AppConfig = {
    theme: 'dark',
    font_family: 'JetBrains Mono, Cascadia Code, Consolas, monospace',
    font_size: 13,
    scrollback_cap_bytes: 4 * 1024 * 1024,
    notifications_muted: false,
    default_shell: null,
    keybindings: {
      command_palette: 'Mod+K',
      new_tab: 'Mod+Shift+T',
      close_pane: 'Mod+Shift+W',
      split_right: 'Mod+Shift+D',
      split_down: 'Mod+Shift+E',
      zoom_pane: 'Mod+Shift+Z',
      open_settings: 'Mod+,',
      toggle_git: 'Mod+Shift+G',
      toggle_files: 'Mod+Shift+B'
    },
    agent_presets: []
  };

  let appName = $state('Keel');
  let protocolVersion = $state(1);
  let theme = $state<'dark' | 'light'>('dark');
  let notificationsMuted = $state(false);
  let inspectorTab = $state<'git' | 'files' | null>(null);
  let centerMode = $state<'terminals' | 'editor' | 'diff'>('terminals');
  let gitDetails = $state<GitWorktreeDetails | null>(null);
  let gitBusy = $state(false);
  let activeDiff = $state<FileDiff | null>(null);
  let activeDiffUntracked = $state(false);
  let activeFileDoc = $state<FileDocument | null>(null);
  let fileSaving = $state(false);
  let fileTreeRefreshSignal = $state(0);

  // Lazy-loaded heavy workspace modules (zero cost on initial terminal startup).
  let LazyCodeEditor = $state<Component<{
    document: FileDocument;
    theme: 'dark' | 'light';
    saving: boolean;
    onSave: (relPath: string, content: string) => Promise<void>;
    onClose: () => void;
  }> | null>(null);
  let LazyDiffViewer = $state<Component<{
    diff: FileDiff;
    isUntracked: boolean;
    busy: boolean;
    onStageHunk: (patch: string) => Promise<void>;
    onUnstageHunk: (patch: string) => Promise<void>;
    onDiscardHunk: (patch: string) => Promise<void>;
    onStageFile: () => Promise<void>;
    onUnstageFile: () => Promise<void>;
    onClose: () => void;
  }> | null>(null);
  let LazySettingsModal = $state<Component<{
    config: AppConfig;
    configPath: string | null;
    shells: ShellOption[];
    saving: boolean;
    onSave: (next: AppConfig) => Promise<void>;
    onClose: () => void;
  }> | null>(null);
  let appConfig = $state<AppConfig>(structuredClone(DEFAULT_APP_CONFIG));
  let configPath = $state<string | null>(null);
  let showPalette = $state(false);
  let paletteFiles = $state<FileTreeEntry[]>([]);
  let paletteLoadingFiles = $state(false);
  let showSettings = $state(false);
  let settingsSaving = $state(false);
  let showHudDetails = $state(false);
  let shells = $state<ShellOption[]>([]);
  let presets = $state<AgentPreset[]>([]);
  let selectedShellId = $state<string>('');
  let projects = $state<ProjectInfo[]>([]);
  let worktrees = $state<WorktreeInfo[]>([]);
  let activeProjectId = $state<string | null>(null);
  let activeWorktreeId = $state<string | null>(null);
  let sessions = $state<TerminalSessionInfo[]>([]);
  let layoutsByWorktree = $state<Record<string, WorktreeLayout>>({});
  let savedLayoutJsonByWorktree: Record<string, string> = {};

  interface FanOutWorkspaceView {
    id: string;
    prompt: string;
    root: SplitNode;
    focusedPaneId: string;
    zoomedPaneId: string | null;
  }

  interface InAppToast {
    id: string;
    sessionId: string;
    worktreeId: string;
    status: AgentStatus;
    title: string;
    body: string;
  }

  let fanOutView = $state<FanOutWorkspaceView | null>(null);
  let showFanOutActive = $state(false);
  let toasts = $state<InAppToast[]>([]);

  // Agent launch & fan-out modal states
  let showAgentPromptModal = $state(false);
  let agentPromptPresetId = $state('claude');
  let agentPromptText = $state('');
  let launchingAgent = $state(false);

  let showFanOutModal = $state(false);
  let fanOutPrompt = $state('');
  let fanOutSelectedIds = $state<string[]>(['claude', 'codex', 'gemini']);
  let fanOutBaseBranch = $state('');
  let fanOutBranches = $state<string[]>([]);
  let launchingFanOut = $state(false);

  let hud = $state<HudSnapshot>({
    process_rss_bytes: 0,
    total_tree_rss_bytes: 0,
    process_cpu_percent: 0,
    session_count: 0,
    total_buffer_bytes: 0,
    per_session_buffers: []
  });
  let engineOnline = $state(false);
  let lastError = $state<string | null>(null);

  // Modals and inline editing states
  let showPathDialog = $state(false);
  let manualRepoPath = $state('');
  let showCreateWt = $state(false);
  let newWtBranch = $state('');
  let newWtBase = $state('');
  let newWtLabel = $state('');
  let projectBranches = $state<string[]>([]);
  let creatingWt = $state(false);
  let renamingWtId = $state<string | null>(null);
  let renameDraft = $state('');
  let pendingForceDeleteWt = $state<{ worktree: WorktreeInfo; changedCount: number } | null>(null);

  let layoutSaveTimers = new Map<string, number>();

  const visibleWorktrees = $derived(
    activeProjectId ? worktrees.filter((w) => w.project_id === activeProjectId) : []
  );
  const currentWorktreeKey = $derived(activeWorktreeId ?? 'default');
  const activeWorktree = $derived(
    worktrees.find((w) => w.id === activeWorktreeId) ?? null
  );
  const sessionsById = $derived(new Map(sessions.map((s) => [s.id, s])));
  const worktreesById = $derived(new Map(worktrees.map((w) => [w.id, w])));
  const activeLayout = $derived<WorktreeLayout>(
    layoutsByWorktree[currentWorktreeKey] ?? { tabs: [], activeTabId: null, zoomedPaneId: null }
  );
  const activeTab = $derived<WorkspaceTab | null>(
    activeLayout.tabs.find((t) => t.id === activeLayout.activeTabId) ??
      activeLayout.tabs[0] ??
      null
  );
  const paletteItems = $derived<PaletteItem[]>(
    (() => {
      if (!showPalette) return [];
      const items: PaletteItem[] = [
        {
          id: 'cmd-new-tab',
          category: 'Command',
          label: 'New Terminal Tab',
          detail: 'Open a new terminal session in the active worktree',
          shortcut: appConfig.keybindings.new_tab,
          run: () => spawnNewTab()
        },
        {
          id: 'cmd-split-right',
          category: 'Command',
          label: 'Split Pane Right',
          detail: 'Split the focused terminal pane horizontally',
          shortcut: appConfig.keybindings.split_right,
          run: () => splitFocusedOrTargetPane('horizontal')
        },
        {
          id: 'cmd-split-down',
          category: 'Command',
          label: 'Split Pane Down',
          detail: 'Split the focused terminal pane vertically',
          shortcut: appConfig.keybindings.split_down,
          run: () => splitFocusedOrTargetPane('vertical')
        },
        {
          id: 'cmd-zoom-pane',
          category: 'Command',
          label: 'Toggle Zoom Focused Pane',
          detail: 'Expand or restore the focused terminal split',
          shortcut: appConfig.keybindings.zoom_pane,
          run: () => toggleZoom()
        },
        {
          id: 'cmd-close-pane',
          category: 'Command',
          label: 'Close Focused Pane',
          detail: 'Close the currently focused terminal pane',
          shortcut: appConfig.keybindings.close_pane,
          run: () => {
            if (activeTab) return closeTargetPane(activeTab.focusedPaneId);
          }
        },
        {
          id: 'cmd-toggle-git',
          category: 'Command',
          label: 'Toggle Git Panel',
          detail: 'Inspect changed files, diffs, and commits',
          shortcut: appConfig.keybindings.toggle_git,
          run: () => toggleInspector('git')
        },
        {
          id: 'cmd-toggle-files',
          category: 'Command',
          label: 'Toggle Files Explorer',
          detail: 'Browse files in the active worktree',
          shortcut: appConfig.keybindings.toggle_files,
          run: () => toggleInspector('files')
        },
        {
          id: 'cmd-fan-out',
          category: 'Command',
          label: 'Fan-Out Prompt to Multiple Agents',
          detail: 'Create isolated worktrees and launch agents side by side',
          run: () => openFanOutModal()
        },
        {
          id: 'cmd-settings',
          category: 'Command',
          label: 'Open Settings',
          detail: configPath ?? 'Configure theme, font, scrollback, and keybindings',
          shortcut: appConfig.keybindings.open_settings,
          run: () => openSettingsModal()
        },
        {
          id: 'cmd-toggle-theme',
          category: 'Command',
          label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
          detail: 'Toggle workspace color palette',
          run: () => toggleTheme()
        },
        {
          id: 'cmd-toggle-mute',
          category: 'Command',
          label: notificationsMuted ? 'Unmute Agent Notifications' : 'Mute Agent Notifications',
          detail: 'Toggle desktop and in-app agent alerts',
          run: () => toggleNotificationsMuted()
        }
      ];

      const projNameById = new Map(projects.map((p) => [p.id, p.name]));
      const orderedWorktrees = [...worktrees].sort((a, b) => {
        const aScore = a.project_id === activeProjectId ? 0 : 1;
        const bScore = b.project_id === activeProjectId ? 0 : 1;
        return aScore - bScore;
      });
      for (const wt of orderedWorktrees) {
        items.push({
          id: `wt-${wt.id}`,
          category: 'Worktree',
          label: wt.label,
          detail: `${projNameById.get(wt.project_id) ?? 'repo'} · ${wt.branch}`,
          run: () => selectWorktree(wt.id)
        });
      }

      for (const s of sessions) {
        const wtLabel = worktreesById.get(s.worktree_id)?.label ?? 'default';
        items.push({
          id: `term-${s.id}`,
          category: 'Terminal',
          label: s.title || s.id,
          detail: `${wtLabel} · ${statusLabel(s.agent_status)}`,
          run: () => jumpToSession(s.worktree_id, s.id)
        });
      }

      for (const preset of presets) {
        items.push({
          id: `agent-${preset.id}`,
          category: 'Agent',
          label: `Launch ${preset.name}`,
          detail: preset.command,
          run: () =>
            preset.prompt_mode === 'none'
              ? launchAgentInActiveWorktree(preset.id)
              : openAgentPromptDialog(preset.id)
        });
      }

      for (const file of paletteFiles) {
        items.push({
          id: `file-${file.path}`,
          category: 'File',
          label: file.name,
          detail: file.path,
          run: () => openWorktreeFile(file.path)
        });
      }

      return items;
    })()
  );
  const activeFanOutNode = $derived<SplitNode | null>(
    (() => {
      const view = fanOutView;
      if (!showFanOutActive || !view) return null;
      if (view.zoomedPaneId) {
        const zoomed = collectPaneRects(view.root).find(
          (l) => l.paneId === view.zoomedPaneId
        );
        if (zoomed) {
          return { kind: 'leaf', paneId: zoomed.paneId, sessionId: zoomed.sessionId };
        }
      }
      return view.root;
    })()
  );
  const effectiveRenderNode = $derived<SplitNode | null>(
    (() => {
      if (!activeTab) return null;
      if (activeLayout.zoomedPaneId) {
        const zoomed = collectPaneRects(activeTab.root).find(
          (l) => l.paneId === activeLayout.zoomedPaneId
        );
        if (zoomed) {
          return { kind: 'leaf', paneId: zoomed.paneId, sessionId: zoomed.sessionId };
        }
      }
      return activeTab.root;
    })()
  );

  function formatMb(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  function dominantAgentStatus(wtSessions: TerminalSessionInfo[]): AgentStatus | null {
    if (wtSessions.length === 0) return null;
    const priority: AgentStatus[] = ['needs-input', 'working', 'done', 'idle', 'exited'];
    for (const status of priority) {
      if (wtSessions.some((s) => s.agent_status === status)) {
        return status;
      }
    }
    return null;
  }

  function statusLabel(status: AgentStatus): string {
    switch (status) {
      case 'working':
        return 'Working';
      case 'needs-input':
        return 'Needs input';
      case 'done':
        return 'Done';
      case 'exited':
        return 'Exited';
      default:
        return 'Idle';
    }
  }

  async function toggleNotificationsMuted(): Promise<void> {
    if (!engineOnline) {
      notificationsMuted = !notificationsMuted;
      appConfig = { ...appConfig, notifications_muted: notificationsMuted };
      return;
    }
    try {
      notificationsMuted = await invoke<boolean>('set_notifications_muted', {
        muted: !notificationsMuted
      });
      appConfig = { ...appConfig, notifications_muted: notificationsMuted };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  function pushToast(toast: Omit<InAppToast, 'id'>): void {
    const id = nextLayoutId('toast');
    toasts = [...toasts.slice(-3), { ...toast, id }];
    window.setTimeout(() => {
      toasts = toasts.filter((t) => t.id !== id);
    }, 8000);
  }

  async function jumpToSession(worktreeId: string, sessionId: string): Promise<void> {
    showFanOutActive = false;
    centerMode = 'terminals';
    if (worktreeId !== 'default') {
      const wt = worktreesById.get(worktreeId);
      if (wt) {
        activeProjectId = wt.project_id;
      }
      activeWorktreeId = worktreeId;
    }
    const wtKey = worktreeId || 'default';
    const layout = syncLayoutForWorktree(wtKey, sessions);
    const matchingTab = layout.tabs.find((t) => collectSessionIds(t.root).includes(sessionId));
    if (matchingTab) {
      const leaf = collectPaneRects(matchingTab.root).find((l) => l.sessionId === sessionId);
      setWorktreeLayout(
        wtKey,
        {
          ...layout,
          activeTabId: matchingTab.id,
          tabs: layout.tabs.map((t) =>
            t.id === matchingTab.id
              ? { ...t, focusedPaneId: leaf?.paneId ?? t.focusedPaneId }
              : t
          ),
          zoomedPaneId: null
        },
        false
      );
    }
  }

  function toggleTheme(): void {
    const nextTheme: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark';
    theme = nextTheme;
    document.documentElement.dataset.theme = nextTheme;
    const nextConfig: AppConfig = { ...appConfig, theme: nextTheme };
    appConfig = nextConfig;
    if (engineOnline) {
      void invoke<AppConfig>('update_config', { config: nextConfig })
        .then((saved) => applyConfigSnapshot(saved))
        .catch(() => {
          // Keep theme updated in UI if config persistence hits transient error.
        });
    }
  }

  function schedulePersistLayout(wtKey: string, layout: WorktreeLayout, immediate = false): void {
    const json = JSON.stringify(layout);
    savedLayoutJsonByWorktree[wtKey] = json;
    if (!engineOnline) return;
    const prevTimer = layoutSaveTimers.get(wtKey);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      layoutSaveTimers.delete(wtKey);
    }
    const write = () => {
      void invoke('save_worktree_layout', { worktreeId: wtKey, layoutJson: json }).catch(() => {});
    };
    if (immediate) {
      write();
    } else {
      const handle = window.setTimeout(() => {
        layoutSaveTimers.delete(wtKey);
        write();
      }, 150);
      layoutSaveTimers.set(wtKey, handle);
    }
  }

  function setWorktreeLayout(wtKey: string, next: WorktreeLayout, immediatePersist = true): void {
    layoutsByWorktree = { ...layoutsByWorktree, [wtKey]: next };
    schedulePersistLayout(wtKey, next, immediatePersist);
  }

  function syncLayoutForWorktree(wtKey: string, allSessions: TerminalSessionInfo[]): WorktreeLayout {
    const wtSessions = allSessions.filter((s) => s.worktree_id === wtKey);
    const existing = layoutsByWorktree[wtKey];
    const raw = existing ? JSON.stringify(existing) : savedLayoutJsonByWorktree[wtKey];
    const reconciled = reconcileLayoutWithSessions(raw, wtSessions);
    layoutsByWorktree = { ...layoutsByWorktree, [wtKey]: reconciled };
    return reconciled;
  }

  async function refreshHud(): Promise<void> {
    try {
      hud = await invoke<HudSnapshot>('get_hud_snapshot');
      engineOnline = true;
    } catch {
      // Ignore outside Tauri runtime.
    }
  }

  function applyConfigSnapshot(next: AppConfig): void {
    appConfig = next;
    theme = next.theme;
    notificationsMuted = next.notifications_muted;
    document.documentElement.dataset.theme = next.theme;
    if (next.default_shell && shells.some((s) => s.id === next.default_shell)) {
      selectedShellId = next.default_shell;
    }
  }

  async function openCommandPalette(): Promise<void> {
    showHudDetails = false;
    showPalette = true;
    if (!engineOnline || !activeWorktreeId) {
      paletteFiles = [];
      paletteLoadingFiles = false;
      return;
    }
    const targetWt = activeWorktreeId;
    paletteLoadingFiles = true;
    try {
      const files = await invoke<FileTreeEntry[]>('list_worktree_files', {
        worktreeId: targetWt,
        limit: 2500
      });
      if (showPalette && activeWorktreeId === targetWt) {
        paletteFiles = files;
      }
    } catch {
      paletteFiles = [];
    } finally {
      paletteLoadingFiles = false;
    }
  }

  async function openSettingsModal(): Promise<void> {
    showPalette = false;
    showHudDetails = false;
    if (!LazySettingsModal) {
      const mod = await import('./lib/SettingsModal.svelte');
      LazySettingsModal = mod.default;
    }
    if (engineOnline) {
      try {
        const latest = await invoke<AppConfig>('get_config');
        applyConfigSnapshot(latest);
      } catch {
        // Keep current snapshot if fetch fails.
      }
    }
    showSettings = true;
  }

  async function saveSettings(next: AppConfig): Promise<void> {
    settingsSaving = true;
    lastError = null;
    try {
      if (engineOnline) {
        const saved = await invoke<AppConfig>('update_config', { config: next });
        applyConfigSnapshot(saved);
        presets = await invoke<AgentPreset[]>('list_agent_presets');
      } else {
        applyConfigSnapshot(next);
      }
      showSettings = false;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      settingsSaving = false;
    }
  }

  async function refreshActiveWorktreeStatus(): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    try {
      const updated = await invoke<WorktreeInfo>('refresh_worktree', {
        worktreeId: activeWorktreeId
      });
      worktrees = worktrees.map((w) => (w.id === updated.id ? updated : w));
    } catch {
      // Ignore transient errors if worktree removed mid-poll.
    }
  }

  async function createSessionForWorktree(
    shellIdOverride?: string,
    worktreeOverride?: string | null
  ): Promise<TerminalSessionInfo | null> {
    if (!engineOnline) return null;
    lastError = null;
    const targetWt = worktreeOverride !== undefined ? worktreeOverride : activeWorktreeId;
    try {
      const created = await invoke<TerminalSessionInfo>('create_terminal', {
        args: {
          worktree_id: targetWt,
          cwd: null,
          shell_id: shellIdOverride ?? (selectedShellId || null),
          cols: 100,
          rows: 30,
          title: null
        }
      });
      if (!sessions.some((s) => s.id === created.id)) {
        sessions = [...sessions, created];
      }
      void refreshHud();
      return created;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  async function launchAgentInActiveWorktree(
    presetId: string,
    prompt: string | null = null
  ): Promise<void> {
    if (!engineOnline || !activeWorktreeId || launchingAgent) return;
    launchingAgent = true;
    lastError = null;
    showFanOutActive = false;
    centerMode = 'terminals';
    const wtId = activeWorktreeId;
    try {
      const created = await invoke<TerminalSessionInfo>('launch_agent', {
        worktreeId: wtId,
        presetId,
        prompt: prompt && prompt.trim().length > 0 ? prompt.trim() : null,
        cols: 100,
        rows: 30
      });
      if (!sessions.some((s) => s.id === created.id)) {
        sessions = [...sessions, created];
      }
      const baseLayout =
        layoutsByWorktree[wtId] ?? reconcileLayoutWithSessions(savedLayoutJsonByWorktree[wtId], []);
      const newTab = createSinglePaneTab(created.id, created.title);
      setWorktreeLayout(wtId, {
        tabs: [...baseLayout.tabs, newTab],
        activeTabId: newTab.id,
        zoomedPaneId: null
      });
      showAgentPromptModal = false;
      agentPromptText = '';
      void refreshHud();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      launchingAgent = false;
    }
  }

  function openAgentPromptDialog(presetId: string): void {
    agentPromptPresetId = presetId;
    agentPromptText = '';
    showAgentPromptModal = true;
  }

  async function openFanOutModal(): Promise<void> {
    if (!activeProjectId) return;
    lastError = null;
    fanOutPrompt = '';
    try {
      fanOutBranches = await invoke<string[]>('list_project_branches', {
        projectId: activeProjectId
      });
      fanOutBaseBranch = fanOutBranches[0] ?? '';
    } catch {
      fanOutBranches = [];
      fanOutBaseBranch = '';
    }
    const availableIds = new Set(presets.map((p) => p.id));
    const kept = fanOutSelectedIds.filter((id) => availableIds.has(id));
    if (kept.length === 0) {
      const defaults = presets.filter((p) => p.id !== 'shell').slice(0, 3).map((p) => p.id);
      fanOutSelectedIds = defaults.length > 0 ? defaults : presets.slice(0, 2).map((p) => p.id);
    } else {
      fanOutSelectedIds = kept;
    }
    showFanOutModal = true;
  }

  function toggleFanOutPreset(presetId: string): void {
    if (fanOutSelectedIds.includes(presetId)) {
      fanOutSelectedIds = fanOutSelectedIds.filter((id) => id !== presetId);
    } else {
      fanOutSelectedIds = [...fanOutSelectedIds, presetId];
    }
  }

  async function submitFanOut(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    if (!activeProjectId || !fanOutPrompt.trim() || fanOutSelectedIds.length === 0 || launchingFanOut) {
      return;
    }
    launchingFanOut = true;
    lastError = null;
    try {
      const result = await invoke<FanOutResult>('fan_out_agents', {
        projectId: activeProjectId,
        presetIds: fanOutSelectedIds,
        prompt: fanOutPrompt.trim(),
        baseRef: fanOutBaseBranch.trim() || null,
        cols: 90,
        rows: 28
      });
      const addedWts = result.items.map((i) => i.worktree);
      const addedWtIds = new Set(addedWts.map((w) => w.id));
      worktrees = [...worktrees.filter((w) => !addedWtIds.has(w.id)), ...addedWts];

      const newSessions = result.items.map((i) => i.session);
      const newSessionIds = new Set(newSessions.map((s) => s.id));
      sessions = [...sessions.filter((s) => !newSessionIds.has(s.id)), ...newSessions];

      for (const item of result.items) {
        const tab = createSinglePaneTab(item.session.id, item.session.title);
        setWorktreeLayout(item.worktree.id, {
          tabs: [tab],
          activeTabId: tab.id,
          zoomedPaneId: null
        });
      }

      const root = buildBalancedSplitTree(newSessions.map((s) => s.id));
      if (root) {
        const firstPane = collectPaneRects(root)[0]?.paneId ?? '';
        fanOutView = {
          id: nextLayoutId('fanout'),
          prompt: result.prompt,
          root,
          focusedPaneId: firstPane,
          zoomedPaneId: null
        };
        showFanOutActive = true;
        centerMode = 'terminals';
      }
      showFanOutModal = false;
      void refreshHud();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      launchingFanOut = false;
    }
  }

  async function spawnNewTab(
    shellIdOverride?: string,
    worktreeOverride?: string | null
  ): Promise<void> {
    showFanOutActive = false;
    centerMode = 'terminals';
    const targetWt = worktreeOverride !== undefined ? worktreeOverride : activeWorktreeId;
    const wtKey = targetWt ?? 'default';
    const created = await createSessionForWorktree(shellIdOverride, targetWt);
    if (!created) return;
    const baseLayout =
      layoutsByWorktree[wtKey] ?? reconcileLayoutWithSessions(savedLayoutJsonByWorktree[wtKey], []);
    const newTab = createSinglePaneTab(created.id, created.title);
    setWorktreeLayout(wtKey, {
      tabs: [...baseLayout.tabs, newTab],
      activeTabId: newTab.id,
      zoomedPaneId: null
    });
  }

  async function splitFocusedOrTargetPane(
    direction: SplitDirection,
    targetPaneId?: string
  ): Promise<void> {
    const tab = activeTab;
    if (!tab) {
      await spawnNewTab();
      return;
    }
    const paneToSplit = targetPaneId ?? tab.focusedPaneId;
    const created = await createSessionForWorktree(undefined, activeWorktreeId);
    if (!created) return;

    const newPaneId = nextLayoutId('pane');
    const updatedRoot = splitPane(tab.root, paneToSplit, direction, created.id, newPaneId);
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, root: updatedRoot, focusedPaneId: newPaneId } : t
    );
    setWorktreeLayout(currentWorktreeKey, {
      tabs: updatedTabs,
      activeTabId: tab.id,
      zoomedPaneId: null
    });
  }

  async function closeTargetPane(paneId: string): Promise<void> {
    if (showFanOutActive && fanOutView) {
      const leaf = collectPaneRects(fanOutView.root).find((l) => l.paneId === paneId);
      if (leaf) {
        try {
          await invoke('close_terminal', { sessionId: leaf.sessionId });
        } catch {
          // Ignore exited backend sessions.
        }
        sessions = sessions.filter((s) => s.id !== leaf.sessionId);
      }
      const nextRoot = closePane(fanOutView.root, paneId);
      if (!nextRoot) {
        fanOutView = null;
        showFanOutActive = false;
      } else {
        const remaining = collectPaneRects(nextRoot);
        fanOutView = {
          ...fanOutView,
          root: nextRoot,
          focusedPaneId: remaining.some((l) => l.paneId === fanOutView?.focusedPaneId)
            ? fanOutView.focusedPaneId
            : (remaining[0]?.paneId ?? paneId),
          zoomedPaneId: fanOutView.zoomedPaneId === paneId ? null : fanOutView.zoomedPaneId
        };
      }
      void refreshHud();
      return;
    }

    const tab = activeTab;
    if (!tab) return;
    const leaf = collectPaneRects(tab.root).find((l) => l.paneId === paneId);
    const nextRoot = closePane(tab.root, paneId);

    if (leaf) {
      try {
        await invoke('close_terminal', { sessionId: leaf.sessionId });
      } catch {
        // Session may already have exited cleanly.
      }
      sessions = sessions.filter((s) => s.id !== leaf.sessionId);
    }

    if (!nextRoot) {
      const remainingTabs = activeLayout.tabs.filter((t) => t.id !== tab.id);
      const nextActiveTabId =
        activeLayout.activeTabId === tab.id
          ? (remainingTabs[0]?.id ?? null)
          : activeLayout.activeTabId;
      setWorktreeLayout(currentWorktreeKey, {
        tabs: remainingTabs,
        activeTabId: nextActiveTabId,
        zoomedPaneId: null
      });
    } else {
      const remainingLeaves = collectPaneRects(nextRoot);
      const nextFocus =
        tab.focusedPaneId === paneId || !remainingLeaves.some((l) => l.paneId === tab.focusedPaneId)
          ? (remainingLeaves[0]?.paneId ?? paneId)
          : tab.focusedPaneId;
      const updatedTabs = activeLayout.tabs.map((t) =>
        t.id === tab.id ? { ...t, root: nextRoot, focusedPaneId: nextFocus } : t
      );
      setWorktreeLayout(currentWorktreeKey, {
        tabs: updatedTabs,
        activeTabId: tab.id,
        zoomedPaneId: activeLayout.zoomedPaneId === paneId ? null : activeLayout.zoomedPaneId
      });
    }
    void refreshHud();
  }

  async function closeTab(tabId: string): Promise<void> {
    const tab = activeLayout.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const sessionIds = collectSessionIds(tab.root);
    for (const sid of sessionIds) {
      try {
        await invoke('close_terminal', { sessionId: sid });
      } catch {
        // Ignore already-closed backend sessions.
      }
    }
    const idSet = new Set(sessionIds);
    sessions = sessions.filter((s) => !idSet.has(s.id));

    const idx = activeLayout.tabs.findIndex((t) => t.id === tabId);
    const remainingTabs = activeLayout.tabs.filter((t) => t.id !== tabId);
    const nextActiveTabId =
      activeLayout.activeTabId === tabId
        ? (remainingTabs[Math.min(Math.max(idx, 0), remainingTabs.length - 1)]?.id ?? null)
        : activeLayout.activeTabId;

    setWorktreeLayout(currentWorktreeKey, {
      tabs: remainingTabs,
      activeTabId: nextActiveTabId,
      zoomedPaneId: null
    });
    void refreshHud();
  }

  function selectTab(tabId: string): void {
    showFanOutActive = false;
    centerMode = 'terminals';
    setWorktreeLayout(currentWorktreeKey, {
      ...activeLayout,
      activeTabId: tabId,
      zoomedPaneId: null
    });
  }

  function focusPane(paneId: string): void {
    if (showFanOutActive && fanOutView) {
      if (fanOutView.focusedPaneId !== paneId) {
        fanOutView = { ...fanOutView, focusedPaneId: paneId };
      }
      return;
    }
    const tab = activeTab;
    if (!tab || tab.focusedPaneId === paneId) return;
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, focusedPaneId: paneId } : t
    );
    setWorktreeLayout(
      currentWorktreeKey,
      { ...activeLayout, tabs: updatedTabs },
      false
    );
  }

  function navigatePane(direction: NavDirection): void {
    if (showFanOutActive && fanOutView && !fanOutView.zoomedPaneId) {
      const neighbor = findSpatialNeighbor(fanOutView.root, fanOutView.focusedPaneId, direction);
      if (neighbor) focusPane(neighbor);
      return;
    }
    const tab = activeTab;
    if (!tab || activeLayout.zoomedPaneId) return;
    const neighbor = findSpatialNeighbor(tab.root, tab.focusedPaneId, direction);
    if (neighbor) {
      focusPane(neighbor);
    }
  }

  function toggleZoom(paneId?: string): void {
    if (showFanOutActive && fanOutView) {
      const target = paneId ?? fanOutView.focusedPaneId;
      if (collectPaneRects(fanOutView.root).length <= 1 && !fanOutView.zoomedPaneId) return;
      fanOutView = {
        ...fanOutView,
        zoomedPaneId: fanOutView.zoomedPaneId === target ? null : target
      };
      return;
    }
    const tab = activeTab;
    if (!tab) return;
    const target = paneId ?? tab.focusedPaneId;
    if (collectPaneRects(tab.root).length <= 1 && !activeLayout.zoomedPaneId) {
      return;
    }
    const nextZoom = activeLayout.zoomedPaneId === target ? null : target;
    setWorktreeLayout(currentWorktreeKey, { ...activeLayout, zoomedPaneId: nextZoom });
  }

  function updatePaneSplitRatio(splitId: string, ratio: number): void {
    if (showFanOutActive && fanOutView) {
      fanOutView = {
        ...fanOutView,
        root: updateSplitRatio(fanOutView.root, splitId, ratio)
      };
      return;
    }
    const tab = activeTab;
    if (!tab) return;
    const updatedRoot = updateSplitRatio(tab.root, splitId, ratio);
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, root: updatedRoot } : t
    );
    setWorktreeLayout(
      currentWorktreeKey,
      { ...activeLayout, tabs: updatedTabs },
      false
    );
  }

  function cycleTabs(delta: 1 | -1): void {
    if (activeLayout.tabs.length <= 1) return;
    const idx = activeLayout.tabs.findIndex((t) => t.id === activeTab?.id);
    const nextIdx = (idx + delta + activeLayout.tabs.length) % activeLayout.tabs.length;
    const nextTab = activeLayout.tabs[nextIdx];
    if (nextTab) {
      selectTab(nextTab.id);
    }
  }

  async function selectWorktree(wtId: string): Promise<void> {
    showFanOutActive = false;
    centerMode = 'terminals';
    activeDiff = null;
    activeFileDoc = null;
    activeWorktreeId = wtId;
    const layout = syncLayoutForWorktree(wtId, sessions);
    if (layout.tabs.length === 0) {
      await spawnNewTab(undefined, wtId);
    }
    void invoke('watch_worktree', { worktreeId: wtId }).catch(() => {});
    void refreshActiveWorktreeStatus();
    void loadGitDetails(wtId);
  }

  async function loadGitDetails(wtId = activeWorktreeId): Promise<void> {
    if (!engineOnline || !wtId) {
      gitDetails = null;
      return;
    }
    try {
      const details = await invoke<GitWorktreeDetails>('git_details', { worktreeId: wtId });
      if (activeWorktreeId === wtId) {
        gitDetails = details;
      }
    } catch {
      if (activeWorktreeId === wtId) {
        gitDetails = null;
      }
    }
  }

  async function ensureCodeEditorLoaded(): Promise<void> {
    if (!LazyCodeEditor) {
      const mod = await import('./lib/CodeEditor.svelte');
      LazyCodeEditor = mod.default;
    }
  }

  async function ensureDiffViewerLoaded(): Promise<void> {
    if (!LazyDiffViewer) {
      const mod = await import('./lib/DiffViewer.svelte');
      LazyDiffViewer = mod.default;
    }
  }

  async function openWorktreeFile(relPath: string): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    lastError = null;
    try {
      const [doc] = await Promise.all([
        invoke<FileDocument>('read_worktree_file', {
          worktreeId: activeWorktreeId,
          relPath
        }),
        ensureCodeEditorLoaded()
      ]);
      activeFileDoc = doc;
      centerMode = 'editor';
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function saveWorktreeFile(relPath: string, content: string): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    fileSaving = true;
    lastError = null;
    try {
      activeFileDoc = await invoke<FileDocument>('write_worktree_file', {
        worktreeId: activeWorktreeId,
        relPath,
        content
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      fileSaving = false;
    }
  }

  async function openChangeDiff(change: GitFileChange, staged: boolean): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    lastError = null;
    const isUntracked = change.kind === 'untracked';
    try {
      const [diff] = await Promise.all([
        invoke<FileDiff>('git_file_diff', {
          worktreeId: activeWorktreeId,
          relPath: change.path,
          staged,
          untracked: isUntracked
        }),
        ensureDiffViewerLoaded()
      ]);
      activeDiff = diff;
      activeDiffUntracked = isUntracked;
      centerMode = 'diff';
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function refreshCurrentDiffIfOpen(details: GitWorktreeDetails): Promise<void> {
    if (centerMode !== 'diff' || !activeDiff || !activeWorktreeId) return;
    const match = details.changes.find((c) => c.path === activeDiff?.path);
    const stillHasScope = match
      ? activeDiff.staged
        ? match.staged
        : match.unstaged
      : false;
    if (!match || !stillHasScope) {
      activeDiff = null;
      centerMode = 'terminals';
      return;
    }
    try {
      activeDiff = await invoke<FileDiff>('git_file_diff', {
        worktreeId: activeWorktreeId,
        relPath: match.path,
        staged: activeDiff.staged,
        untracked: match.kind === 'untracked'
      });
      activeDiffUntracked = match.kind === 'untracked';
    } catch {
      activeDiff = null;
      centerMode = 'terminals';
    }
  }

  async function runGitAction(
    command: string,
    args: Record<string, unknown>
  ): Promise<GitWorktreeDetails | null> {
    if (!engineOnline || !activeWorktreeId) return null;
    gitBusy = true;
    lastError = null;
    try {
      const updated = await invoke<GitWorktreeDetails>(command, {
        worktreeId: activeWorktreeId,
        ...args
      });
      gitDetails = updated;
      await refreshCurrentDiffIfOpen(updated);
      return updated;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      gitBusy = false;
    }
  }

  async function handleGitCommit(message: string): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    gitBusy = true;
    lastError = null;
    try {
      const res = await invoke<{ summary: string; details: GitWorktreeDetails }>('git_commit', {
        worktreeId: activeWorktreeId,
        message
      });
      gitDetails = res.details;
      await refreshCurrentDiffIfOpen(res.details);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      gitBusy = false;
    }
  }

  function toggleInspector(tab: 'git' | 'files'): void {
    inspectorTab = inspectorTab === tab ? null : tab;
    if (inspectorTab === 'git') {
      void loadGitDetails();
    }
  }

  async function selectProject(projectId: string): Promise<void> {
    activeProjectId = projectId;
    lastError = null;
    try {
      projects = await invoke<ProjectInfo[]>('touch_project', { projectId });
      const projectWts = await invoke<WorktreeInfo[]>('list_worktrees', { projectId });
      const otherWts = worktrees.filter((w) => w.project_id !== projectId);
      worktrees = [...otherWts, ...projectWts];
      if (projectWts.length > 0) {
        const preferred = projectWts.find((w) => w.is_main) ?? projectWts[0];
        await selectWorktree(preferred.id);
      } else {
        activeWorktreeId = null;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function addProjectByPath(path: string): Promise<void> {
    lastError = null;
    try {
      const added = await invoke<ProjectInfo>('add_project', { path });
      projects = await invoke<ProjectInfo[]>('list_projects');
      showPathDialog = false;
      manualRepoPath = '';
      await selectProject(added.id);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function pickAndAddProject(): Promise<void> {
    if (!engineOnline) return;
    lastError = null;
    try {
      const picked = await invoke<string | null>('pick_project_folder');
      if (picked) {
        await addProjectByPath(picked);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function removeProject(projectId: string): Promise<void> {
    lastError = null;
    try {
      await invoke('remove_project', { projectId });
      const removedWtIds = new Set(
        worktrees.filter((w) => w.project_id === projectId).map((w) => w.id)
      );
      projects = projects.filter((p) => p.id !== projectId);
      worktrees = worktrees.filter((w) => w.project_id !== projectId);
      sessions = sessions.filter((s) => !removedWtIds.has(s.worktree_id));
      for (const wtId of removedWtIds) {
        delete savedLayoutJsonByWorktree[wtId];
      }
      if (activeProjectId === projectId) {
        if (projects.length > 0) {
          await selectProject(projects[0].id);
        } else {
          activeProjectId = null;
          activeWorktreeId = null;
          syncLayoutForWorktree('default', sessions);
        }
      }
      void refreshHud();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function openCreateWorktreeModal(): Promise<void> {
    if (!activeProjectId) return;
    lastError = null;
    newWtBranch = '';
    newWtLabel = '';
    try {
      projectBranches = await invoke<string[]>('list_project_branches', {
        projectId: activeProjectId
      });
      newWtBase = projectBranches[0] ?? '';
    } catch {
      projectBranches = [];
      newWtBase = '';
    }
    showCreateWt = true;
  }

  async function submitCreateWorktree(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    if (!activeProjectId || !newWtBranch.trim() || creatingWt) return;
    creatingWt = true;
    lastError = null;
    try {
      const created = await invoke<WorktreeInfo>('create_worktree', {
        projectId: activeProjectId,
        branch: newWtBranch.trim(),
        baseRef: newWtBase.trim() || null,
        label: newWtLabel.trim() || null
      });
      worktrees = [...worktrees.filter((w) => w.id !== created.id), created];
      showCreateWt = false;
      await selectWorktree(created.id);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      creatingWt = false;
    }
  }

  function startRenameWorktree(wt: WorktreeInfo): void {
    renamingWtId = wt.id;
    renameDraft = wt.label;
  }

  async function commitRenameWorktree(wtId: string): Promise<void> {
    const trimmed = renameDraft.trim();
    renamingWtId = null;
    if (!trimmed) return;
    lastError = null;
    try {
      const updated = await invoke<WorktreeInfo>('rename_worktree', {
        worktreeId: wtId,
        label: trimmed
      });
      worktrees = worktrees.map((w) => (w.id === updated.id ? updated : w));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function requestDeleteWorktree(wt: WorktreeInfo, force = false): Promise<void> {
    lastError = null;
    try {
      await invoke('delete_worktree', { worktreeId: wt.id, force });
      pendingForceDeleteWt = null;
      worktrees = worktrees.filter((w) => w.id !== wt.id);
      sessions = sessions.filter((s) => s.worktree_id !== wt.id);
      delete savedLayoutJsonByWorktree[wt.id];
      if (activeWorktreeId === wt.id) {
        const siblings = worktrees.filter((w) => w.project_id === wt.project_id);
        if (siblings.length > 0) {
          await selectWorktree(siblings[0].id);
        } else {
          activeWorktreeId = null;
        }
      }
      void refreshHud();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const dirtyMatch = /^DIRTY_WORKTREE:(\d+):/.exec(msg);
      if (dirtyMatch && !force) {
        pendingForceDeleteWt = {
          worktree: wt,
          changedCount: Number.parseInt(dirtyMatch[1], 10)
        };
      } else {
        lastError = msg;
      }
    }
  }

  function handleTitleChange(sessionId: string, title: string): void {
    sessions = sessions.map((s) => (s.id === sessionId ? { ...s, title } : s));
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const wtLayout = layoutsByWorktree[session.worktree_id];
    if (!wtLayout) return;
    let changed = false;
    const updatedTabs = wtLayout.tabs.map((t) => {
      const leaves = collectPaneRects(t.root);
      if (leaves.length === 1 && leaves[0].sessionId === sessionId && t.title !== title) {
        changed = true;
        return { ...t, title };
      }
      return t;
    });
    if (changed) {
      setWorktreeLayout(session.worktree_id, { ...wtLayout, tabs: updatedTabs }, false);
    }
  }

  function handleEngineEvent(event: EngineEvent): void {
    if (event.kind === 'session_created') {
      if (!sessions.some((s) => s.id === event.session.id)) {
        sessions = [...sessions, event.session];
        syncLayoutForWorktree(event.session.worktree_id, sessions);
      }
      void refreshHud();
    } else if (event.kind === 'session_closed') {
      if (event.exit_code !== null) {
        sessions = sessions.map((s) =>
          s.id === event.session_id ? { ...s, agent_status: 'exited' } : s
        );
      } else {
        const removed = sessions.find((s) => s.id === event.session_id);
        sessions = sessions.filter((s) => s.id !== event.session_id);
        if (removed) {
          syncLayoutForWorktree(removed.worktree_id, sessions);
          if (fanOutView) {
            const liveSet = new Set(sessions.map((s) => s.id));
            const pruned = pruneDeadSessions(fanOutView.root, liveSet);
            if (!pruned) {
              fanOutView = null;
              showFanOutActive = false;
            } else {
              fanOutView = { ...fanOutView, root: pruned };
            }
          }
        }
      }
      void refreshHud();
    } else if (event.kind === 'agent_status_changed') {
      sessions = sessions.map((s) =>
        s.id === event.session_id
          ? {
              ...s,
              agent_status: event.current,
              title: event.title.trim() ? event.title : s.title
            }
          : s
      );
    } else if (event.kind === 'agent_notification') {
      pushToast({
        sessionId: event.session_id,
        worktreeId: event.worktree_id,
        status: event.status,
        title: event.title,
        body: event.body
      });
    } else if (event.kind === 'worktree_updated') {
      worktrees = worktrees.some((w) => w.id === event.worktree.id)
        ? worktrees.map((w) => (w.id === event.worktree.id ? event.worktree : w))
        : [...worktrees, event.worktree];
    } else if (event.kind === 'git_changed') {
      if (event.worktree_id === activeWorktreeId) {
        fileTreeRefreshSignal += 1;
        void loadGitDetails(event.worktree_id);
      }
    } else if (event.kind === 'hud_updated') {
      hud = event.hud;
    } else if (event.kind === 'config_reloaded') {
      void (async () => {
        try {
          const [cfg, loadedPresets] = await Promise.all([
            invoke<AppConfig>('get_config'),
            invoke<AgentPreset[]>('list_agent_presets')
          ]);
          applyConfigSnapshot(cfg);
          presets = loadedPresets;
        } catch {
          // Ignore transient errors during config file write.
        }
      })();
    }
  }

  onMount(() => {
    let alive = true;
    let unlistenEvents: UnlistenFn | null = null;

    const handleGlobalKeydown = (ev: KeyboardEvent) => {
      if (matchesShortcut(ev, appConfig.keybindings.command_palette)) {
        ev.preventDefault();
        if (showPalette) {
          showPalette = false;
        } else {
          void openCommandPalette();
        }
        return;
      }
      if (ev.key === 'Escape') {
        if (showSettings) {
          ev.preventDefault();
          showSettings = false;
          return;
        }
        if (showHudDetails) {
          ev.preventDefault();
          showHudDetails = false;
          return;
        }
      }
      if (showPalette || showSettings) {
        return;
      }

      const mod = ev.ctrlKey || ev.metaKey;
      if (matchesShortcut(ev, appConfig.keybindings.open_settings)) {
        ev.preventDefault();
        void openSettingsModal();
      } else if (matchesShortcut(ev, appConfig.keybindings.new_tab)) {
        ev.preventDefault();
        void spawnNewTab();
      } else if (matchesShortcut(ev, appConfig.keybindings.close_pane)) {
        ev.preventDefault();
        if (activeTab) {
          void closeTargetPane(activeTab.focusedPaneId);
        }
      } else if (matchesShortcut(ev, appConfig.keybindings.split_right)) {
        ev.preventDefault();
        void splitFocusedOrTargetPane('horizontal');
      } else if (matchesShortcut(ev, appConfig.keybindings.split_down)) {
        ev.preventDefault();
        void splitFocusedOrTargetPane('vertical');
      } else if (matchesShortcut(ev, appConfig.keybindings.zoom_pane)) {
        ev.preventDefault();
        toggleZoom();
      } else if (matchesShortcut(ev, appConfig.keybindings.toggle_git)) {
        ev.preventDefault();
        toggleInspector('git');
      } else if (matchesShortcut(ev, appConfig.keybindings.toggle_files)) {
        ev.preventDefault();
        toggleInspector('files');
      } else if (mod && ev.altKey && ev.code === 'ArrowLeft') {
        ev.preventDefault();
        navigatePane('left');
      } else if (mod && ev.altKey && ev.code === 'ArrowRight') {
        ev.preventDefault();
        navigatePane('right');
      } else if (mod && ev.altKey && ev.code === 'ArrowUp') {
        ev.preventDefault();
        navigatePane('up');
      } else if (mod && ev.altKey && ev.code === 'ArrowDown') {
        ev.preventDefault();
        navigatePane('down');
      } else if (ev.ctrlKey && ev.code === 'Tab') {
        ev.preventDefault();
        cycleTabs(ev.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', handleGlobalKeydown);

    const init = async () => {
      try {
        unlistenEvents = await listen<EngineEvent>('keel://engine-event', (msg) => {
          if (alive) {
            handleEngineEvent(msg.payload);
          }
        });
      } catch {
        // Ignore outside Tauri runtime.
      }

      try {
        const data = await invoke<BootstrapPayload>('get_bootstrap');
        if (!alive) return;
        appName = data.app_name;
        protocolVersion = data.protocol_version;
        configPath = data.config_path;
        hud = data.hud;
        shells = data.shells;
        presets = data.presets;
        applyConfigSnapshot(data.config);
        selectedShellId =
          data.config.default_shell && data.shells.some((s) => s.id === data.config.default_shell)
            ? data.config.default_shell
            : data.shells.find((s) => s.is_default)?.id ?? data.shells[0]?.id ?? '';
        projects = data.projects;
        worktrees = data.worktrees;
        sessions = data.sessions;
        savedLayoutJsonByWorktree = { ...data.layouts };
        engineOnline = true;

        if (data.projects.length > 0) {
          activeProjectId = data.projects[0].id;
          const projWts = data.worktrees.filter((w) => w.project_id === data.projects[0].id);
          const firstWt = projWts.find((w) => w.is_main) ?? projWts[0];
          if (firstWt) {
            await selectWorktree(firstWt.id);
          }
        } else {
          const layout = syncLayoutForWorktree('default', data.sessions);
          if (layout.tabs.length === 0) {
            await spawnNewTab();
          }
        }
      } catch {
        engineOnline = false;
      }
    };
    void init();

    const hudTimer = window.setInterval(() => {
      if (alive) {
        void refreshHud();
      }
    }, 2000);

    return () => {
      alive = false;
      window.clearInterval(hudTimer);
      window.removeEventListener('keydown', handleGlobalKeydown);
      for (const timer of layoutSaveTimers.values()) {
        window.clearTimeout(timer);
      }
      if (unlistenEvents) {
        unlistenEvents();
      }
    };
  });
</script>

<div class="workbench">
  <aside class="sidebar" aria-label="Projects and worktrees">
    <header class="pane-header">
      <div class="brand">
        <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
          <rect
            x="8"
            y="8"
            width="112"
            height="112"
            rx="24"
            fill="var(--bg-canvas)"
            stroke="var(--border-default)"
            stroke-width="6"
          />
          <path
            d="M64 24L98 62L64 104L30 62L64 24Z"
            fill="var(--bg-elevated)"
            stroke="var(--border-strong)"
            stroke-width="5"
          />
          <path d="M64 24V104" stroke="var(--accent)" stroke-width="8" stroke-linecap="round" />
          <circle cx="64" cy="62" r="8" fill="var(--accent)" />
        </svg>
        <span>{appName}</span>
      </div>
      <div class="header-actions">
        <button
          class="icon-btn"
          type="button"
          onclick={() => void openCommandPalette()}
          title={`Command Palette (${appConfig.keybindings.command_palette})`}
          aria-label="Open command palette"
        >
          Palette
        </button>
        <button
          class="icon-btn"
          type="button"
          onclick={() => void openSettingsModal()}
          title={`Settings (${appConfig.keybindings.open_settings})`}
          aria-label="Open settings"
        >
          Settings
        </button>
        <button
          class="icon-btn"
          class:muted-active={notificationsMuted}
          type="button"
          onclick={() => void toggleNotificationsMuted()}
          title={notificationsMuted ? 'Unmute agent notifications' : 'Mute agent notifications'}
          aria-label="Toggle notification mute"
        >
          {notificationsMuted ? 'Muted' : 'Alerts'}
        </button>
        <button class="icon-btn" type="button" onclick={toggleTheme} aria-label="Toggle theme">
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </header>

    <div class="sidebar-body">
      <div class="section-row">
        <p class="section-label">Projects</p>
        <div class="inline-actions">
          <button
            class="icon-btn"
            type="button"
            onclick={() => (showPathDialog = !showPathDialog)}
            title="Add repository by path"
            disabled={!engineOnline}
          >
            Path
          </button>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void pickAndAddProject()}
            title="Open Git repository folder"
            disabled={!engineOnline}
          >
            + Add
          </button>
        </div>
      </div>

      {#if showPathDialog}
        <form
          class="path-form"
          onsubmit={(ev) => {
            ev.preventDefault();
            if (manualRepoPath.trim()) {
              void addProjectByPath(manualRepoPath);
            }
          }}
        >
          <input
            class="compact-input"
            type="text"
            placeholder="C:\path\to\git\repo"
            bind:value={manualRepoPath}
          />
          <button class="icon-btn" type="submit">Add</button>
        </form>
      {/if}

      {#if projects.length === 0}
        <div class="empty-hint">
          Add a local Git repository to manage isolated agent worktrees.
        </div>
      {:else}
        <ul class="item-list">
          {#each projects as proj (proj.id)}
            <li class="item-row" class:active={proj.id === activeProjectId}>
              <button
                type="button"
                class="item-main"
                title={proj.path}
                onclick={() => void selectProject(proj.id)}
              >
                <span class="item-title">{proj.name}</span>
              </button>
              <button
                type="button"
                class="item-action"
                title="Remove project from list"
                aria-label={`Remove ${proj.name}`}
                onclick={() => void removeProject(proj.id)}
              >
                ×
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      {#if activeProjectId}
        <div class="section-row section-spaced">
          <p class="section-label">Worktrees</p>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void openCreateWorktreeModal()}
            title="Create worktree on a new branch"
            disabled={!engineOnline}
          >
            + Worktree
          </button>
        </div>

        <ul class="item-list">
          {#each visibleWorktrees as wt (wt.id)}
            {@const wtSessions = sessions.filter((s) => s.worktree_id === wt.id)}
            {@const wtSessionCount = wtSessions.length}
            {@const wtAgentState = dominantAgentStatus(wtSessions)}
            <li
              class="wt-card"
              class:active={!showFanOutActive && wt.id === activeWorktreeId}
              class:attention={wtAgentState === 'needs-input'}
            >
              {#if renamingWtId === wt.id}
                <form
                  class="rename-form"
                  onsubmit={(ev) => {
                    ev.preventDefault();
                    void commitRenameWorktree(wt.id);
                  }}
                >
                  <input
                    class="compact-input"
                    type="text"
                    bind:value={renameDraft}
                    onkeydown={(e) => {
                      if (e.key === 'Escape') renamingWtId = null;
                    }}
                  />
                  <button class="icon-btn" type="submit">Save</button>
                </form>
              {:else}
                <div class="wt-top">
                  <button
                    type="button"
                    class="wt-select"
                    title={wt.path}
                    onclick={() => void selectWorktree(wt.id)}
                  >
                    <span
                      class="status-dot"
                      class:dirty={wt.status.dirty}
                      aria-hidden="true"
                    ></span>
                    <span class="item-title">{wt.label}</span>
                  </button>
                  <div class="wt-actions">
                    {#if wtAgentState}
                      <span
                        class={`wt-agent-badge status-${wtAgentState}`}
                        title={`Agent status: ${statusLabel(wtAgentState)}`}
                      >
                        {statusLabel(wtAgentState)}
                      </span>
                    {/if}
                    {#if wtSessionCount > 0}
                      <span class="badge-count" title="Active terminals">{wtSessionCount}</span>
                    {/if}
                    <button
                      type="button"
                      class="item-action"
                      title="Rename worktree"
                      onclick={() => startRenameWorktree(wt)}
                    >
                      ✎
                    </button>
                    {#if !wt.is_main}
                      <button
                        type="button"
                        class="item-action"
                        title="Delete worktree"
                        aria-label={`Delete ${wt.label}`}
                        onclick={() => void requestDeleteWorktree(wt, false)}
                      >
                        ×
                      </button>
                    {/if}
                  </div>
                </div>
                <div class="wt-meta">
                  <span class="wt-branch">{wt.branch}</span>
                  {#if wt.status.ahead > 0 || wt.status.behind > 0}
                    <span class="wt-sync">
                      {wt.status.ahead > 0 ? `↑${wt.status.ahead}` : ''}
                      {wt.status.behind > 0 ? `↓${wt.status.behind}` : ''}
                    </span>
                  {/if}
                  {#if wt.status.changed_files > 0}
                    <span class="wt-dirty">{wt.status.changed_files} changed</span>
                  {/if}
                </div>
                {#if wtSessions.some((s) => s.agent_preset !== null)}
                  <div class="wt-agent-list">
                    {#each wtSessions.filter((s) => s.agent_preset !== null) as agentSess (agentSess.id)}
                      <button
                        type="button"
                        class={`wt-agent-chip status-${agentSess.agent_status}`}
                        onclick={() => void jumpToSession(wt.id, agentSess.id)}
                        title={`${agentSess.title} (${statusLabel(agentSess.agent_status)})`}
                      >
                        <span class="chip-dot" aria-hidden="true"></span>
                        <span class="chip-name">{agentSess.agent_preset}</span>
                      </button>
                    {/each}
                  </div>
                {/if}
              {/if}
            </li>
          {/each}
        </ul>

        <div class="section-row section-spaced">
          <p class="section-label">Agents</p>
          <button
            class="accent-pill-btn"
            type="button"
            onclick={() => void openFanOutModal()}
            title="Send one prompt to N agents across N new worktrees side by side"
            disabled={!engineOnline || !activeProjectId || presets.length === 0}
          >
            ⚡ Fan-Out
          </button>
        </div>

        {#if presets.length > 0}
          <div class="preset-grid">
            {#each presets as preset (preset.id)}
              <div class="preset-item">
                <button
                  type="button"
                  class="preset-launch"
                  disabled={!engineOnline || !activeWorktreeId || launchingAgent}
                  title={`Launch ${preset.name} in ${activeWorktree?.label ?? 'worktree'}`}
                  onclick={() => void launchAgentInActiveWorktree(preset.id)}
                >
                  <span class="preset-name">{preset.name}</span>
                </button>
                <button
                  type="button"
                  class="preset-prompt-btn"
                  disabled={!engineOnline || !activeWorktreeId || launchingAgent}
                  title={`Launch ${preset.name} with an initial prompt`}
                  aria-label={`Launch ${preset.name} with prompt`}
                  onclick={() => openAgentPromptDialog(preset.id)}
                >
                  …
                </button>
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </aside>

  <main class="workspace" aria-label="Terminal workspace">
    <div class="tabbar">
      {#if fanOutView}
        <div class="fanout-tab-group" class:active={showFanOutActive}>
          <button
            type="button"
            class="fanout-tab-btn"
            onclick={() => {
              showFanOutActive = true;
              centerMode = 'terminals';
            }}
            title={fanOutView.prompt}
          >
            ⚡ Fan-Out ({collectPaneRects(fanOutView.root).length})
          </button>
          <button
            type="button"
            class="tab-close"
            title="Exit Fan-Out comparison (sessions stay alive in their worktrees)"
            aria-label="Close Fan-Out view"
            onclick={() => {
              fanOutView = null;
              showFanOutActive = false;
            }}
          >
            ×
          </button>
        </div>
      {/if}
      {#if activeWorktree && !showFanOutActive}
        <span class="active-wt-pill" title={activeWorktree.path}>{activeWorktree.label}</span>
      {/if}
      <div class="tabs-scroll" role="tablist" aria-label="Terminal tabs">
        {#each activeLayout.tabs as tab (tab.id)}
          {@const leafIds = collectSessionIds(tab.root)}
          {@const allExited =
            leafIds.length > 0 &&
            leafIds.every((id) => sessionsById.get(id)?.agent_status === 'exited')}
          <div class="tab" class:active={!showFanOutActive && tab.id === activeTab?.id} role="presentation">
            <button
              type="button"
              role="tab"
              aria-selected={!showFanOutActive && tab.id === activeTab?.id}
              class="tab-select"
              onclick={() => selectTab(tab.id)}
            >
              <span class="status-dot" class:exited={allExited} aria-hidden="true"></span>
              <span class="tab-label">{tab.title}</span>
              {#if leafIds.length > 1}
                <span class="tab-pane-count">{leafIds.length}</span>
              {/if}
            </button>
            <button
              type="button"
              class="tab-close"
              aria-label={`Close ${tab.title}`}
              onclick={() => void closeTab(tab.id)}
            >
              ×
            </button>
          </div>
        {/each}
      </div>

      <div class="tabbar-controls">
        {#if (showFanOutActive ? fanOutView?.zoomedPaneId : activeLayout.zoomedPaneId)}
          <button
            class="zoom-pill"
            type="button"
            onclick={() => toggleZoom()}
            title="Restore split view (Ctrl+Shift+Z)"
          >
            Zoomed ⤢
          </button>
        {/if}
        {#if activeTab && !showFanOutActive}
          <button
            class="icon-btn"
            type="button"
            onclick={() => void splitFocusedOrTargetPane('horizontal')}
            title="Split Right (Ctrl+Shift+D)"
            disabled={!engineOnline}
          >
            ◫ Split R
          </button>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void splitFocusedOrTargetPane('vertical')}
            title="Split Down (Ctrl+Shift+E)"
            disabled={!engineOnline}
          >
            ⊟ Split D
          </button>
        {/if}
        {#if shells.length > 0}
          <select class="shell-select" aria-label="Shell profile" bind:value={selectedShellId}>
            {#each shells as shell (shell.id)}
              <option value={shell.id}>{shell.label}</option>
            {/each}
          </select>
        {/if}
        <button
          class="icon-btn"
          type="button"
          onclick={() => {
            showFanOutActive = false;
            centerMode = 'terminals';
          }}
          title="New terminal tab (Ctrl+Shift+T)"
          hidden={centerMode === 'terminals'}
        >
          Terminals
        </button>
        <button
          class="icon-btn"
          type="button"
          onclick={() => void spawnNewTab()}
          title="New terminal tab (Ctrl+Shift+T)"
          disabled={!engineOnline}
        >
          + Tab
        </button>
        <button
          class="icon-btn"
          class:inspector-active={inspectorTab === 'files'}
          type="button"
          onclick={() => toggleInspector('files')}
          aria-label="Toggle files explorer"
        >
          Files
        </button>
        <button
          class="icon-btn"
          class:inspector-active={inspectorTab === 'git'}
          type="button"
          onclick={() => toggleInspector('git')}
          aria-label="Toggle git panel"
        >
          Git{#if gitDetails && gitDetails.changes.length > 0} ({gitDetails.changes.length}){/if}
        </button>
      </div>
    </div>

    {#if lastError}
      <div class="error-banner" role="alert">
        <span>{lastError}</span>
        <button class="banner-dismiss" type="button" onclick={() => (lastError = null)}>×</button>
      </div>
    {/if}

    {#if centerMode === 'editor' && activeFileDoc && LazyCodeEditor}
      <LazyCodeEditor
        document={activeFileDoc}
        {theme}
        saving={fileSaving}
        onSave={saveWorktreeFile}
        onClose={() => (centerMode = 'terminals')}
      />
    {:else if centerMode === 'diff' && activeDiff && LazyDiffViewer}
      <LazyDiffViewer
        diff={activeDiff}
        isUntracked={activeDiffUntracked}
        busy={gitBusy}
        onStageHunk={async (patch) => {
          await runGitAction('git_stage_hunk', { patch });
        }}
        onUnstageHunk={async (patch) => {
          await runGitAction('git_unstage_hunk', { patch });
        }}
        onDiscardHunk={async (patch) => {
          await runGitAction('git_discard_hunk', { patch });
        }}
        onStageFile={async () => {
          if (activeDiff) {
            await runGitAction('git_stage_file', { relPath: activeDiff.path });
          }
        }}
        onUnstageFile={async () => {
          if (activeDiff) {
            await runGitAction('git_unstage_file', { relPath: activeDiff.path });
          }
        }}
        onClose={() => (centerMode = 'terminals')}
      />
    {:else if showFanOutActive && fanOutView && activeFanOutNode}
      <div class="fanout-banner">
        <span class="fanout-banner-label">Fan-Out Prompt:</span>
        <span class="fanout-banner-prompt">{fanOutView.prompt}</span>
      </div>
      <div class="terminal-viewport">
        {#key fanOutView.id}
          <SplitTree
            node={activeFanOutNode}
            {sessionsById}
            {worktreesById}
            showWorktreeBadge={true}
            focusedPaneId={fanOutView.focusedPaneId}
            isSplitRoot={activeFanOutNode.kind === 'split'}
            {theme}
            fontSize={appConfig.font_size}
            fontFamily={appConfig.font_family}
            onFocusPane={focusPane}
            onSplitPane={(paneId, dir) => void splitFocusedOrTargetPane(dir, paneId)}
            onClosePane={(paneId) => void closeTargetPane(paneId)}
            onToggleZoom={toggleZoom}
            onRatioChange={updatePaneSplitRatio}
            onTitleChange={handleTitleChange}
          />
        {/key}
      </div>
    {:else if activeTab && effectiveRenderNode}
      <div class="terminal-viewport">
        {#key activeTab.id}
          <SplitTree
            node={effectiveRenderNode}
            {sessionsById}
            {worktreesById}
            focusedPaneId={activeTab.focusedPaneId}
            isSplitRoot={effectiveRenderNode.kind === 'split'}
            {theme}
            fontSize={appConfig.font_size}
            fontFamily={appConfig.font_family}
            onFocusPane={focusPane}
            onSplitPane={(paneId, dir) => void splitFocusedOrTargetPane(dir, paneId)}
            onClosePane={(paneId) => void closeTargetPane(paneId)}
            onToggleZoom={toggleZoom}
            onRatioChange={updatePaneSplitRatio}
            onTitleChange={handleTitleChange}
          />
        {/key}
      </div>
    {:else}
      <section class="stage">
        <div class="hero-card">
          <h1>{appName} Workbench</h1>
          <p class="subtitle">
            Rust-native parallel agent workbench (protocol v{protocolVersion}).
          </p>
          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">Engine</span>
              <span class="meta-value">{engineOnline ? 'Connected' : 'Browser preview'}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">New Tab / Split</span>
              <span class="meta-value">
                <kbd>Ctrl+Shift+T</kbd> / <kbd>Ctrl+Shift+D</kbd>
              </span>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </main>

  {#if inspectorTab}
    <aside class="inspector" aria-label={inspectorTab === 'git' ? 'Git status panel' : 'Worktree files'}>
      <header class="pane-header">
        <div class="inspector-tabs">
          <button
            type="button"
            class="seg-tab"
            class:active={inspectorTab === 'git'}
            onclick={() => {
              inspectorTab = 'git';
              void loadGitDetails();
            }}
          >
            Git
          </button>
          <button
            type="button"
            class="seg-tab"
            class:active={inspectorTab === 'files'}
            onclick={() => (inspectorTab = 'files')}
          >
            Files
          </button>
        </div>
        <button
          type="button"
          class="item-action"
          aria-label="Close inspector"
          onclick={() => (inspectorTab = null)}
        >
          ×
        </button>
      </header>
      <div class="sidebar-body">
        {#if !activeWorktreeId}
          <div class="empty-hint">Select a project worktree to browse files and git changes.</div>
        {:else if inspectorTab === 'git'}
          <GitPanel
            details={gitDetails}
            busy={gitBusy}
            onRefresh={() => loadGitDetails()}
            onOpenDiff={openChangeDiff}
            onStageFile={async (relPath) => {
              await runGitAction('git_stage_file', { relPath });
            }}
            onUnstageFile={async (relPath) => {
              await runGitAction('git_unstage_file', { relPath });
            }}
            onDiscardFile={async (ch) => {
              await runGitAction('git_discard_file', {
                relPath: ch.path,
                untracked: ch.kind === 'untracked'
              });
            }}
            onCommit={handleGitCommit}
          />
        {:else}
          <FileExplorer
            worktreeId={activeWorktreeId}
            activeFilePath={centerMode === 'editor' ? (activeFileDoc?.path ?? null) : null}
            refreshSignal={fileTreeRefreshSignal}
            onOpenFile={openWorktreeFile}
          />
        {/if}
      </div>
    </aside>
  {/if}

  <footer class="statusbar" aria-label="Resource status bar">
    <span class="hud-item">Engine: {engineOnline ? 'online' : 'preview'}</span>
    <span class="hud-sep">|</span>
    <span class="hud-item">Sessions: {hud.session_count}</span>
    <span class="hud-sep">|</span>
    <button
      type="button"
      class="hud-btn"
      class:active={showHudDetails}
      onclick={() => (showHudDetails = !showHudDetails)}
      title="Show per-session ring buffer sizes"
    >
      Buffers: {formatMb(hud.total_buffer_bytes)} MiB
    </button>
    <span class="hud-sep">|</span>
    <span class="hud-item" title="Rust core process RSS">
      Engine RSS: {formatMb(hud.process_rss_bytes)} MiB
    </span>
    <span class="hud-sep">|</span>
    <span class="hud-item" title="Total process tree RSS (Rust + WebView + child shells)">
      App RSS: {formatMb(hud.total_tree_rss_bytes || hud.process_rss_bytes)} MiB
    </span>
    <span class="hud-sep">|</span>
    <span class="hud-item">CPU: {hud.process_cpu_percent.toFixed(1)}%</span>
    <div class="hud-spacer"></div>
    <button
      type="button"
      class="hud-btn"
      onclick={() => void openCommandPalette()}
      title="Command Palette"
    >
      {appConfig.keybindings.command_palette} Palette
    </button>
    <button
      type="button"
      class="hud-btn"
      onclick={() => void openSettingsModal()}
      title="Open Settings"
    >
      {appConfig.keybindings.open_settings} Settings
    </button>

    {#if showHudDetails}
      <div class="hud-popover" role="dialog" aria-label="Per-session buffer breakdown">
        <div class="hud-popover-head">
          <strong>Session Buffers ({hud.per_session_buffers.length})</strong>
          <button
            type="button"
            class="banner-dismiss"
            aria-label="Close buffer breakdown"
            onclick={() => (showHudDetails = false)}
          >
            ×
          </button>
        </div>
        {#if hud.per_session_buffers.length === 0}
          <p class="hud-popover-empty">No active PTY sessions.</p>
        {:else}
          <ul class="hud-popover-list">
            {#each hud.per_session_buffers as stat (stat.session_id)}
              <li>
                <span class="hud-stat-title">{stat.title || stat.session_id}</span>
                <span class="hud-stat-size">
                  {Math.round(stat.buffer_bytes / 1024)} / {Math.round(stat.buffer_capacity / 1024)} KiB
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </footer>
</div>

{#if showCreateWt}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-wt-title">
      <form class="modal-form" onsubmit={submitCreateWorktree}>
        <h2 id="create-wt-title">Create Worktree</h2>
        <label class="field">
          <span>New branch name</span>
          <input
            class="modal-input"
            type="text"
            placeholder="feat/agent-task"
            bind:value={newWtBranch}
            required
          />
        </label>
        <label class="field">
          <span>Base branch</span>
          {#if projectBranches.length > 0}
            <select class="modal-input" bind:value={newWtBase}>
              {#each projectBranches as br (br)}
                <option value={br}>{br}</option>
              {/each}
            </select>
          {:else}
            <input class="modal-input" type="text" placeholder="HEAD" bind:value={newWtBase} />
          {/if}
        </label>
        <label class="field">
          <span>Display label (optional)</span>
          <input
            class="modal-input"
            type="text"
            placeholder="Defaults to branch name"
            bind:value={newWtLabel}
          />
        </label>
        <div class="modal-actions">
          <button class="icon-btn" type="button" onclick={() => (showCreateWt = false)}>
            Cancel
          </button>
          <button class="primary-btn" type="submit" disabled={creatingWt || !newWtBranch.trim()}>
            {creatingWt ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if showAgentPromptModal}
  {@const chosenPreset = presets.find((p) => p.id === agentPromptPresetId)}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="launch-agent-title">
      <form
        class="modal-form"
        onsubmit={(ev) => {
          ev.preventDefault();
          void launchAgentInActiveWorktree(agentPromptPresetId, agentPromptText);
        }}
      >
        <h2 id="launch-agent-title">Launch {chosenPreset?.name ?? agentPromptPresetId}</h2>
        <label class="field">
          <span>Initial prompt (optional)</span>
          <textarea
            class="modal-textarea"
            rows="4"
            placeholder="Describe the task for this agent..."
            bind:value={agentPromptText}
          ></textarea>
        </label>
        <div class="modal-actions">
          <button
            class="icon-btn"
            type="button"
            onclick={() => (showAgentPromptModal = false)}
          >
            Cancel
          </button>
          <button class="primary-btn" type="submit" disabled={launchingAgent}>
            {launchingAgent ? 'Launching...' : 'Launch Agent'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if showFanOutModal}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card modal-wide" role="dialog" aria-modal="true" aria-labelledby="fanout-title">
      <form class="modal-form" onsubmit={submitFanOut}>
        <h2 id="fanout-title">Fan-Out to Parallel Worktrees</h2>
        <label class="field">
          <span>Prompt</span>
          <textarea
            class="modal-textarea"
            rows="4"
            placeholder="Send one prompt to multiple agents, each in its own isolated git worktree..."
            bind:value={fanOutPrompt}
            required
          ></textarea>
        </label>
        <div class="field">
          <span>Agents ({fanOutSelectedIds.length} selected)</span>
          <div class="fanout-preset-list">
            {#each presets as preset (preset.id)}
              <label class="fanout-check">
                <input
                  type="checkbox"
                  checked={fanOutSelectedIds.includes(preset.id)}
                  onchange={() => toggleFanOutPreset(preset.id)}
                />
                <span>{preset.name}</span>
              </label>
            {/each}
          </div>
        </div>
        <label class="field">
          <span>Base branch</span>
          {#if fanOutBranches.length > 0}
            <select class="modal-input" bind:value={fanOutBaseBranch}>
              {#each fanOutBranches as br (br)}
                <option value={br}>{br}</option>
              {/each}
            </select>
          {:else}
            <input class="modal-input" type="text" placeholder="HEAD" bind:value={fanOutBaseBranch} />
          {/if}
        </label>
        <div class="modal-actions">
          <button class="icon-btn" type="button" onclick={() => (showFanOutModal = false)}>
            Cancel
          </button>
          <button
            class="primary-btn"
            type="submit"
            disabled={launchingFanOut || !fanOutPrompt.trim() || fanOutSelectedIds.length === 0}
          >
            {launchingFanOut
              ? 'Creating worktrees...'
              : `Launch ${fanOutSelectedIds.length} Agent(s)`}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if toasts.length > 0}
  <div class="toast-stack" aria-live="polite">
    {#each toasts as toast (toast.id)}
      <div class={`toast-card status-${toast.status}`}>
        <div class="toast-main">
          <strong>{toast.title || 'Agent Alert'}</strong>
          <span>{toast.body}</span>
        </div>
        <div class="toast-actions">
          <button
            type="button"
            class="icon-btn"
            onclick={() => {
              void jumpToSession(toast.worktreeId, toast.sessionId);
              toasts = toasts.filter((t) => t.id !== toast.id);
            }}
          >
            Open
          </button>
          <button
            type="button"
            class="banner-dismiss"
            aria-label="Dismiss alert"
            onclick={() => (toasts = toasts.filter((t) => t.id !== toast.id))}
          >
            ×
          </button>
        </div>
      </div>
    {/each}
  </div>
{/if}

{#if pendingForceDeleteWt}
  {@const pending = pendingForceDeleteWt}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="delete-wt-title">
      <h2 id="delete-wt-title">Uncommitted Changes</h2>
      <p class="subtitle">
        Worktree <strong>{pending.worktree.label}</strong> has {pending.changedCount} uncommitted
        change(s). Deleting with force will permanently discard local changes inside this worktree.
      </p>
      <div class="modal-actions">
        <button class="icon-btn" type="button" onclick={() => (pendingForceDeleteWt = null)}>
          Cancel
        </button>
        <button
          class="danger-btn"
          type="button"
          onclick={() => void requestDeleteWorktree(pending.worktree, true)}
        >
          Force Delete
        </button>
      </div>
    </div>
  </div>
{/if}

{#if showPalette}
  <CommandPalette
    items={paletteItems}
    loadingFiles={paletteLoadingFiles}
    onClose={() => (showPalette = false)}
  />
{/if}

{#if showSettings && LazySettingsModal}
  <LazySettingsModal
    config={appConfig}
    {configPath}
    {shells}
    saving={settingsSaving}
    onSave={saveSettings}
    onClose={() => (showSettings = false)}
  />
{/if}

<style>
  :global(html, body, #app) {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: var(--font-size-base);
    overflow: hidden;
  }

  :global(*:focus-visible) {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .workbench {
    display: grid;
    grid-template-columns: var(--sidebar-width) 1fr auto;
    grid-template-rows: 1fr var(--statusbar-height);
    width: 100%;
    height: 100%;
  }

  .sidebar {
    grid-row: 1;
    grid-column: 1;
    background: var(--bg-sidebar);
    border-right: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .workspace {
    grid-row: 1;
    grid-column: 2;
    background: var(--bg-canvas);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .inspector {
    grid-row: 1;
    grid-column: 3;
    width: var(--inspector-width);
    background: var(--bg-sidebar);
    border-left: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .statusbar {
    position: relative;
    grid-row: 2;
    grid-column: 1 / -1;
    background: var(--bg-surface);
    border-top: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .hud-spacer {
    flex: 1;
  }

  .hud-btn {
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    padding: 1px 6px;
    cursor: pointer;
  }

  .hud-btn:hover,
  .hud-btn.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-color: var(--border-subtle);
  }

  .hud-popover {
    position: absolute;
    bottom: calc(var(--statusbar-height) + 6px);
    left: var(--space-3);
    z-index: 45;
    width: min(360px, 90vw);
    max-height: 260px;
    overflow: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-floating);
    padding: var(--space-2);
  }

  .hud-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
    color: var(--text-primary);
  }

  .hud-popover-empty {
    margin: 4px 0;
    color: var(--text-muted);
  }

  .hud-popover-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .hud-popover-list li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 4px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .hud-stat-title {
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hud-stat-size {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .pane-header,
  .tabbar {
    height: var(--tabbar-height);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    flex-shrink: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: 600;
    color: var(--text-primary);
  }

  .brand-mark {
    width: 18px;
    height: 18px;
  }

  .section-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .section-spaced {
    margin-top: var(--space-3);
  }

  .inline-actions {
    display: flex;
    gap: 4px;
  }

  .section-label {
    margin: 0;
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-muted);
    font-weight: 600;
  }

  .sidebar-body {
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
    min-height: 0;
  }

  .path-form,
  .rename-form {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .compact-input {
    flex: 1;
    min-width: 0;
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 3px 6px;
    font-size: var(--text-xs);
    font-family: var(--font-mono);
  }

  .item-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .item-row {
    display: flex;
    align-items: center;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
  }

  .item-row:hover,
  .wt-card:hover {
    background: var(--bg-hover);
  }

  .item-row.active,
  .wt-card.active {
    background: var(--bg-active);
    border-color: var(--border-subtle);
  }

  .item-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    padding: 5px 8px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .item-row.active .item-main {
    color: var(--text-primary);
    font-weight: 500;
  }

  .item-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-action {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px 5px;
    font-size: var(--text-xs);
    border-radius: var(--radius-sm);
  }

  .item-action:hover {
    color: var(--text-primary);
    background: var(--bg-elevated);
  }

  .wt-card {
    padding: 5px 7px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .wt-top {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .wt-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .wt-card.active .wt-select {
    color: var(--text-primary);
    font-weight: 500;
  }

  .wt-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .wt-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 13px;
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
  }

  .wt-branch {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wt-sync {
    color: var(--accent);
  }

  .wt-dirty {
    color: var(--git-modified);
  }

  .badge-count {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-secondary);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-pill);
    padding: 0 5px;
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-pill);
    background: var(--accent);
    flex-shrink: 0;
  }

  .status-dot.dirty {
    background: var(--git-modified);
  }

  .status-dot.exited {
    background: var(--status-idle);
  }

  .empty-hint {
    font-size: var(--text-sm);
    color: var(--text-muted);
    line-height: var(--line-height-base);
  }

  .active-wt-pill {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--accent);
    background: var(--accent-muted);
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tabs-scroll {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
  }

  .tab {
    display: flex;
    align-items: center;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    max-width: 190px;
  }

  .tab.active {
    background: var(--bg-active);
    border-color: var(--border-subtle);
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .tab-select {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px 4px 8px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    cursor: pointer;
    min-width: 0;
  }

  .tab.active .tab-select {
    color: var(--text-primary);
  }

  .tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tab-pane-count {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
    background: var(--bg-elevated);
    border-radius: var(--radius-sm);
    padding: 0 4px;
  }

  .tab-close {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px 6px 2px 2px;
    font-size: var(--text-sm);
    line-height: 1;
  }

  .tab-close:hover {
    color: var(--text-primary);
  }

  .tabbar-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .zoom-pill {
    background: var(--accent-muted);
    color: var(--accent);
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .shell-select {
    background: var(--bg-elevated);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 2px 6px;
    font-size: var(--text-xs);
    font-family: var(--font-sans);
  }

  .icon-btn {
    background: transparent;
    color: var(--text-secondary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .icon-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .primary-btn {
    background: var(--accent);
    color: var(--text-inverse);
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 12px;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .primary-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .danger-btn {
    background: var(--status-error);
    color: #ffffff;
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 12px;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .terminal-viewport {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: color-mix(in srgb, var(--status-error) 18%, var(--bg-surface));
    border-bottom: 1px solid var(--status-error);
    color: var(--text-primary);
    padding: 4px 12px;
    font-size: var(--text-xs);
  }

  .banner-dismiss {
    background: transparent;
    border: none;
    color: var(--text-primary);
    cursor: pointer;
    font-size: var(--text-sm);
  }

  .stage {
    flex: 1;
    display: grid;
    place-items: center;
    padding: var(--space-6);
    background: var(--bg-terminal);
  }

  .hero-card {
    max-width: 480px;
    padding: var(--space-5);
    background: var(--bg-surface);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-lg);
  }

  h1,
  h2 {
    margin: 0 0 var(--space-2);
    font-size: var(--text-lg);
  }

  .subtitle {
    margin: 0 0 var(--space-4);
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }

  .meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
  }

  .meta-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-2);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }

  .meta-label {
    font-size: var(--text-2xs);
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .meta-value {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }

  kbd {
    background: var(--bg-canvas);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 1px 4px;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .hud-sep {
    color: var(--border-strong);
  }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgba(0, 0, 0, 0.55);
    display: grid;
    place-items: center;
  }

  .modal-card {
    width: min(420px, 92vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    box-shadow: var(--shadow-floating);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .modal-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .modal-input {
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    font-size: var(--text-sm);
    font-family: var(--font-mono);
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }

  .modal-card.modal-wide {
    width: min(500px, 94vw);
  }

  .modal-textarea {
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 8px;
    font-size: var(--text-sm);
    font-family: var(--font-mono);
    resize: vertical;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .icon-btn.muted-active {
    color: var(--status-needs-input);
    border-color: color-mix(in srgb, var(--status-needs-input) 50%, transparent);
  }

  .wt-card.attention {
    border-color: color-mix(in srgb, var(--status-needs-input) 55%, transparent);
  }

  .wt-agent-badge {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    padding: 0 5px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    background: var(--bg-elevated);
  }

  .wt-agent-badge.status-working,
  .wt-agent-chip.status-working {
    color: var(--status-working);
    border-color: color-mix(in srgb, var(--status-working) 45%, transparent);
  }

  .wt-agent-badge.status-needs-input,
  .wt-agent-chip.status-needs-input {
    color: var(--status-needs-input);
    border-color: color-mix(in srgb, var(--status-needs-input) 60%, transparent);
  }

  .wt-agent-badge.status-done,
  .wt-agent-chip.status-done {
    color: var(--status-done);
    border-color: color-mix(in srgb, var(--status-done) 50%, transparent);
  }

  .wt-agent-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-left: 13px;
    margin-top: 2px;
  }

  .wt-agent-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    cursor: pointer;
  }

  .chip-dot {
    width: 5px;
    height: 5px;
    border-radius: var(--radius-pill);
    background: currentColor;
  }

  .accent-pill-btn {
    background: var(--accent-muted);
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-radius: var(--radius-sm);
    padding: 2px 7px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .accent-pill-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .preset-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }

  .preset-item {
    display: flex;
    align-items: stretch;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .preset-launch {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 4px 6px;
    font-size: var(--text-xs);
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .preset-launch:hover:not(:disabled),
  .preset-prompt-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .preset-prompt-btn {
    background: transparent;
    border: none;
    border-left: 1px solid var(--border-subtle);
    color: var(--text-muted);
    padding: 0 5px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .preset-launch:disabled,
  .preset-prompt-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .fanout-tab-group {
    display: inline-flex;
    align-items: center;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    flex-shrink: 0;
  }

  .fanout-tab-group.active {
    border-color: var(--accent);
    background: var(--accent-muted);
  }

  .fanout-tab-btn {
    background: transparent;
    border: none;
    color: var(--accent);
    padding: 3px 7px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .fanout-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    font-family: var(--font-mono);
  }

  .fanout-banner-label {
    color: var(--accent);
    font-weight: 600;
    flex-shrink: 0;
  }

  .fanout-banner-prompt {
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fanout-preset-list {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .fanout-check {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .toast-stack {
    position: fixed;
    right: 14px;
    bottom: 36px;
    z-index: 45;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(340px, 90vw);
  }

  .toast-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-floating);
    font-size: var(--text-xs);
  }

  .toast-card.status-needs-input {
    border-left-color: var(--status-needs-input);
  }

  .toast-card.status-done {
    border-left-color: var(--status-done);
  }

  .toast-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .toast-main strong {
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .toast-main span {
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .toast-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .icon-btn.inspector-active {
    background: var(--accent-muted);
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .inspector-tabs {
    display: inline-flex;
    gap: 4px;
  }

  .seg-tab {
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 2px 8px;
    cursor: pointer;
  }

  .seg-tab.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-color: var(--border-subtle);
  }
</style>
