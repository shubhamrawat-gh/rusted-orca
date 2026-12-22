import { create } from 'zustand';
import { toast } from 'sonner';
import { engineClient } from '../engine/client';
import {
  attachCreatedSessionTab,
  buildBalancedSplitTree,
  closePane,
  collectPaneRects,
  collectSessionIds,
  createSinglePaneTab,
  findSpatialNeighbor,
  nextLayoutId,
  reconcileLayoutWithSessions,
  splitPane,
  updateSplitRatio,
  type NavDirection,
  type SplitDirection,
  type SplitNode,
  type WorkspaceTab,
  type WorktreeLayout
} from '../lib/layout';
import type {
  AgentCatalogStatus,
  AgentPreset,
  AgentStatus,
  AppConfig,
  FileDiff,
  FileDocument,
  FileLock,
  GitFileChange,
  GitWorktreeDetails,
  HudSnapshot,
  LaunchMode,
  ProjectInfo,
  ShellOption,
  TerminalDiagnostics,
  TerminalSessionInfo,
  WorktreeInfo
} from '../lib/types';

export type ActiveModal =
  | 'none'
  | 'command-palette'
  | 'quick-open'
  | 'add-repo'
  | 'create-worktree'
  | 'agent-prompt'
  | 'terminal-diagnostics'
  | 'fan-out'
  | 'force-delete'
  | 'discard-file';

export interface LaunchAgentOptions {
  worktreeId?: string;
  onSession?: (session: TerminalSessionInfo) => void;
  presetId: string;
  prompt?: string | null;
  resume?: boolean;
  yolo?: boolean;
  launchMode?: LaunchMode | null;
  splitTargetPaneId?: string | null;
  splitDirection?: SplitDirection;
}

export interface SessionLaunchMeta {
  kind: 'agent' | 'shell';
  presetId?: string;
  prompt?: string | null;
  resume?: boolean;
  yolo?: boolean;
  launchMode?: LaunchMode | null;
  shellId?: string | null;
}

export type CenterMode = 'terminals' | 'editor' | 'diff' | 'chat';
export type InspectorTab = 'git' | 'files' | 'locks' | 'hub';

export interface FanOutWorkspaceView {
  id: string;
  prompt: string;
  root: SplitNode;
  focusedPaneId: string;
  zoomedPaneId: string | null;
}

const DEFAULT_CONFIG: AppConfig = {
  theme: 'dark',
  font_family: "'SF Mono', 'Cascadia Code', Consolas, monospace",
  font_size: 14,
  scrollback_cap_bytes: 4 * 1024 * 1024,
  notifications_muted: false,
  default_shell: null,
  terminal_right_click_action: 'menu',
  terminal_copy_on_select: false,
  terminal_confirm_multiline_paste: true,
  keybindings: {
    command_palette: 'Mod+K',
    new_tab: 'Mod+T',
    close_pane: 'Mod+W',
    split_right: 'Mod+Shift+D',
    split_down: 'Alt+Shift+D',
    zoom_pane: 'Mod+Shift+Enter',
    open_settings: 'Mod+,',
    toggle_git: 'Mod+Shift+G',
    toggle_files: 'Mod+Shift+E',
    dictation: 'Alt+Space'
  },
  agent_presets: [],
  agents: {
    default_surface: 'terminal',
    default_agent: 'auto',
    disabled_agents: [],
    permission_default: 'ask',
    permission_overrides: {},
    cmd_overrides: {},
    default_args: {},
    default_env: {},
    status_hooks_enabled: true,
    check_cli_updates: true,
    claude_subagent_navigation: true,
    workspace_trust_enabled: true,
    codex_share_history: false,
    codex_terminal_isolation: true,
    codex_shared_server_warning: true,
    auto_generate_tab_titles: true,
    delete_agent_history_with_workspace: false,
    computer_awake_mode: 'off',
    prompt_cache_timer_enabled: false,
    prompt_cache_ttl_ms: 300_000,
    local_runtime: 'windows-host',
    wsl_distro: null
  },
  accounts: {
    automatic_switching: false,
    local_runtime: 'auto',
    wsl_distro: null,
    provider_order: {},
    active_managed_ids: {},
    managed_display_names: {},
    claude_usage_polling: true,
    claude_switch_running_sessions: 'ask',
    minimax_endpoint: 'overseas',
    minimax_group_id: '',
    minimax_usage_models: '',
    opencode_workspace_id: '',
    zcode_plan_site: 'zai'
  },
  orchestration: {
    nested_worker_max_depth: 4,
    worker_auto_release_enabled: true,
    coordinator_approvals_enabled: false
  },
  voice: {
    enabled: false,
    mode: 'auto',
    model_source: 'local',
    stt_model: 'parakeet-tdt-0.6b-v3-int8',
    dictation_language: 'auto',
    microphone_device_id: null,
    microphone_device_label: null,
    stop_after_silence_seconds: 60,
    remove_filler_words: true,
    dictation_repo_name_hint: true,
    dictation_terms: [],
    ai_cleanup: false,
    ai_cleanup_agent: 'claude',
    ai_cleanup_consent_agent: null,
    ai_cleanup_instructions: '',
    dictation_correction_word: 'scratch that',
    speech_gpu: 'auto',
    unload_model_after_minutes: 15,
    openai_compatible_base_url: '',
    openai_compatible_model: ''
  },
  onboarding: {
    completed_steps: [],
    dismissed_sidebar_prompt: false,
    workspace_setup_script: ''
  }
};

interface PersistedUiPrefs {
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightSidebarOpen: boolean;
  rightSidebarWidth: number;
  inspectorTab: InspectorTab;
}

function loadUiPrefs(): PersistedUiPrefs {
  try {
    const raw = localStorage.getItem('keel.ui.prefs.v1');
    if (raw) {
      const p = JSON.parse(raw) as Partial<PersistedUiPrefs>;
      return {
        sidebarOpen: p.sidebarOpen ?? true,
        sidebarWidth: Math.min(500, Math.max(220, p.sidebarWidth ?? 270)),
        rightSidebarOpen: p.rightSidebarOpen ?? true,
        rightSidebarWidth: Math.min(640, Math.max(220, p.rightSidebarWidth ?? 340)),
        inspectorTab: p.inspectorTab === 'hub' || p.inspectorTab === 'locks' || p.inspectorTab === 'git' ? p.inspectorTab : 'files'
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    sidebarOpen: true,
    sidebarWidth: 270,
    rightSidebarOpen: true,
    rightSidebarWidth: 340,
    inspectorTab: 'files'
  };
}

function saveUiPrefs(prefs: PersistedUiPrefs): void {
  try {
    localStorage.setItem('keel.ui.prefs.v1', JSON.stringify(prefs));
  } catch {
    // Ignore storage write errors
  }
}

function applyThemeToDocument(theme: 'dark' | 'light'): void {
  const root = document.documentElement;
  root.classList.add('theme-transition-disabled');
  root.dataset.theme = theme;
  if (theme === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      root.classList.remove('theme-transition-disabled');
    });
  });
}

const layoutSaveTimers = new Map<string, number>();
let savedLayoutJsonByWorktree: Record<string, string> = {};
const installingSessions = new Map<string, { presetId: string; name: string }>();

function scheduleLayoutPersist(wtKey: string, layout: WorktreeLayout, immediate = false): void {
  const json = JSON.stringify(layout);
  savedLayoutJsonByWorktree[wtKey] = json;
  const prev = layoutSaveTimers.get(wtKey);
  if (prev !== undefined) {
    window.clearTimeout(prev);
    layoutSaveTimers.delete(wtKey);
  }
  const write = () => {
    void engineClient.saveWorktreeLayout(wtKey, json).catch(() => {});
  };
  if (immediate) {
    write();
  } else {
    const timer = window.setTimeout(() => {
      layoutSaveTimers.delete(wtKey);
      write();
    }, 150);
    layoutSaveTimers.set(wtKey, timer);
  }
}

export interface AppState {
  bootstrapped: boolean;
  engineOnline: boolean;
  appName: string;
  configPath: string | null;
  config: AppConfig;
  shells: ShellOption[];
  presets: AgentPreset[];
  agentCatalog: AgentCatalogStatus[];
  selectedShellId: string;
  projects: ProjectInfo[];
  worktrees: WorktreeInfo[];
  sessions: TerminalSessionInfo[];
  layoutsByWorktree: Record<string, WorktreeLayout>;
  hud: HudSnapshot;

  activeProjectId: string | null;
  activeWorktreeId: string | null;
  worktreeHistory: string[];
  worktreeHistoryIdx: number;
  unreadWorktreeIds: Set<string>;
  collapsedProjectIds: Set<string>;

  activeView: 'terminal' | 'settings';
  settingsActiveSection: string;
  centerMode: CenterMode;
  chats: { seed?: import('../engine/hub').Transcript; native?: boolean; id: string; workspace: string; title: string; running: boolean }[];
  activeChat: string | null;
  openChat: (id?: string, native?: boolean) => void;
  closeChat: (id: string) => void;
  sidebarOpen: boolean;
  sidebarWidth: number;
  rightSidebarOpen: boolean;
  rightSidebarWidth: number;
  inspectorTab: InspectorTab;

  activeModal: ActiveModal;
  modalAgentPresetId: string;
  pendingDeleteWorktree: { worktree: WorktreeInfo; changedCount: number } | null;
  pendingDiscardChange: { change: GitFileChange; isUntracked: boolean } | null;
  focusFlashPaneId: string | null;
  renamingWorktreeId: string | null;
  diagnosticsSessionId: string | null;
  diagnosticsBySession: Record<string, TerminalDiagnostics>;
  terminalRendererBySession: Record<string, 'webgl' | 'dom'>;
  mouseReportingBySession: Record<string, boolean>;
  measuredPaneSizeBySession: Record<string, { cols: number; rows: number }>;
  launchMetaBySession: Record<string, SessionLaunchMeta>;

  gitDetails: GitWorktreeDetails | null;
  gitBusy: boolean;
  activeDiff: FileDiff | null;
  activeDiffUntracked: boolean;
  activeFileDoc: FileDocument | null;
  activeEditorTargetLine: number | null;
  fileSaving: boolean;
  fileTreeRefreshSignal: number;

  fanOutView: FanOutWorkspaceView | null;
  showFanOutActive: boolean;
  lastError: string | null;

  // Actions
  bootstrap: () => Promise<void>;
  refreshHud: () => Promise<void>;
  refreshAgentCatalog: () => Promise<void>;
  setLastError: (err: string | null) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setRightSidebarOpen: (open: boolean) => void;
  toggleRightSidebar: (tab?: InspectorTab) => void;
  setRightSidebarWidth: (width: number) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  toggleProjectCollapsed: (projectId: string) => void;

  openModal: (modal: ActiveModal, presetId?: string) => void;
  closeModal: () => void;
  openSettings: (section?: string) => void;
  closeSettings: () => void;
  setSettingsSection: (section: string) => void;
  setCenterMode: (mode: CenterMode) => void;
  setRenamingWorktreeId: (id: string | null) => void;

  selectWorktree: (worktreeId: string, recordHistory?: boolean) => Promise<void>;
  goBackWorktree: () => void;
  goForwardWorktree: () => void;
  addProjectFromPicker: () => Promise<void>;
  addProjectPath: (path: string) => Promise<void>;
  removeProject: (projectId: string) => Promise<void>;
  createWorktree: (projectId: string, branch: string, baseRef: string | null, label: string | null) => Promise<void>;
  renameWorktree: (worktreeId: string, label: string) => Promise<void>;
  deleteWorktree: (worktreeId: string, force?: boolean) => Promise<void>;

  spawnNewTab: (shellId?: string | null) => Promise<void>;
  triggerAgentPreset: (
    presetId: string,
    opts?: {
      openPromptModal?: boolean;
      splitTargetPaneId?: string | null;
      splitDirection?: SplitDirection;
      resume?: boolean;
      yolo?: boolean;
    }
  ) => void;
  installAgentCli: (presetId: string) => Promise<void>;
  launchAgent: (
    presetIdOrOpts: string | LaunchAgentOptions,
    prompt?: string | null
  ) => Promise<void>;
  retryFailedSession: (sessionId: string, opts?: { clearCodexSlot?: boolean }) => Promise<void>;
  openPlainShellFromFailure: (sessionId: string) => Promise<void>;
  openTerminalDiagnostics: (sessionId?: string | null) => Promise<void>;
  setTerminalRenderer: (sessionId: string, renderer: 'webgl' | 'dom') => void;
  setSessionMouseReporting: (sessionId: string, active: boolean) => void;
  setMeasuredPaneSize: (sessionId: string, cols: number, rows: number) => void;
  fanOutAgents: (projectId: string, presetIds: string[], prompt: string, baseRef: string | null) => Promise<void>;
  setShowFanOutActive: (active: boolean) => void;
  splitPaneInActiveTab: (targetPaneId: string, direction: SplitDirection) => Promise<void>;
  closeTargetPane: (paneId: string) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  selectTab: (tabId: string) => void;
  renameTab: (tabId: string, title: string) => void;
  reorderTabs: (sourceId: string, targetId: string) => void;
  focusPane: (paneId: string) => void;
  updateSplit: (splitId: string, ratio: number, commit: boolean) => void;
  toggleZoom: (paneId?: string) => void;
  focusSpatialPane: (dir: NavDirection) => void;
  cycleFocusPane: (delta: number) => void;
  cycleTab: (delta: number) => void;
  jumpToSession: (worktreeId: string, sessionId: string) => void;
  updateSessionTitle: (sessionId: string, title: string) => void;

  toggleTheme: () => void;
  toggleNotificationsMuted: () => Promise<void>;
  saveConfig: (next: AppConfig) => Promise<void>;

  refreshGitDetails: (worktreeId?: string) => Promise<void>;
  openFileDiff: (change: GitFileChange, staged: boolean) => Promise<void>;
  stageFile: (relPath: string) => Promise<void>;
  unstageFile: (relPath: string) => Promise<void>;
  requestDiscardFile: (change: GitFileChange) => void;
  confirmDiscardFile: () => Promise<void>;
  stageHunk: (patch: string) => Promise<void>;
  unstageHunk: (patch: string) => Promise<void>;
  discardHunk: (patch: string) => Promise<void>;
  commitStaged: (message: string) => Promise<void>;

  openWorktreeFile: (relPath: string, line?: number | null) => Promise<void>;
  fileLocks: FileLock[];
  refreshFileLocks: () => Promise<void>;
  saveWorktreeFile: (relPath: string, content: string) => Promise<boolean>;
}

const initialPrefs = loadUiPrefs();

export const useAppStore = create<AppState>((set, get) => {
  let lockRequest = 0;
  const persistPrefs = (patch: Partial<PersistedUiPrefs>) => {
    const s = get();
    saveUiPrefs({
      sidebarOpen: patch.sidebarOpen ?? s.sidebarOpen,
      sidebarWidth: patch.sidebarWidth ?? s.sidebarWidth,
      rightSidebarOpen: patch.rightSidebarOpen ?? s.rightSidebarOpen,
      rightSidebarWidth: patch.rightSidebarWidth ?? s.rightSidebarWidth,
      inspectorTab: patch.inspectorTab ?? s.inspectorTab
    });
  };

  const syncLayout = (wtKey: string, allSessions: TerminalSessionInfo[]): WorktreeLayout => {
    const wtSessions = allSessions.filter((s) => s.worktree_id === wtKey);
    const existing = get().layoutsByWorktree[wtKey];
    const raw = existing ? JSON.stringify(existing) : savedLayoutJsonByWorktree[wtKey];
    const reconciled = reconcileLayoutWithSessions(raw, wtSessions);
    set((state) => ({
      layoutsByWorktree: { ...state.layoutsByWorktree, [wtKey]: reconciled }
    }));
    return reconciled;
  };

  const setLayout = (wtKey: string, next: WorktreeLayout, immediate = true) => {
    set((state) => ({
      layoutsByWorktree: { ...state.layoutsByWorktree, [wtKey]: next }
    }));
    scheduleLayoutPersist(wtKey, next, immediate);
  };

  const appendSessionTab = (
    wtKey: string,
    created: TerminalSessionInfo,
    fallbackTitle: string,
    extraState?: Partial<AppState>
  ) => {
    const latest = get();
    const sessions = latest.sessions.some((s) => s.id === created.id)
      ? latest.sessions
      : [...latest.sessions, created];
    const layout = syncLayout(wtKey, sessions);
    const nextLayout = attachCreatedSessionTab(layout, created, fallbackTitle);
    set({
      sessions,
      activeView: 'terminal',
      centerMode: 'terminals',
      showFanOutActive: false,
      ...extraState
    });
    setLayout(wtKey, nextLayout);
  };

  return {
    bootstrapped: false,
    engineOnline: false,
    appName: 'Keel',
    configPath: null,
    config: DEFAULT_CONFIG,
    shells: [],
    presets: [],
    agentCatalog: [],
    selectedShellId: '',
    projects: [],
    worktrees: [],
    sessions: [],
    layoutsByWorktree: {},
    hud: {
      process_rss_bytes: 0,
      total_tree_rss_bytes: 0,
      process_cpu_percent: 0,
      session_count: 0,
      total_buffer_bytes: 0,
      per_session_buffers: []
    },

    activeProjectId: null,
    activeWorktreeId: null,
    worktreeHistory: [],
    worktreeHistoryIdx: -1,
    unreadWorktreeIds: new Set(),
    collapsedProjectIds: new Set(),

    activeView: 'terminal',
    settingsActiveSection: 'appearance',
    centerMode: 'terminals',
    chats: [],
    activeChat: null,
    openChat: (id, native = false) => {
      const workspace = get().activeWorktreeId ?? 'default';
      const chat = { id: crypto.randomUUID(), workspace, native, title: native ? 'Codex' : 'Keel Chat', running: false };
      set(s => ({
        chats: id ? s.chats : [...s.chats, chat],
        activeChat: id ?? chat.id, centerMode: 'chat', showFanOutActive: false
      }));
    },
    closeChat: (id) => set(s => {
      const chats = s.chats.filter(c => c.id !== id);
      if (s.activeChat !== id) return { chats };
      const next = chats.filter(c => c.workspace === (s.activeWorktreeId ?? 'default')).at(-1);
      return { chats, activeChat: next?.id ?? null,
        centerMode: !next && s.centerMode === 'chat' ? 'terminals' : s.centerMode };
    }),
    sidebarOpen: initialPrefs.sidebarOpen,
    sidebarWidth: initialPrefs.sidebarWidth,
    rightSidebarOpen: initialPrefs.rightSidebarOpen,
    rightSidebarWidth: initialPrefs.rightSidebarWidth,
    inspectorTab: initialPrefs.inspectorTab,

    activeModal: 'none',
    modalAgentPresetId: 'claude',
    pendingDeleteWorktree: null,
    pendingDiscardChange: null,
    focusFlashPaneId: null,
    renamingWorktreeId: null,
    diagnosticsSessionId: null,
    diagnosticsBySession: {},
    terminalRendererBySession: {},
    mouseReportingBySession: {},
    measuredPaneSizeBySession: {},
    launchMetaBySession: {},

    gitDetails: null,
    gitBusy: false,
    activeDiff: null,
    activeDiffUntracked: false,
    activeFileDoc: null,
    activeEditorTargetLine: null,
    fileSaving: false,
    fileTreeRefreshSignal: 0,

    fanOutView: null,
    showFanOutActive: false,
    lastError: null,

    bootstrap: async () => {
      try {
        const boot = await engineClient.getBootstrap();
        applyThemeToDocument(boot.config.theme);
        savedLayoutJsonByWorktree = { ...boot.layouts };
        const firstProj = boot.projects[0]?.id ?? null;
        const firstWt =
          (firstProj ? boot.worktrees.find((w) => w.project_id === firstProj)?.id : null) ??
          boot.worktrees[0]?.id ??
          null;

        const nextLayouts: Record<string, WorktreeLayout> = {};
        for (const wt of boot.worktrees) {
          const wtSessions = boot.sessions.filter((s) => s.worktree_id === wt.id);
          nextLayouts[wt.id] = reconcileLayoutWithSessions(boot.layouts[wt.id], wtSessions);
        }

        const defaultShell =
          boot.config.default_shell ?? boot.shells.find((s) => s.is_default)?.id ?? boot.shells[0]?.id ?? '';

        set({
          bootstrapped: true,
          engineOnline: true,
          appName: boot.app_name,
          configPath: boot.config_path,
          config: boot.config,
          shells: boot.shells,
          presets: boot.presets,
          selectedShellId: defaultShell,
          projects: boot.projects,
          worktrees: boot.worktrees,
          sessions: boot.sessions,
          layoutsByWorktree: nextLayouts,
          hud: boot.hud,
          activeProjectId: firstProj,
          activeWorktreeId: firstWt,
          worktreeHistory: firstWt ? [firstWt] : [],
          worktreeHistoryIdx: firstWt ? 0 : -1
        });

        if (firstWt) {
          void engineClient.watchWorktree(firstWt).catch(() => {});
          void get().refreshGitDetails(firstWt);
        }
        void get().refreshAgentCatalog();
      } catch (err) {
        set({
          bootstrapped: true,
          engineOnline: false,
          lastError: err instanceof Error ? err.message : String(err)
        });
      }
    },

    refreshHud: async () => {
      try {
        const hud = await engineClient.getHudSnapshot();
        set({ hud, engineOnline: true });
      } catch {
        // Ignore transient HUD read errors
      }
    },

    refreshAgentCatalog: async () => {
      try {
        const res = await engineClient.detectAgentCatalog();
        set({ agentCatalog: res.catalog });
      } catch {
        // Ignore catalog probe errors when previewing offline
      }
    },

    setLastError: (err) => set({ lastError: err }),

    setSidebarOpen: (open) => {
      set({ sidebarOpen: open });
      persistPrefs({ sidebarOpen: open });
    },

    toggleSidebar: () => {
      const next = !get().sidebarOpen;
      set({ sidebarOpen: next });
      persistPrefs({ sidebarOpen: next });
    },

    setSidebarWidth: (width) => {
      const clamped = Math.min(500, Math.max(220, Math.round(width)));
      set({ sidebarWidth: clamped });
      persistPrefs({ sidebarWidth: clamped });
    },

    setRightSidebarOpen: (open) => {
      set({ rightSidebarOpen: open });
      persistPrefs({ rightSidebarOpen: open });
    },

    toggleRightSidebar: (tab) => {
      const state = get();
      if (tab) {
        if (state.rightSidebarOpen && state.inspectorTab === tab) {
          set({ rightSidebarOpen: false });
          persistPrefs({ rightSidebarOpen: false });
        } else {
          set({ rightSidebarOpen: true, inspectorTab: tab });
          persistPrefs({ rightSidebarOpen: true, inspectorTab: tab });
          if (tab === 'git' && state.activeWorktreeId) {
            void get().refreshGitDetails(state.activeWorktreeId);
          }
        }
        return;
      }
      const next = !state.rightSidebarOpen;
      set({ rightSidebarOpen: next });
      persistPrefs({ rightSidebarOpen: next });
    },

    setRightSidebarWidth: (width) => {
      const clamped = Math.min(640, Math.max(220, Math.round(width)));
      set({ rightSidebarWidth: clamped });
      persistPrefs({ rightSidebarWidth: clamped });
    },

    setInspectorTab: (tab) => {
      set({ inspectorTab: tab, rightSidebarOpen: true });
      persistPrefs({ inspectorTab: tab, rightSidebarOpen: true });
      if (tab === 'git' && get().activeWorktreeId) {
        void get().refreshGitDetails();
      }
    },

    toggleProjectCollapsed: (projectId) => {
      const next = new Set(get().collapsedProjectIds);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      set({ collapsedProjectIds: next });
    },

    openModal: (modal, presetId) =>
      set((state) => ({
        activeModal: modal,
        modalAgentPresetId: presetId ?? state.modalAgentPresetId
      })),

    closeModal: () =>
      set({
        activeModal: 'none',
        pendingDeleteWorktree: null,
        pendingDiscardChange: null
      }),

    openSettings: (section) =>
      set((state) => ({
        activeView: 'settings',
        activeModal: 'none',
        settingsActiveSection: section ?? state.settingsActiveSection
      })),

    closeSettings: () => set({ activeView: 'terminal' }),

    setSettingsSection: (section) => set({ settingsActiveSection: section }),

    setCenterMode: (mode) => set({ centerMode: mode }),

    setRenamingWorktreeId: (id) => set({ renamingWorktreeId: id }),

    selectWorktree: async (worktreeId, recordHistory = true) => {
      const state = get();
      const wt = state.worktrees.find((w) => w.id === worktreeId);
      if (!wt) return;
      const unread = new Set(state.unreadWorktreeIds);
      unread.delete(worktreeId);

      let history = state.worktreeHistory;
      let idx = state.worktreeHistoryIdx;
      if (recordHistory && history[idx] !== worktreeId) {
        history = [...history.slice(0, idx + 1), worktreeId].slice(-30);
        idx = history.length - 1;
      }

      set({
        activeProjectId: wt.project_id,
        activeWorktreeId: worktreeId,
        activeView: 'terminal',
        centerMode: 'terminals',
        showFanOutActive: false,
        unreadWorktreeIds: unread,
        worktreeHistory: history,
        worktreeHistoryIdx: idx,
        activeDiff: null,
        activeFileDoc: null
      });

      syncLayout(worktreeId, state.sessions);
      void engineClient.watchWorktree(worktreeId).catch(() => {});
      void get().refreshGitDetails(worktreeId);
    },

    goBackWorktree: () => {
      const { worktreeHistory, worktreeHistoryIdx } = get();
      if (worktreeHistoryIdx <= 0) return;
      const prevId = worktreeHistory[worktreeHistoryIdx - 1];
      set({ worktreeHistoryIdx: worktreeHistoryIdx - 1 });
      void get().selectWorktree(prevId, false);
    },

    goForwardWorktree: () => {
      const { worktreeHistory, worktreeHistoryIdx } = get();
      if (worktreeHistoryIdx >= worktreeHistory.length - 1) return;
      const nextId = worktreeHistory[worktreeHistoryIdx + 1];
      set({ worktreeHistoryIdx: worktreeHistoryIdx + 1 });
      void get().selectWorktree(nextId, false);
    },

    addProjectFromPicker: async () => {
      try {
        const picked = await engineClient.pickProjectFolder();
        if (picked) {
          await get().addProjectPath(picked);
        } else if (!engineClient.pickProjectFolder) {
          get().openModal('add-repo');
        } else {
          // If browser preview returns null, fall back to path dialog
          const isTauri = '__TAURI_INTERNALS__' in window;
          if (!isTauri) get().openModal('add-repo');
        }
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    addProjectPath: async (path) => {
      try {
        const proj = await engineClient.addProject(path);
        const [projects, worktrees] = await Promise.all([
          engineClient.listProjects(),
          engineClient.listWorktrees(null)
        ]);
        const wt = worktrees.find((w) => w.project_id === proj.id);
        set({
          projects,
          worktrees,
          activeProjectId: proj.id,
          activeModal: 'none',
          lastError: null
        });
        if (wt) {
          await get().selectWorktree(wt.id);
        }
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    removeProject: async (projectId) => {
      try {
        await engineClient.removeProject(projectId);
        const projects = await engineClient.listProjects();
        const worktrees = await engineClient.listWorktrees(null);
        const nextProj = projects[0]?.id ?? null;
        const nextWt = nextProj ? worktrees.find((w) => w.project_id === nextProj)?.id ?? null : null;
        set({
          projects,
          worktrees,
          activeProjectId: nextProj,
          activeWorktreeId: nextWt,
          lastError: null
        });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    createWorktree: async (projectId, branch, baseRef, label) => {
      try {
        const created = await engineClient.createWorktree({
          projectId,
          branch,
          baseRef,
          label
        });
        const worktrees = await engineClient.listWorktrees(null);
        set({ worktrees, activeModal: 'none', lastError: null });
        await get().selectWorktree(created.id);
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    renameWorktree: async (worktreeId, label) => {
      try {
        const updated = await engineClient.renameWorktree(worktreeId, label);
        set((state) => ({
          worktrees: state.worktrees.map((w) => (w.id === updated.id ? updated : w)),
          renamingWorktreeId: null,
          lastError: null
        }));
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    deleteWorktree: async (worktreeId, force = false) => {
      const wt = get().worktrees.find((w) => w.id === worktreeId);
      if (!wt) return;
      try {
        await engineClient.deleteWorktree(worktreeId, force);
        const worktrees = await engineClient.listWorktrees(null);
        const sessions = await engineClient.listTerminals(null);
        const remaining = worktrees.filter((w) => w.project_id === wt.project_id);
        const nextWt =
          get().activeWorktreeId === worktreeId
            ? remaining[0]?.id ?? worktrees[0]?.id ?? null
            : get().activeWorktreeId;
        set({
          worktrees,
          sessions,
          activeWorktreeId: nextWt,
          activeModal: 'none',
          pendingDeleteWorktree: null,
          lastError: null
        });
        if (nextWt) {
          syncLayout(nextWt, sessions);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith('DIRTY_WORKTREE:')) {
          const count = Number.parseInt(msg.split(':')[1] ?? '1', 10) || 1;
          set({
            pendingDeleteWorktree: { worktree: wt, changedCount: count },
            activeModal: 'force-delete'
          });
          return;
        }
        set({ lastError: msg });
      }
    },

    spawnNewTab: async (shellIdOverride) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const activeLayout = state.layoutsByWorktree[wtKey];
      const activeTab = activeLayout?.tabs.find((t) => t.id === activeLayout.activeTabId) ?? activeLayout?.tabs[0];
      const focusedSess = activeTab
        ? collectPaneRects(activeTab.root).find((r) => r.paneId === activeTab.focusedPaneId)?.sessionId
        : undefined;
      const measured =
        (focusedSess ? state.measuredPaneSizeBySession[focusedSess] : undefined) ?? {
          cols: 100,
          rows: 30
        };
      const meta: SessionLaunchMeta = { kind: 'shell', shellId: shellIdOverride ?? (state.selectedShellId || null) };
      try {
        const created = await engineClient.createTerminal({
          worktreeId: state.activeWorktreeId,
          shellId: meta.shellId,
          cols: measured.cols,
          rows: measured.rows
        });
        appendSessionTab(wtKey, created, 'Shell', {
          launchMetaBySession: { ...get().launchMetaBySession, [created.id]: meta }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failId = `failed-${Date.now()}`;
        const failedSession: TerminalSessionInfo = {
          id: failId,
          worktree_id: wtKey,
          title: 'Shell (Failed)',
          shell: meta.shellId ?? 'shell',
          cols: measured.cols,
          rows: measured.rows,
          buffer_bytes: 0,
          buffer_capacity: 0,
          agent_preset: null,
          agent_status: 'exited',
          exit_code: null
        };
        const wt = state.worktrees.find((w) => w.id === state.activeWorktreeId);
        const failDiag: TerminalDiagnostics = {
          session_id: failId,
          worktree_id: wtKey,
          title: 'Shell (Failed)',
          launch_mode: 'direct',
          program: meta.shellId ?? 'auto',
          resolved_command: meta.shellId ?? 'auto',
          args: [],
          cwd: wt?.path ?? '',
          final_env_keys: [],
          cols: measured.cols,
          rows: measured.rows,
          bytes_in: 0,
          bytes_out: 0,
          last_resize: null,
          last_queries: [],
          exit_code: null,
          spawn_error: msg,
          last_output_lines: [],
          exited_early: true,
          uptime_ms: 0
        };
        appendSessionTab(wtKey, failedSession, 'Shell', {
          lastError: msg,
          launchMetaBySession: { ...get().launchMetaBySession, [failId]: meta },
          diagnosticsBySession: { ...get().diagnosticsBySession, [failId]: failDiag }
        });
      }
    },

    triggerAgentPreset: (presetId, opts) => {
      const state = get();
      const preset = state.presets.find((p) => p.id === presetId);
      if (!preset) return;
      const catalogEntry = state.agentCatalog.find((c) => c.id === preset.id);
      if (catalogEntry && !catalogEntry.installed) {
        const msg = `${preset.name} (${catalogEntry.command}) is not installed on PATH.`;
        set({ lastError: msg });
        toast.error(msg, {
          action: catalogEntry.install_available
            ? {
                label: 'Install CLI',
                onClick: () => void get().installAgentCli(preset.id)
              }
            : {
                label: 'Open Agents',
                onClick: () => get().openSettings('agents')
              }
        });
        return;
      }
      if (opts?.openPromptModal) {
        state.openModal('agent-prompt', preset.id);
        return;
      }
      void state.launchAgent({
        presetId: preset.id,
        resume: opts?.resume,
        yolo: opts?.yolo,
        splitTargetPaneId: opts?.splitTargetPaneId,
        splitDirection: opts?.splitDirection
      });
    },

    installAgentCli: async (presetId) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const preset = state.presets.find((p) => p.id === presetId);
      const displayName = preset?.name ?? presetId;
      try {
        const created = await engineClient.installAgentCli({
          worktreeId: state.activeWorktreeId,
          presetId,
          cols: 100,
          rows: 30
        });
        installingSessions.set(created.id, { presetId, name: displayName });
        appendSessionTab(wtKey, created, `Install ${displayName}`, {
          activeModal: 'none',
          lastError: null
        });
        toast.message(`Installing ${displayName} in terminal...`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set({ lastError: msg });
        toast.error(msg);
      }
    },

    launchAgent: async (presetIdOrOpts, promptLegacy) => {
      const opts: LaunchAgentOptions =
        typeof presetIdOrOpts === 'string'
          ? { presetId: presetIdOrOpts, prompt: promptLegacy ?? null }
          : presetIdOrOpts;
      const state = get();
      const wtId = opts.worktreeId ?? state.activeWorktreeId ?? 'default';
      const preset = state.presets.find((p) => p.id === opts.presetId);
      const wt = state.worktrees.find((w) => w.id === state.activeWorktreeId);
      const activeLayout = state.layoutsByWorktree[wtId];
      const activeTab = activeLayout?.tabs.find((t) => t.id === activeLayout.activeTabId) ?? activeLayout?.tabs[0];
      const focusedSess = activeTab
        ? collectPaneRects(activeTab.root).find((r) => r.paneId === activeTab.focusedPaneId)?.sessionId
        : undefined;
      const measured =
        (focusedSess ? state.measuredPaneSizeBySession[focusedSess] : undefined) ?? {
          cols: 100,
          rows: 30
        };
      const launchMeta: SessionLaunchMeta = {
        kind: 'agent',
        presetId: opts.presetId,
        prompt: opts.prompt && opts.prompt.trim().length > 0 ? opts.prompt.trim() : null,
        resume: Boolean(opts.resume),
        yolo: Boolean(opts.yolo),
        launchMode: opts.launchMode ?? preset?.launch_mode ?? null
      };

      const attachIntoWorkspace = (created: TerminalSessionInfo, extraState?: Partial<AppState>) => {
        const latest = get();
        const layout = latest.layoutsByWorktree[wtId];
        const tab = layout?.tabs.find((t) => t.id === layout.activeTabId) ?? layout?.tabs[0];
        const splitTarget =
          opts.splitTargetPaneId === 'focused'
            ? tab?.focusedPaneId ?? null
            : opts.splitTargetPaneId ?? null;
        if (splitTarget && tab && layout) {
          const sessions = latest.sessions.some((s) => s.id === created.id)
            ? latest.sessions
            : [...latest.sessions, created];
          const newPaneId = nextLayoutId('pane');
          const nextRoot = splitPane(
            tab.root,
            splitTarget,
            opts.splitDirection ?? 'horizontal',
            created.id,
            newPaneId
          );
          const nextTabs = layout.tabs.map((t) =>
            t.id === tab.id ? { ...t, root: nextRoot, focusedPaneId: newPaneId } : t
          );
          set({
            sessions,
            activeView: 'terminal',
            centerMode: 'terminals',
            showFanOutActive: false,
            focusFlashPaneId: newPaneId,
            activeModal: 'none',
            lastError: null,
            ...extraState
          });
          setLayout(wtId, { tabs: nextTabs, activeTabId: tab.id, zoomedPaneId: null });
        } else {
          appendSessionTab(wtId, created, preset?.name ?? opts.presetId, {
            activeModal: 'none',
            lastError: null,
            ...extraState
          });
        }
      };

      try {
        const created = await engineClient.launchAgent({
          worktreeId: wtId,
          presetId: opts.presetId,
          prompt: launchMeta.prompt ?? null,
          resume: launchMeta.resume,
          yolo: launchMeta.yolo,
          launchMode: launchMeta.launchMode,
          cols: measured.cols,
          rows: measured.rows
        });
        opts.onSession?.(created);
        attachIntoWorkspace(created, {
          launchMetaBySession: { ...get().launchMetaBySession, [created.id]: launchMeta }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failId = `failed-${Date.now()}`;
        const failedTitle = `${preset?.name ?? opts.presetId} (Error)`;
        const failedSession: TerminalSessionInfo = {
          id: failId,
          worktree_id: wtId,
          title: failedTitle,
          shell: preset?.command ?? opts.presetId,
          cols: measured.cols,
          rows: measured.rows,
          buffer_bytes: 0,
          buffer_capacity: 0,
          agent_preset: opts.presetId,
          agent_status: 'exited',
          exit_code: null,
          launch_mode: launchMeta.launchMode,
          resolved_command: preset?.command ?? opts.presetId
        };
        const failDiag: TerminalDiagnostics = {
          session_id: failId,
          worktree_id: wtId,
          title: failedTitle,
          launch_mode: launchMeta.launchMode ?? 'via-shell',
          program: preset?.command ?? opts.presetId,
          resolved_command: preset?.command ?? opts.presetId,
          args: preset?.args ?? [],
          cwd: wt?.path ?? '',
          final_env_keys: [],
          cols: measured.cols,
          rows: measured.rows,
          bytes_in: 0,
          bytes_out: 0,
          last_resize: null,
          last_queries: [],
          exit_code: null,
          spawn_error: msg,
          last_output_lines: [],
          exited_early: true,
          uptime_ms: 0
        };
        attachIntoWorkspace(failedSession, {
          lastError: msg,
          launchMetaBySession: { ...get().launchMetaBySession, [failId]: launchMeta },
          diagnosticsBySession: { ...get().diagnosticsBySession, [failId]: failDiag }
        });
      }
    },

    retryFailedSession: async (sessionId, opts) => {
      const state = get();
      const meta = state.launchMetaBySession[sessionId];
      const sess = state.sessions.find((s) => s.id === sessionId);
      if (opts?.clearCodexSlot) {
        try {
          await engineClient.selectManagedAccount('codex', null);
          const cfg = await engineClient.getConfig();
          set({ config: cfg });
        } catch {
          // Non-fatal fallback; retry continues anyway.
        }
      }
      // Close the dead/failed pane cleanly before spawning the fresh attempt.
      const wtKey = sess?.worktree_id ?? state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      const targetTab = layout?.tabs.find((t) => collectSessionIds(t.root).includes(sessionId));
      const targetPane = targetTab
        ? collectPaneRects(targetTab.root).find((p) => p.sessionId === sessionId)
        : undefined;
      if (targetPane) {
        await get().closeTargetPane(targetPane.paneId);
      } else {
        set((s) => ({ sessions: s.sessions.filter((x) => x.id !== sessionId) }));
        void engineClient.closeTerminal(sessionId).catch(() => {});
      }

      if (meta?.kind === 'agent' && meta.presetId) {
        await get().launchAgent({
          presetId: meta.presetId,
          prompt: meta.prompt,
          resume: meta.resume,
          yolo: meta.yolo,
          launchMode: meta.launchMode
        });
      } else if (sess?.agent_preset) {
        await get().launchAgent({ presetId: sess.agent_preset });
      } else {
        await get().spawnNewTab(meta?.shellId ?? null);
      }
    },

    openPlainShellFromFailure: async (sessionId) => {
      const sess = get().sessions.find((s) => s.id === sessionId);
      const wtId = sess?.worktree_id ?? get().activeWorktreeId;
      if (wtId && wtId !== get().activeWorktreeId) {
        await get().selectWorktree(wtId, false);
      }
      await get().spawnNewTab(null);
    },

    openTerminalDiagnostics: async (sessionId) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      const activeTab = layout?.tabs.find((t) => t.id === layout.activeTabId) ?? layout?.tabs[0];
      const focusedSess = activeTab
        ? collectPaneRects(activeTab.root).find((r) => r.paneId === activeTab.focusedPaneId)?.sessionId
        : undefined;
      const targetId = sessionId ?? focusedSess ?? state.sessions[0]?.id ?? null;
      if (!targetId) {
        toast.message('No active terminal session to inspect.');
        return;
      }
      if (!targetId.startsWith('failed-')) {
        try {
          const live = await engineClient.terminalDiagnostics(targetId);
          const renderer = get().terminalRendererBySession[targetId];
          set((s) => ({
            diagnosticsSessionId: targetId,
            activeModal: 'terminal-diagnostics',
            diagnosticsBySession: {
              ...s.diagnosticsBySession,
              [targetId]: { ...live, renderer }
            }
          }));
          return;
        } catch {
          // Fall back to cached diagnostics if session already closed in PTY manager.
        }
      }
      set({
        diagnosticsSessionId: targetId,
        activeModal: 'terminal-diagnostics'
      });
    },

    setTerminalRenderer: (sessionId, renderer) =>
      set((s) => {
        if (s.terminalRendererBySession[sessionId] === renderer) return s;
        return {
          terminalRendererBySession: { ...s.terminalRendererBySession, [sessionId]: renderer }
        };
      }),

    setSessionMouseReporting: (sessionId, active) =>
      set((s) => {
        if (Boolean(s.mouseReportingBySession[sessionId]) === active) return s;
        return {
          mouseReportingBySession: { ...s.mouseReportingBySession, [sessionId]: active }
        };
      }),

    setMeasuredPaneSize: (sessionId, cols, rows) =>
      set((s) => {
        const prev = s.measuredPaneSizeBySession[sessionId];
        if (prev && prev.cols === cols && prev.rows === rows) return s;
        return {
          measuredPaneSizeBySession: {
            ...s.measuredPaneSizeBySession,
            [sessionId]: { cols: Math.max(20, cols), rows: Math.max(5, rows) }
          }
        };
      }),

    fanOutAgents: async (projectId, presetIds, prompt, baseRef) => {
      try {
        const res = await engineClient.fanOutAgents({
          projectId,
          presetIds,
          prompt,
          baseRef,
          cols: 90,
          rows: 28
        });
        const worktrees = await engineClient.listWorktrees(null);
        const sessions = await engineClient.listTerminals(null);
        for (const item of res.items) {
          const layout = syncLayout(item.worktree.id, sessions);
          if (layout.tabs.length === 0) {
            setLayout(item.worktree.id, {
              tabs: [createSinglePaneTab(item.session.id, item.session.title)],
              activeTabId: null,
              zoomedPaneId: null
            });
          }
        }
        const root = buildBalancedSplitTree(res.items.map((i) => i.session.id));
        if (root) {
          const rects = collectPaneRects(root);
          set({
            worktrees,
            sessions,
            activeModal: 'none',
            activeView: 'terminal',
            centerMode: 'terminals',
            showFanOutActive: true,
            fanOutView: {
              id: nextLayoutId('fanout'),
              prompt: res.prompt,
              root,
              focusedPaneId: rects[0]?.paneId ?? '',
              zoomedPaneId: null
            },
            lastError: null
          });
        }
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    setShowFanOutActive: (active) => set({ showFanOutActive: active }),

    splitPaneInActiveTab: async (targetPaneId, direction) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const initialLayout = state.layoutsByWorktree[wtKey] ?? { tabs: [], activeTabId: null, zoomedPaneId: null };
      const initialTab = initialLayout.tabs.find((t) => t.id === initialLayout.activeTabId) ?? initialLayout.tabs[0];
      if (!initialTab) return;
      try {
        const created = await engineClient.createTerminal({
          worktreeId: state.activeWorktreeId,
          shellId: state.selectedShellId || null,
          cols: 80,
          rows: 24
        });
        const latest = get();
        const layout = latest.layoutsByWorktree[wtKey] ?? initialLayout;
        const tab = layout.tabs.find((t) => t.id === initialTab.id) ?? layout.tabs[0];
        if (!tab) return;
        const sessions = latest.sessions.some((s) => s.id === created.id)
          ? latest.sessions
          : [...latest.sessions, created];
        const newPaneId = nextLayoutId('pane');
        const nextRoot = splitPane(tab.root, targetPaneId, direction, created.id, newPaneId);
        const nextTabs = layout.tabs.map((t) =>
          t.id === tab.id ? { ...t, root: nextRoot, focusedPaneId: newPaneId } : t
        );
        set({ sessions, focusFlashPaneId: newPaneId });
        setLayout(wtKey, { tabs: nextTabs, activeTabId: tab.id, zoomedPaneId: null });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    closeTargetPane: async (paneId) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      if (!layout) return;
      const tab = layout.tabs.find((t) => t.id === layout.activeTabId) ?? layout.tabs[0];
      if (!tab) return;
      const leaf = collectPaneRects(tab.root).find((l) => l.paneId === paneId);
      const remaining = closePane(tab.root, paneId);

      let nextTabs: WorkspaceTab[];
      let nextActiveId = layout.activeTabId;
      if (!remaining) {
        const idx = layout.tabs.findIndex((t) => t.id === tab.id);
        nextTabs = layout.tabs.filter((t) => t.id !== tab.id);
        if (nextActiveId === tab.id) {
          nextActiveId = nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null;
        }
      } else {
        const leaves = collectPaneRects(remaining);
        const focused = leaves.some((l) => l.paneId === tab.focusedPaneId)
          ? tab.focusedPaneId
          : leaves[0].paneId;
        nextTabs = layout.tabs.map((t) =>
          t.id === tab.id ? { ...t, root: remaining, focusedPaneId: focused } : t
        );
      }

      setLayout(wtKey, {
        tabs: nextTabs,
        activeTabId: nextActiveId,
        zoomedPaneId: layout.zoomedPaneId === paneId ? null : layout.zoomedPaneId
      });

      if (leaf) {
        set((s) => ({ sessions: s.sessions.filter((x) => x.id !== leaf.sessionId) }));
        void engineClient.closeTerminal(leaf.sessionId).catch(() => {});
      }
    },

    closeTab: async (tabId) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      if (!layout) return;
      const tab = layout.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      const sids = collectSessionIds(tab.root);
      const idx = layout.tabs.findIndex((t) => t.id === tabId);
      const nextTabs = layout.tabs.filter((t) => t.id !== tabId);
      const nextActiveId =
        layout.activeTabId === tabId
          ? nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null
          : layout.activeTabId;
      setLayout(wtKey, { tabs: nextTabs, activeTabId: nextActiveId, zoomedPaneId: null });
      set((s) => ({ sessions: s.sessions.filter((x) => !sids.includes(x.id)) }));
      for (const sid of sids) {
        void engineClient.closeTerminal(sid).catch(() => {});
      }
    },

    selectTab: (tabId) => {
      const wtKey = get().activeWorktreeId ?? 'default';
      const layout = get().layoutsByWorktree[wtKey];
      if (!layout) return;
      set({ centerMode: 'terminals', showFanOutActive: false });
      setLayout(wtKey, { ...layout, activeTabId: tabId, zoomedPaneId: null });
    },

    renameTab: (tabId, title) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      const wtKey = get().activeWorktreeId ?? 'default';
      const layout = get().layoutsByWorktree[wtKey];
      if (!layout) return;
      setLayout(wtKey, {
        ...layout,
        tabs: layout.tabs.map((t) => (t.id === tabId ? { ...t, title: trimmed, customTitle: true } : t))
      });
    },

    reorderTabs: (sourceId, targetId) => {
      if (sourceId === targetId) return;
      const wtKey = get().activeWorktreeId ?? 'default';
      const layout = get().layoutsByWorktree[wtKey];
      if (!layout) return;
      const fromIdx = layout.tabs.findIndex((t) => t.id === sourceId);
      const toIdx = layout.tabs.findIndex((t) => t.id === targetId);
      if (fromIdx < 0 || toIdx < 0) return;
      const next = [...layout.tabs];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setLayout(wtKey, { ...layout, tabs: next });
    },

    focusPane: (paneId) => {
      const state = get();
      if (state.showFanOutActive && state.fanOutView) {
        set({
          fanOutView: { ...state.fanOutView, focusedPaneId: paneId },
          focusFlashPaneId: paneId
        });
        return;
      }
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      if (!layout) return;
      const tab = layout.tabs.find((t) => t.id === layout.activeTabId);
      if (!tab || tab.focusedPaneId === paneId) return;
      set({ focusFlashPaneId: paneId });
      setLayout(
        wtKey,
        {
          ...layout,
          tabs: layout.tabs.map((t) => (t.id === tab.id ? { ...t, focusedPaneId: paneId } : t))
        },
        false
      );
    },

    updateSplit: (splitId, ratio, commit) => {
      const state = get();
      if (state.showFanOutActive && state.fanOutView) {
        set({
          fanOutView: {
            ...state.fanOutView,
            root: updateSplitRatio(state.fanOutView.root, splitId, ratio)
          }
        });
        return;
      }
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      if (!layout) return;
      const tab = layout.tabs.find((t) => t.id === layout.activeTabId);
      if (!tab) return;
      setLayout(
        wtKey,
        {
          ...layout,
          tabs: layout.tabs.map((t) =>
            t.id === tab.id ? { ...t, root: updateSplitRatio(t.root, splitId, ratio) } : t
          )
        },
        commit
      );
    },

    toggleZoom: (paneId) => {
      const state = get();
      if (state.showFanOutActive && state.fanOutView) {
        const target = paneId ?? state.fanOutView.focusedPaneId;
        const nextZoom = state.fanOutView.zoomedPaneId === target ? null : target;
        set({ fanOutView: { ...state.fanOutView, zoomedPaneId: nextZoom } });
        return;
      }
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      if (!layout) return;
      const tab = layout.tabs.find((t) => t.id === layout.activeTabId);
      if (!tab) return;
      const target = paneId ?? tab.focusedPaneId;
      setLayout(wtKey, {
        ...layout,
        zoomedPaneId: layout.zoomedPaneId === target ? null : target
      });
    },

    focusSpatialPane: (dir) => {
      const state = get();
      if (state.showFanOutActive && state.fanOutView) {
        const next = findSpatialNeighbor(state.fanOutView.root, state.fanOutView.focusedPaneId, dir);
        if (next) get().focusPane(next);
        return;
      }
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      const tab = layout?.tabs.find((t) => t.id === layout.activeTabId);
      if (!tab) return;
      const next = findSpatialNeighbor(tab.root, tab.focusedPaneId, dir);
      if (next) get().focusPane(next);
    },

    cycleFocusPane: (delta) => {
      const state = get();
      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      const tab = layout?.tabs.find((t) => t.id === layout.activeTabId);
      if (!tab) return;
      const panes = collectPaneRects(tab.root);
      if (panes.length <= 1) return;
      const idx = panes.findIndex((p) => p.paneId === tab.focusedPaneId);
      const next = panes[(idx + delta + panes.length) % panes.length];
      if (next) get().focusPane(next.paneId);
    },

    cycleTab: (delta) => {
      const wtKey = get().activeWorktreeId ?? 'default';
      const layout = get().layoutsByWorktree[wtKey];
      if (!layout || layout.tabs.length <= 1) return;
      const idx = Math.max(0, layout.tabs.findIndex((t) => t.id === layout.activeTabId));
      const next = layout.tabs[(idx + delta + layout.tabs.length) % layout.tabs.length];
      if (next) get().selectTab(next.id);
    },

    jumpToSession: (worktreeId, sessionId) => {
      const state = get();
      const wt = state.worktrees.find((w) => w.id === worktreeId);
      if (wt && state.activeWorktreeId !== worktreeId) {
        void get().selectWorktree(worktreeId);
      }
      const wtKey = worktreeId || 'default';
      const layout = syncLayout(wtKey, state.sessions);
      const matchingTab = layout.tabs.find((t) => collectSessionIds(t.root).includes(sessionId));
      if (matchingTab) {
        const leaf = collectPaneRects(matchingTab.root).find((l) => l.sessionId === sessionId);
        set({ activeView: 'terminal', centerMode: 'terminals', showFanOutActive: false });
        setLayout(wtKey, {
          ...layout,
          activeTabId: matchingTab.id,
          tabs: layout.tabs.map((t) =>
            t.id === matchingTab.id ? { ...t, focusedPaneId: leaf?.paneId ?? t.focusedPaneId } : t
          ),
          zoomedPaneId: null
        });
      }
    },

    updateSessionTitle: (sessionId, title) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      set((state) => ({
        sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s))
      }));
    },

    toggleTheme: () => {
      const nextTheme: 'dark' | 'light' = get().config.theme === 'dark' ? 'light' : 'dark';
      applyThemeToDocument(nextTheme);
      const nextConfig: AppConfig = { ...get().config, theme: nextTheme };
      set({ config: nextConfig });
      void engineClient.updateConfig(nextConfig).catch(() => {});
    },

    toggleNotificationsMuted: async () => {
      try {
        const next = await engineClient.setNotificationsMuted(!get().config.notifications_muted);
        set((state) => ({ config: { ...state.config, notifications_muted: next } }));
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    saveConfig: async (next) => {
      try {
        const saved = await engineClient.updateConfig(next);
        applyThemeToDocument(saved.theme);
        const presets = await engineClient.listAgentPresets();
        set({ config: saved, presets, lastError: null });
        void get().refreshAgentCatalog();
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    refreshGitDetails: async (wtIdOverride) => {
      const wtId = wtIdOverride ?? get().activeWorktreeId;
      if (!wtId) {
        set({ gitDetails: null });
        return;
      }
      try {
        const details = await engineClient.gitDetails(wtId);
        if (get().activeWorktreeId === wtId) {
          set({ gitDetails: details });
        }
      } catch {
        // Ignore transient git refresh failures
      }
    },

    openFileDiff: async (change, staged) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      const isUntracked = !staged && change.kind === 'untracked';
      set({ gitBusy: true });
      try {
        const diff = await engineClient.gitFileDiff({
          worktreeId: wtId,
          relPath: change.path,
          staged,
          untracked: isUntracked
        });
        set({
          activeDiff: diff,
          activeDiffUntracked: isUntracked,
          centerMode: 'diff',
          activeView: 'terminal',
          showFanOutActive: false,
          lastError: null
        });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ gitBusy: false });
      }
    },

    stageFile: async (relPath) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitStageFile(wtId, relPath);
        set({ gitDetails: details, lastError: null });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ gitBusy: false });
      }
    },

    unstageFile: async (relPath) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitUnstageFile(wtId, relPath);
        set({ gitDetails: details, lastError: null });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ gitBusy: false });
      }
    },

    requestDiscardFile: (change) => {
      set({
        pendingDiscardChange: { change, isUntracked: change.kind === 'untracked' },
        activeModal: 'discard-file'
      });
    },

    confirmDiscardFile: async () => {
      const state = get();
      const wtId = state.activeWorktreeId;
      const target = state.pendingDiscardChange;
      if (!wtId || !target) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitDiscardFile(wtId, target.change.path, target.isUntracked);
        set({
          gitDetails: details,
          activeModal: 'none',
          pendingDiscardChange: null,
          centerMode: state.activeDiff?.path === target.change.path ? 'terminals' : state.centerMode,
          activeDiff: state.activeDiff?.path === target.change.path ? null : state.activeDiff
        });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ gitBusy: false });
      }
    },

    stageHunk: async (patch) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitStageHunk(wtId, patch);
        set({ gitDetails: details });
        const cur = get().activeDiff;
        if (cur) {
          const match = details.changes.find((c) => c.path === cur.path);
          if (match) await get().openFileDiff(match, cur.staged);
          else set({ centerMode: 'terminals', activeDiff: null });
        }
      } finally {
        set({ gitBusy: false });
      }
    },

    unstageHunk: async (patch) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitUnstageHunk(wtId, patch);
        set({ gitDetails: details });
        const cur = get().activeDiff;
        if (cur) {
          const match = details.changes.find((c) => c.path === cur.path);
          if (match) await get().openFileDiff(match, cur.staged);
          else set({ centerMode: 'terminals', activeDiff: null });
        }
      } finally {
        set({ gitBusy: false });
      }
    },

    discardHunk: async (patch) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      set({ gitBusy: true });
      try {
        const details = await engineClient.gitDiscardHunk(wtId, patch);
        set({ gitDetails: details });
        const cur = get().activeDiff;
        if (cur) {
          const match = details.changes.find((c) => c.path === cur.path);
          if (match) await get().openFileDiff(match, cur.staged);
          else set({ centerMode: 'terminals', activeDiff: null });
        }
      } finally {
        set({ gitBusy: false });
      }
    },

    commitStaged: async (message) => {
      const wtId = get().activeWorktreeId;
      if (!wtId || !message.trim()) return;
      set({ gitBusy: true });
      try {
        const res = await engineClient.gitCommit(wtId, message.trim());
        set({ gitDetails: res.details, lastError: null });
        toast.success(res.summary);
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ gitBusy: false });
      }
    },

    openWorktreeFile: async (relPath, line = null) => {
      const wtId = get().activeWorktreeId;
      if (!wtId) return;
      try {
        const doc = await engineClient.readWorktreeFile(wtId, relPath);
        if (get().activeWorktreeId !== wtId) return;
        if (get().centerMode === 'editor' && get().activeFileDoc?.abs_path === doc.abs_path) {
          set({ activeEditorTargetLine: line, activeModal: 'none' });
          return;
        }
        set({
          activeFileDoc: doc,
          activeEditorTargetLine: line ?? null,
          centerMode: 'editor',
          activeView: 'terminal',
          showFanOutActive: false,
          activeModal: 'none',
          lastError: null
        });
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
      }
    },

    fileLocks: [],
    refreshFileLocks: async () => {
      const wtId = get().activeWorktreeId;
      const request = ++lockRequest;
      if (!wtId) return;
      try {
        const locks = await engineClient.listFileLocks(wtId);
        if (request === lockRequest && wtId === get().activeWorktreeId) set({ fileLocks: locks });
      } catch (err) {
        if (request === lockRequest && wtId === get().activeWorktreeId) set({ lastError: String(err) });
      }
    },

    saveWorktreeFile: async (relPath, content) => {
      const wtId = get().activeWorktreeId;
      const original = get().activeFileDoc;
      if (!wtId || get().fileSaving || original?.path !== relPath) return false;
      set({ fileSaving: true });
      try {
        const saved = await engineClient.writeWorktreeFile(wtId, relPath, content, original.content);
        if (get().activeWorktreeId !== wtId || get().activeFileDoc?.path !== relPath) return false;
        set({ activeFileDoc: saved, lastError: null });
        toast.success(`Saved ${relPath}`);
        void get().refreshGitDetails(wtId);
        return true;
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : String(err) });
        void get().refreshFileLocks();
        return false;
      } finally {
        set({ fileSaving: false });
      }
    }
  };
});

export function subscribeEngineEvents(): () => void {
  let cancelled = false;
  let unlisten: (() => void) | null = null;

  void engineClient
    .listenEngineEvents((ev) => {
      if (cancelled) return;
      const state = useAppStore.getState();

      if (ev.kind === 'file_locks_changed') {
        if (state.worktrees.some(w => w.id === state.activeWorktreeId && w.project_id === ev.project_id)) {
          void state.refreshFileLocks();
        }
      } else if (ev.kind === 'session_created') {
        const exists = state.sessions.some((s) => s.id === ev.session.id);
        if (!exists) {
          const nextSessions = [...state.sessions, ev.session];
          useAppStore.setState({ sessions: nextSessions });
        }
      } else if (ev.kind === 'session_closed') {
        const existingSess = state.sessions.find((s) => s.id === ev.session_id);
        const isFailureOrEarly =
          Boolean(ev.diagnostics?.exited_early) ||
          Boolean(ev.diagnostics?.spawn_error) ||
          (ev.exit_code !== null && ev.exit_code !== 0) ||
          Boolean(existingSess?.agent_preset && (ev.diagnostics?.uptime_ms ?? 0) < 3000);

        const nextDiags = ev.diagnostics
          ? {
              ...state.diagnosticsBySession,
              [ev.session_id]: {
                ...ev.diagnostics,
                renderer: state.terminalRendererBySession[ev.session_id]
              }
            }
          : state.diagnosticsBySession;

        const installMeta = installingSessions.get(ev.session_id);
        if (installMeta) {
          installingSessions.delete(ev.session_id);
          void useAppStore.getState().refreshAgentCatalog().then(() => {
            if (ev.exit_code === 0) {
              toast.success(`${installMeta.name} CLI installed! Ready to launch.`);
            } else {
              toast.error(
                `${installMeta.name} installer exited with code ${ev.exit_code ?? 'unknown'}.`
              );
            }
          });
        }

        if (isFailureOrEarly) {
          useAppStore.setState({
            sessions: state.sessions.map((s) =>
              s.id === ev.session_id
                ? { ...s, agent_status: 'exited', exit_code: ev.exit_code }
                : s
            ),
            diagnosticsBySession: nextDiags
          });
        } else {
          const nextSessions = state.sessions.filter((s) => s.id !== ev.session_id);
          useAppStore.setState({ sessions: nextSessions, diagnosticsBySession: nextDiags });
        }
      } else if (ev.kind === 'agent_status_changed') {
        useAppStore.setState((s) => ({
          sessions: s.sessions.map((sess) =>
            sess.id === ev.session_id
              ? { ...sess, agent_status: ev.current, title: ev.title || sess.title }
              : sess
          )
        }));
        if (
          (ev.current === 'needs-input' || ev.current === 'done') &&
          ev.worktree_id !== state.activeWorktreeId
        ) {
          const unread = new Set(useAppStore.getState().unreadWorktreeIds);
          unread.add(ev.worktree_id);
          useAppStore.setState({ unreadWorktreeIds: unread });
        }
      } else if (ev.kind === 'agent_notification') {
        if (!state.config.notifications_muted) {
          const label = ev.status === 'needs-input' ? 'Needs input' : 'Done';
          toast(ev.title || label, {
            description: ev.body || label,
            action: {
              label: 'Jump',
              onClick: () => state.jumpToSession(ev.worktree_id, ev.session_id)
            }
          });
        }
      } else if (ev.kind === 'worktree_updated') {
        useAppStore.setState((s) => ({
          worktrees: s.worktrees.map((w) => (w.id === ev.worktree.id ? ev.worktree : w))
        }));
      } else if (ev.kind === 'git_changed') {
        if (ev.worktree_id === state.activeWorktreeId) {
          void state.refreshGitDetails(ev.worktree_id);
          useAppStore.setState((s) => ({ fileTreeRefreshSignal: s.fileTreeRefreshSignal + 1 }));
        }
      } else if (ev.kind === 'hud_updated') {
        useAppStore.setState({ hud: ev.hud });
      } else if (ev.kind === 'config_reloaded') {
        void engineClient.getConfig().then((cfg) => {
          applyThemeToDocument(cfg.theme);
          useAppStore.setState({ config: cfg });
        });
        void engineClient.listAgentPresets().then((presets) => {
          useAppStore.setState({ presets });
        });
      }
    })
    .then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

  return () => {
    cancelled = true;
    unlisten?.();
  };
}

export function statusColorClass(status: AgentStatus): string {
  switch (status) {
    case 'working':
      return 'text-agent-working-text';
    case 'needs-input':
      return 'text-agent-question-text';
    case 'done':
      return 'text-status-success';
    default:
      return 'text-muted-foreground';
  }
}
