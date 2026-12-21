import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { fuzzyScore } from '../lib/fuzzy';
import type {
  AgentCatalogResponse,
  AgentPreset,
  AgentSkillStatus,
  AppConfig,
  BootstrapPayload,
  ComputerUseStatus,
  DictationProcessResult,
  EngineEvent,
  FanOutResult,
  FileDiff,
  FileDocument,
  FileLock,
  FileTreeEntry,
  GitFileChange,
  GitWorktreeDetails,
  HudSnapshot,
  LaunchMode,
  OnboardingProgressSnapshot,
  ProjectInfo,
  ProviderAccountsSnapshot,
  ProviderSecretStatus,
  QuickOpenSearchResult,
  ShellOption,
  SpeechModelInfo,
  TerminalDiagnostics,
  TerminalSessionInfo,
  WorktreeInfo
} from '../lib/types';

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>)
  );
}

export interface CreateTerminalInput {
  worktreeId?: string | null;
  cwd?: string | null;
  shellId?: string | null;
  cols: number;
  rows: number;
  title?: string | null;
}

export interface PreviewFixtureState {
  config: AppConfig;
  presets: AgentPreset[];
  shells: ShellOption[];
  projects: ProjectInfo[];
  worktrees: WorktreeInfo[];
  sessions: TerminalSessionInfo[];
  layouts: Record<string, string>;
  gitByWorktree: Record<string, GitWorktreeDetails>;
  filesByWorktree: Record<string, FileTreeEntry[]>;
  fileContents: Record<string, string>;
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

function createPreviewState(): PreviewFixtureState {
  const empty = typeof window !== 'undefined' && window.location.search.includes('empty=1');
  if (empty) {
    return {
      config: structuredClone(DEFAULT_CONFIG),
      presets: defaultPreviewPresets(),
      shells: defaultPreviewShells(),
      projects: [],
      worktrees: [],
      sessions: [],
      layouts: {},
      gitByWorktree: {},
      filesByWorktree: {},
      fileContents: {}
    };
  }

  const proj1: ProjectInfo = {
    id: 'proj-keel',
    name: 'keel',
    path: 'C:/Repos/keel',
    last_opened_ms: Date.now(),
    kind: 'git'
  };
  const proj2: ProjectInfo = {
    id: 'proj-docs',
    name: 'runtime-bench',
    path: 'C:/Repos/runtime-bench',
    last_opened_ms: Date.now() - 3_600_000,
    kind: 'git'
  };
  const wtMain: WorktreeInfo = {
    id: 'wt-main',
    project_id: 'proj-keel',
    label: 'main',
    path: 'C:/Repos/keel',
    branch: 'main',
    is_main: true,
    status: { branch: 'main', ahead: 1, behind: 0, dirty: true, changed_files: 3 }
  };
  const wtFeat: WorktreeInfo = {
    id: 'wt-parity',
    project_id: 'proj-keel',
    label: 'ui-parity-shell',
    path: 'C:/Repos/keel/.worktrees/ui-parity-shell',
    branch: 'feat/ui-parity-shell',
    is_main: false,
    status: { branch: 'feat/ui-parity-shell', ahead: 2, behind: 0, dirty: true, changed_files: 2 }
  };
  const wtFix: WorktreeInfo = {
    id: 'wt-fix',
    project_id: 'proj-keel',
    label: 'fix-pty-latency',
    path: 'C:/Repos/keel/.worktrees/fix-pty-latency',
    branch: 'fix/pty-latency',
    is_main: false,
    status: { branch: 'fix/pty-latency', ahead: 0, behind: 0, dirty: false, changed_files: 0 }
  };
  const wtBench: WorktreeInfo = {
    id: 'wt-bench-main',
    project_id: 'proj-docs',
    label: 'main',
    path: 'C:/Repos/runtime-bench',
    branch: 'main',
    is_main: true,
    status: { branch: 'main', ahead: 0, behind: 1, dirty: false, changed_files: 0 }
  };

  const s1: TerminalSessionInfo = {
    id: 'sess-1',
    worktree_id: 'wt-main',
    title: 'claude — refactor split tree',
    shell: 'pwsh',
    cols: 100,
    rows: 30,
    buffer_bytes: 18432,
    buffer_capacity: 4 * 1024 * 1024,
    agent_preset: 'claude',
    agent_status: 'working'
  };
  const s2: TerminalSessionInfo = {
    id: 'sess-2',
    worktree_id: 'wt-main',
    title: 'cargo test --workspace',
    shell: 'pwsh',
    cols: 100,
    rows: 30,
    buffer_bytes: 6144,
    buffer_capacity: 4 * 1024 * 1024,
    agent_preset: null,
    agent_status: 'idle'
  };
  const s3: TerminalSessionInfo = {
    id: 'sess-3',
    worktree_id: 'wt-parity',
    title: 'codex — review diff hunks',
    shell: 'pwsh',
    cols: 100,
    rows: 30,
    buffer_bytes: 12288,
    buffer_capacity: 4 * 1024 * 1024,
    agent_preset: 'codex',
    agent_status: 'needs-input'
  };
  const s4: TerminalSessionInfo = {
    id: 'sess-4',
    worktree_id: 'wt-fix',
    title: 'antigravity — latency audit',
    shell: 'pwsh',
    cols: 100,
    rows: 30,
    buffer_bytes: 9216,
    buffer_capacity: 4 * 1024 * 1024,
    agent_preset: 'antigravity',
    agent_status: 'done'
  };

  const defaultLayout = JSON.stringify({
    tabs: [
      {
        id: 'tab-1',
        title: 'claude — refactor split tree',
        focusedPaneId: 'pane-1',
        root: {
          kind: 'split',
          splitId: 'split-1',
          direction: 'horizontal',
          ratio: 0.56,
          first: { kind: 'leaf', paneId: 'pane-1', sessionId: 'sess-1' },
          second: { kind: 'leaf', paneId: 'pane-2', sessionId: 'sess-2' }
        }
      },
      {
        id: 'tab-2',
        title: 'pwsh',
        focusedPaneId: 'pane-3',
        root: { kind: 'leaf', paneId: 'pane-3', sessionId: 'sess-2' }
      }
    ],
    activeTabId: 'tab-1',
    zoomedPaneId: null
  });

  const sampleFiles: FileTreeEntry[] = [
    { name: 'Cargo.toml', path: 'Cargo.toml', abs_path: 'C:/Repos/keel/Cargo.toml', is_dir: false, size: 1420 },
    { name: 'README.md', path: 'README.md', abs_path: 'C:/Repos/keel/README.md', is_dir: false, size: 2200 },
    { name: 'crates', path: 'crates', abs_path: 'C:/Repos/keel/crates', is_dir: true, size: 0 },
    { name: 'lib.rs', path: 'crates/engine-core/src/lib.rs', abs_path: 'C:/Repos/keel/crates/engine-core/src/lib.rs', is_dir: false, size: 42100 },
    { name: 'quick_open.rs', path: 'crates/engine-core/src/quick_open.rs', abs_path: 'C:/Repos/keel/crates/engine-core/src/quick_open.rs', is_dir: false, size: 6800 },
    { name: 'text_order.rs', path: 'crates/engine-core/src/text_order.rs', abs_path: 'C:/Repos/keel/crates/engine-core/src/text_order.rs', is_dir: false, size: 4900 },
    { name: 'ui', path: 'ui', abs_path: 'C:/Repos/keel/ui', is_dir: true, size: 0 },
    { name: 'App.tsx', path: 'ui/src/App.tsx', abs_path: 'C:/Repos/keel/ui/src/App.tsx', is_dir: false, size: 12800 },
    { name: 'client.ts', path: 'ui/src/engine/client.ts', abs_path: 'C:/Repos/keel/ui/src/engine/client.ts', is_dir: false, size: 9100 }
  ];

  return {
    config: structuredClone(DEFAULT_CONFIG),
    presets: defaultPreviewPresets(),
    shells: defaultPreviewShells(),
    projects: [proj1, proj2],
    worktrees: [wtMain, wtFeat, wtFix, wtBench],
    sessions: [s1, s2, s3, s4],
    layouts: { 'wt-main': defaultLayout },
    gitByWorktree: {
      'wt-main': {
        branch: 'main',
        upstream: 'origin/main',
        ahead: 1,
        behind: 0,
        changes: [
          { path: 'crates/engine-core/src/quick_open.rs', old_path: null, kind: 'added', staged: true, unstaged: false },
          { path: 'ui/src/App.tsx', old_path: null, kind: 'modified', staged: false, unstaged: true },
          { path: 'crates/engine-core/src/lib.rs', old_path: null, kind: 'modified', staged: false, unstaged: true }
        ]
      },
      'wt-parity': {
        branch: 'feat/ui-parity-shell',
        upstream: 'origin/feat/ui-parity-shell',
        ahead: 2,
        behind: 0,
        changes: [
          { path: 'ui/src/styles/tokens.css', old_path: null, kind: 'modified', staged: true, unstaged: false },
          { path: 'ui/src/components/TabBar.tsx', old_path: null, kind: 'added', staged: false, unstaged: true }
        ]
      }
    },
    filesByWorktree: {
      'wt-main': sampleFiles,
      'wt-parity': sampleFiles,
      'wt-fix': sampleFiles,
      'wt-bench-main': sampleFiles
    },
    fileContents: {
      'ui/src/App.tsx': [
        "import { useEffect } from 'react';",
        "import { WorktreeSidebar } from './components/sidebar/WorktreeSidebar';",
        "import { WorkspaceCenter } from './components/workspace/WorkspaceCenter';",
        "import { RightSidebar } from './components/inspector/RightSidebar';",
        "import { StatusBar } from './components/status-bar/StatusBar';",
        '',
        'export function App() {',
        '  return (',
        '    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">',
        '      <div className="flex min-h-0 flex-1 overflow-hidden">',
        '        <WorktreeSidebar />',
        '        <WorkspaceCenter />',
        '        <RightSidebar />',
        '      </div>',
        '      <StatusBar />',
        '    </div>',
        '  );',
        '}'
      ].join('\n'),
      'crates/engine-core/src/quick_open.rs': [
        'pub fn parse_quick_open_query_target(query: &str) -> QuickOpenQueryTarget {',
        '    // Resolves path:line:col queries natively in Rust',
        '    QuickOpenQueryTarget {',
        '        path_query: query.trim().to_string(),',
        '        line: None,',
        '        column: None,',
        '    }',
        '}'
      ].join('\n'),
      'Cargo.toml': '[workspace]\nmembers = ["crates/engine-core", "crates/app", "crates/cli"]\n'
    }
  };
}

function defaultPreviewShells(): ShellOption[] {
  return [
    { id: 'pwsh', label: 'PowerShell 7', program: 'pwsh.exe', args: ['-NoLogo'], is_default: true },
    { id: 'powershell', label: 'Windows PowerShell', program: 'powershell.exe', args: ['-NoLogo'], is_default: false },
    { id: 'cmd', label: 'Command Prompt', program: 'cmd.exe', args: [], is_default: false }
  ];
}

function defaultPreviewPresets(): AgentPreset[] {
  return [
    {
      id: 'claude',
      name: 'Claude Code',
      command: 'claude',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'sparkles',
      prompt_mode: 'positional',
      prompt_flag: null,
      resume_args: ['--continue'],
      yolo_args: ['--dangerously-skip-permissions'],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'codex',
      name: 'Codex',
      command: 'codex',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'terminal',
      prompt_mode: 'positional',
      prompt_flag: null,
      resume_args: ['resume', '--last'],
      yolo_args: ['--dangerously-bypass-approvals-and-sandbox'],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'antigravity',
      name: 'Antigravity CLI',
      command: 'agy',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'cpu',
      prompt_mode: 'flag',
      prompt_flag: '-i',
      resume_args: ['--continue'],
      yolo_args: ['--dangerously-skip-permissions'],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'cursor',
      name: 'Cursor Agent',
      command: 'cursor-agent',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'code',
      prompt_mode: 'positional',
      prompt_flag: null,
      resume_args: [],
      yolo_args: ['--force'],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      command: 'opencode',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'bot',
      prompt_mode: 'flag',
      prompt_flag: '--prompt',
      resume_args: ['--continue'],
      yolo_args: [],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'aider',
      name: 'Aider',
      command: 'aider',
      args: [],
      launch_mode: 'via-shell',
      env: {},
      icon: 'wand',
      prompt_mode: 'flag',
      prompt_flag: '--message',
      resume_args: ['--restore-chat-history'],
      yolo_args: ['--yes-always'],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    },
    {
      id: 'shell',
      name: 'Shell',
      command: 'auto',
      args: [],
      launch_mode: 'direct',
      env: {},
      icon: 'terminal',
      prompt_mode: 'stdin',
      prompt_flag: null,
      resume_args: [],
      yolo_args: [],
      working_patterns: [],
      needs_input_patterns: [],
      done_patterns: []
    }
  ];
}

let previewState: PreviewFixtureState | null = null;
const previewLocks = new Map<string, FileLock>();
const previewListeners = new Set<(ev: EngineEvent) => void>();
const previewSubscribers = new Map<string, { id: number; onData: (bytes: Uint8Array) => void }[]>();
let nextSubId = 1;

function getPreviewState(): PreviewFixtureState {
  if (!previewState) {
    previewState = createPreviewState();
  }
  return previewState;
}

function emitPreviewEvent(ev: EngineEvent): void {
  for (const fn of previewListeners) {
    fn(ev);
  }
}

export const engineClient = {
  async getBootstrap(): Promise<BootstrapPayload> {
    if (isTauriRuntime()) {
      return invoke<BootstrapPayload>('get_bootstrap');
    }
    const st = getPreviewState();
    return {
      app_name: 'Keel',
      protocol_version: 1,
      theme: st.config.theme,
      notifications_muted: st.config.notifications_muted,
      config: structuredClone(st.config),
      config_path: 'C:/Users/demo/.config/keel/config.toml',
      hud: await this.getHudSnapshot(),
      shells: st.shells,
      presets: st.presets,
      projects: st.projects,
      worktrees: st.worktrees,
      sessions: st.sessions,
      layouts: st.layouts
    };
  },

  async getHudSnapshot(): Promise<HudSnapshot> {
    if (isTauriRuntime()) {
      return invoke<HudSnapshot>('get_hud_snapshot');
    }
    const st = getPreviewState();
    return {
      process_rss_bytes: 17.4 * 1024 * 1024,
      total_tree_rss_bytes: 184.2 * 1024 * 1024,
      process_cpu_percent: 1.4,
      session_count: st.sessions.length,
      total_buffer_bytes: st.sessions.reduce((acc, s) => acc + s.buffer_bytes, 0),
      per_session_buffers: st.sessions.map((s) => ({
        session_id: s.id,
        worktree_id: s.worktree_id,
        title: s.title,
        buffer_bytes: s.buffer_bytes,
        buffer_capacity: s.buffer_capacity
      }))
    };
  },

  async pickProjectFolder(): Promise<string | null> {
    if (isTauriRuntime()) {
      return invoke<string | null>('pick_project_folder');
    }
    return null;
  },

  async addProject(path: string): Promise<ProjectInfo> {
    if (isTauriRuntime()) {
      return invoke<ProjectInfo>('add_project', { path });
    }
    const st = getPreviewState();
    const name = path.split(/[/\\]/).filter(Boolean).pop() ?? 'repo';
    const proj: ProjectInfo = {
      id: `proj-${Date.now()}`,
      name,
      path,
      last_opened_ms: Date.now(),
      kind: 'git'
    };
    st.projects = [proj, ...st.projects];
    const mainWt: WorktreeInfo = {
      id: `wt-${Date.now()}`,
      project_id: proj.id,
      label: 'main',
      path,
      branch: 'main',
      is_main: true,
      status: { branch: 'main', ahead: 0, behind: 0, dirty: false, changed_files: 0 }
    };
    st.worktrees = [...st.worktrees, mainWt];
    return proj;
  },

  async listProjects(): Promise<ProjectInfo[]> {
    if (isTauriRuntime()) return invoke<ProjectInfo[]>('list_projects');
    return getPreviewState().projects;
  },

  async touchProject(projectId: string): Promise<ProjectInfo[]> {
    if (isTauriRuntime()) return invoke<ProjectInfo[]>('touch_project', { projectId });
    return getPreviewState().projects;
  },

  async removeProject(projectId: string): Promise<void> {
    if (isTauriRuntime()) return invoke<void>('remove_project', { projectId });
    const st = getPreviewState();
    st.projects = st.projects.filter((p) => p.id !== projectId);
    st.worktrees = st.worktrees.filter((w) => w.project_id !== projectId);
  },

  async listWorktrees(projectId?: string | null): Promise<WorktreeInfo[]> {
    if (isTauriRuntime()) return invoke<WorktreeInfo[]>('list_worktrees', { projectId: projectId ?? null });
    const all = getPreviewState().worktrees;
    return projectId ? all.filter((w) => w.project_id === projectId) : all;
  },

  async listProjectBranches(projectId: string): Promise<string[]> {
    if (isTauriRuntime()) return invoke<string[]>('list_project_branches', { projectId });
    return ['main', 'develop', 'feat/ui-parity-shell'];
  },

  async createWorktree(params: {
    projectId: string;
    branch: string;
    baseRef: string | null;
    label: string | null;
  }): Promise<WorktreeInfo> {
    if (isTauriRuntime()) return invoke<WorktreeInfo>('create_worktree', params);
    const st = getPreviewState();
    const wt: WorktreeInfo = {
      id: `wt-${Date.now()}`,
      project_id: params.projectId,
      label: params.label?.trim() || params.branch,
      path: `C:/Repos/keel/.worktrees/${params.branch.replaceAll('/', '-')}`,
      branch: params.branch,
      is_main: false,
      status: { branch: params.branch, ahead: 0, behind: 0, dirty: false, changed_files: 0 }
    };
    st.worktrees = [...st.worktrees, wt];
    return wt;
  },

  async renameWorktree(worktreeId: string, label: string): Promise<WorktreeInfo> {
    if (isTauriRuntime()) return invoke<WorktreeInfo>('rename_worktree', { worktreeId, label });
    const st = getPreviewState();
    const found = st.worktrees.find((w) => w.id === worktreeId);
    if (!found) throw new Error('Worktree not found');
    found.label = label;
    return { ...found };
  },

  async refreshWorktree(worktreeId: string): Promise<WorktreeInfo> {
    if (isTauriRuntime()) return invoke<WorktreeInfo>('refresh_worktree', { worktreeId });
    const found = getPreviewState().worktrees.find((w) => w.id === worktreeId);
    if (!found) throw new Error('Worktree not found');
    return { ...found };
  },

  async deleteWorktree(worktreeId: string, force: boolean): Promise<void> {
    if (isTauriRuntime()) return invoke<void>('delete_worktree', { worktreeId, force });
    const st = getPreviewState();
    const wt = st.worktrees.find((w) => w.id === worktreeId);
    if (wt && !force && wt.status.dirty) {
      throw new Error(`DIRTY_WORKTREE:${wt.status.changed_files}:Worktree has uncommitted changes`);
    }
    st.worktrees = st.worktrees.filter((w) => w.id !== worktreeId);
    st.sessions = st.sessions.filter((s) => s.worktree_id !== worktreeId);
  },

  async listTerminals(worktreeId?: string | null): Promise<TerminalSessionInfo[]> {
    if (isTauriRuntime()) return invoke<TerminalSessionInfo[]>('list_terminals', { worktreeId: worktreeId ?? null });
    const all = getPreviewState().sessions;
    return worktreeId ? all.filter((s) => s.worktree_id === worktreeId) : all;
  },

  async createTerminal(input: CreateTerminalInput): Promise<TerminalSessionInfo> {
    if (isTauriRuntime()) {
      return invoke<TerminalSessionInfo>('create_terminal', {
        args: {
          worktree_id: input.worktreeId ?? null,
          cwd: input.cwd ?? null,
          shell_id: input.shellId ?? null,
          cols: input.cols,
          rows: input.rows,
          title: input.title ?? null
        }
      });
    }
    const st = getPreviewState();
    const session: TerminalSessionInfo = {
      id: `sess-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      worktree_id: input.worktreeId ?? st.worktrees[0]?.id ?? 'default',
      title: input.title ?? 'pwsh',
      shell: input.shellId ?? 'pwsh',
      cols: input.cols,
      rows: input.rows,
      buffer_bytes: 512,
      buffer_capacity: 4 * 1024 * 1024,
      agent_preset: null,
      agent_status: 'idle'
    };
    st.sessions = [...st.sessions, session];
    return session;
  },

  async writeTerminal(sessionId: string, bytes: Uint8Array): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('write_terminal', bytes, {
        headers: { 'x-session-id': sessionId }
      });
      return;
    }
    const subs = previewSubscribers.get(sessionId) ?? [];
    // Preview has no shell to echo Enter as a line break.
    const echo = bytes.includes(13)
      ? new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll('\r', '\r\n'))
      : bytes;
    for (const sub of subs) {
      sub.onData(echo);
    }
  },

  async resizeTerminal(sessionId: string, cols: number, rows: number): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('resize_terminal', { sessionId, cols, rows });
    }
  },

  async attachTerminal(
    sessionId: string,
    onData: (chunk: Uint8Array) => void
  ): Promise<number> {
    if (isTauriRuntime()) {
      const channel = new Channel<ArrayBuffer | number[]>();
      channel.onmessage = (payload) => {
        const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
        if (bytes.byteLength > 0) {
          onData(bytes);
        }
      };
      return invoke<number>('attach_terminal', { sessionId, onData: channel });
    }
    const subId = nextSubId++;
    const list = previewSubscribers.get(sessionId) ?? [];
    list.push({ id: subId, onData });
    previewSubscribers.set(sessionId, list);
    const st = getPreviewState();
    const sess = st.sessions.find((s) => s.id === sessionId);
    const enc = new TextEncoder();
    const banner = [
      `\x1b[38;5;244mKeel Engine (Rust ConPTY preview) · ${sess?.shell ?? 'pwsh'}\x1b[0m\r\n`,
      sess?.agent_preset
        ? `\x1b[33m● ${sess.title}\x1b[0m  status: \x1b[1m${sess.agent_status}\x1b[0m\r\n> `
        : `\x1b[36mPS C:\\Repos\\keel>\x1b[0m `
    ].join('');
    queueMicrotask(() => onData(enc.encode(banner)));
    return subId;
  },

  async detachTerminal(sessionId: string, subscriberId: number | null): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('detach_terminal', { sessionId, subscriberId });
      return;
    }
    const list = previewSubscribers.get(sessionId);
    if (list && subscriberId !== null) {
      previewSubscribers.set(
        sessionId,
        list.filter((entry) => entry.id !== subscriberId)
      );
    }
  },

  async closeTerminal(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('close_terminal', { sessionId });
      return;
    }
    const st = getPreviewState();
    st.sessions = st.sessions.filter((s) => s.id !== sessionId);
    for (const lock of previewLocks.values()) {
      if (lock.session_id === sessionId) await this.releaseFileLock(lock.worktree_id, lock.id);
    }
    emitPreviewEvent({ kind: 'session_closed', session_id: sessionId, exit_code: 0 });
  },

  async saveWorktreeLayout(worktreeId: string, layoutJson: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('save_worktree_layout', { worktreeId, layoutJson });
      return;
    }
    getPreviewState().layouts[worktreeId] = layoutJson;
  },

  async listAgentPresets(): Promise<AgentPreset[]> {
    if (isTauriRuntime()) return invoke<AgentPreset[]>('list_agent_presets');
    return getPreviewState().presets;
  },

  async launchAgent(params: {
    worktreeId: string;
    presetId: string;
    prompt: string | null;
    resume?: boolean;
    yolo?: boolean;
    launchMode?: LaunchMode | null;
    cols: number;
    rows: number;
  }): Promise<TerminalSessionInfo> {
    if (isTauriRuntime()) return invoke<TerminalSessionInfo>('launch_agent', params);
    const st = getPreviewState();
    const preset = st.presets.find((p) => p.id === params.presetId);
    const session: TerminalSessionInfo = {
      id: `sess-${Date.now()}`,
      worktree_id: params.worktreeId,
      title: params.prompt ? `${preset?.name ?? params.presetId} — ${params.prompt}` : preset?.name ?? params.presetId,
      shell: preset?.command ?? params.presetId,
      cols: params.cols,
      rows: params.rows,
      buffer_bytes: 1024,
      buffer_capacity: 4 * 1024 * 1024,
      agent_preset: params.presetId,
      agent_status: 'working',
      launch_mode: params.launchMode ?? preset?.launch_mode ?? 'via-shell',
      resolved_command: preset?.command ?? params.presetId
    };
    st.sessions = [...st.sessions, session];
    return session;
  },

  async terminalDiagnostics(sessionId: string): Promise<TerminalDiagnostics> {
    if (isTauriRuntime()) {
      return invoke<TerminalDiagnostics>('terminal_diagnostics', { sessionId });
    }
    const st = getPreviewState();
    const sess = st.sessions.find((s) => s.id === sessionId);
    return {
      session_id: sessionId,
      worktree_id: sess?.worktree_id ?? 'wt-main',
      title: sess?.title ?? 'Preview Terminal',
      launch_mode: sess?.launch_mode ?? 'via-shell',
      program: sess?.shell ?? 'pwsh',
      resolved_command: sess?.resolved_command ?? sess?.shell ?? 'pwsh',
      args: [],
      cwd: 'C:/Repos/keel',
      final_env_keys: ['COLORTERM', 'HOME', 'PATH', 'TERM', 'USERPROFILE'],
      cols: sess?.cols ?? 100,
      rows: sess?.rows ?? 30,
      bytes_in: 0,
      bytes_out: sess?.buffer_bytes ?? 0,
      last_resize: `${sess?.cols ?? 100}x${sess?.rows ?? 30}`,
      last_queries: ['CSI 6n (CPR) -> ESC[1;1R'],
      exit_code: sess?.exit_code ?? null,
      spawn_error: null,
      last_output_lines: ['Preview mode session active'],
      exited_early: false,
      uptime_ms: 4200
    };
  },

  async installAgentCli(params: {
    worktreeId: string | null;
    presetId: string;
    cols: number;
    rows: number;
  }): Promise<TerminalSessionInfo> {
    if (isTauriRuntime()) {
      return invoke<TerminalSessionInfo>('install_agent_cli', params);
    }
    const st = getPreviewState();
    const preset = st.presets.find((p) => p.id === params.presetId);
    const session: TerminalSessionInfo = {
      id: `sess-install-${Date.now()}`,
      worktree_id: params.worktreeId ?? 'default',
      title: `Install ${preset?.name ?? params.presetId}`,
      shell: 'powershell',
      cols: params.cols,
      rows: params.rows,
      buffer_bytes: 512,
      buffer_capacity: 4 * 1024 * 1024,
      agent_preset: null,
      agent_status: 'working'
    };
    st.sessions = [...st.sessions, session];
    return session;
  },

  async fanOutAgents(params: {
    projectId: string;
    presetIds: string[];
    prompt: string;
    baseRef: string | null;
    cols: number;
    rows: number;
  }): Promise<FanOutResult> {
    if (isTauriRuntime()) return invoke<FanOutResult>('fan_out_agents', params);
    const items = [];
    for (const presetId of params.presetIds) {
      const worktree = await this.createWorktree({
        projectId: params.projectId,
        branch: `fanout/${presetId}-${Date.now().toString(36).slice(-4)}`,
        baseRef: params.baseRef,
        label: `${presetId} · ${params.prompt.slice(0, 18)}`
      });
      const session = await this.launchAgent({
        worktreeId: worktree.id,
        presetId,
        prompt: params.prompt,
        cols: params.cols,
        rows: params.rows
      });
      items.push({ preset_id: presetId, worktree, session });
    }
    return { prompt: params.prompt, items };
  },

  async setNotificationsMuted(muted: boolean): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>('set_notifications_muted', { muted });
    getPreviewState().config.notifications_muted = muted;
    return muted;
  },

  async watchWorktree(worktreeId: string | null): Promise<void> {
    if (isTauriRuntime()) await invoke('watch_worktree', { worktreeId });
  },

  async gitDetails(worktreeId: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_details', { worktreeId });
    const st = getPreviewState();
    return (
      st.gitByWorktree[worktreeId] ?? {
        branch: st.worktrees.find((w) => w.id === worktreeId)?.branch ?? 'main',
        upstream: 'origin/main',
        ahead: 0,
        behind: 0,
        changes: []
      }
    );
  },

  async gitFileDiff(params: {
    worktreeId: string;
    relPath: string;
    staged: boolean;
    untracked: boolean;
  }): Promise<FileDiff> {
    if (isTauriRuntime()) return invoke<FileDiff>('git_file_diff', params);
    return {
      path: params.relPath,
      old_path: null,
      staged: params.staged,
      is_binary: false,
      truncated: false,
      hunks: [
        {
          header: '@@ -12,6 +12,8 @@ export function WorkspaceShell() {',
          old_start: 12,
          old_count: 6,
          new_start: 12,
          new_count: 8,
          patch: `@@ -12,6 +12,8 @@\n context\n-old\n+new\n`,
          lines: [
            { kind: 'context', old_line: 12, new_line: 12, text: '  const sidebarOpen = useAppStore((s) => s.sidebarOpen);' },
            { kind: 'delete', old_line: 13, new_line: null, text: '  const theme = "custom-slate";' },
            { kind: 'add', old_line: null, new_line: 13, text: '  const theme = useAppStore((s) => s.config.theme);' },
            { kind: 'add', old_line: null, new_line: 14, text: '  const rightOpen = useAppStore((s) => s.rightSidebarOpen);' },
            { kind: 'context', old_line: 14, new_line: 15, text: '  return <WorkspaceChrome />;' }
          ]
        }
      ]
    };
  },

  async gitStageFile(worktreeId: string, relPath: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_stage_file', { worktreeId, relPath });
    return mutatePreviewGit(worktreeId, relPath, (c) => {
      c.staged = true;
      c.unstaged = false;
    });
  },

  async gitUnstageFile(worktreeId: string, relPath: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_unstage_file', { worktreeId, relPath });
    return mutatePreviewGit(worktreeId, relPath, (c) => {
      c.staged = false;
      c.unstaged = true;
    });
  },

  async gitDiscardFile(worktreeId: string, relPath: string, untracked: boolean): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_discard_file', { worktreeId, relPath, untracked });
    const details = await this.gitDetails(worktreeId);
    details.changes = details.changes.filter((c) => c.path !== relPath);
    return { ...details };
  },

  async gitStageHunk(worktreeId: string, patch: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_stage_hunk', { worktreeId, patch });
    return this.gitDetails(worktreeId);
  },

  async gitUnstageHunk(worktreeId: string, patch: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_unstage_hunk', { worktreeId, patch });
    return this.gitDetails(worktreeId);
  },

  async gitDiscardHunk(worktreeId: string, patch: string): Promise<GitWorktreeDetails> {
    if (isTauriRuntime()) return invoke<GitWorktreeDetails>('git_discard_hunk', { worktreeId, patch });
    return this.gitDetails(worktreeId);
  },

  async gitCommit(worktreeId: string, message: string): Promise<{ summary: string; details: GitWorktreeDetails }> {
    if (isTauriRuntime()) return invoke<{ summary: string; details: GitWorktreeDetails }>('git_commit', { worktreeId, message });
    const details = await this.gitDetails(worktreeId);
    details.changes = details.changes.filter((c) => !c.staged);
    details.ahead += 1;
    return { summary: `Committed: ${message}`, details: { ...details } };
  },

  async listFileLocks(worktreeId: string): Promise<FileLock[]> {
    if (isTauriRuntime()) return invoke('list_file_locks', { worktreeId });
    const project = getPreviewState().worktrees.find(w => w.id === worktreeId)?.project_id;
    return [...previewLocks.values()].filter(l => l.project_id === project);
  },

  async acquireFileLock(worktreeId: string, path: string, sessionId: string | null): Promise<void> {
    if (isTauriRuntime()) return invoke('acquire_file_lock', { worktreeId, path, sessionId });
    const st = getPreviewState();
    const project_id = st.worktrees.find(w => w.id === worktreeId)?.project_id;
    if (!project_id || [...previewLocks.values()].some(l => l.project_id === project_id && l.path === path)) {
      throw new Error('File unavailable');
    }
    const session = st.sessions.find(s => s.id === sessionId);
    const id = crypto.randomUUID();
    previewLocks.set(id, {
      id, project_id, path, worktree_id: worktreeId, session_id: sessionId,
      owner: session ? (session.agent_preset ?? session.title) + ' · ' + session.id.slice(0, 8) : 'Keel editor',
      acquired_ms: Date.now()
    });
    emitPreviewEvent({ kind: 'file_locks_changed', project_id });
  },

  async releaseFileLock(worktreeId: string, id: string): Promise<void> {
    if (isTauriRuntime()) return invoke('release_file_lock', { worktreeId, id });
    const lock = previewLocks.get(id);
    if (lock && previewLocks.delete(id)) {
      emitPreviewEvent({ kind: 'file_locks_changed', project_id: lock.project_id });
    }
  },

  async listWorktreeDir(worktreeId: string, relDir: string): Promise<FileTreeEntry[]> {
    if (isTauriRuntime()) return invoke<FileTreeEntry[]>('list_worktree_dir', { worktreeId, relDir });
    const all = getPreviewState().filesByWorktree[worktreeId] ?? getPreviewState().filesByWorktree['wt-main'] ?? [];
    const prefix = relDir ? `${relDir}/` : '';
    const seen = new Set<string>();
    const out: FileTreeEntry[] = [];
    for (const entry of all) {
      if (!entry.path.startsWith(prefix)) continue;
      const rest = entry.path.slice(prefix.length);
      if (!rest || rest.includes('/')) {
        const seg = rest.split('/')[0];
        if (!seg || seen.has(seg)) continue;
        seen.add(seg);
        const dirPath = prefix + seg;
        out.push({
          name: seg,
          path: dirPath,
          abs_path: `C:/Repos/keel/${dirPath}`,
          is_dir: rest.includes('/') || entry.is_dir,
          size: rest.includes('/') ? 0 : entry.size
        });
      } else if (!seen.has(rest)) {
        seen.add(rest);
        out.push(entry);
      }
    }
    return out.sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
  },

  async readWorktreeFile(worktreeId: string, relPath: string): Promise<FileDocument> {
    if (isTauriRuntime()) return invoke<FileDocument>('read_worktree_file', { worktreeId, relPath });
    const st = getPreviewState();
    const content = st.fileContents[relPath] ?? `// ${relPath}\nexport const filePath = ${JSON.stringify(relPath)};\n`;
    return {
      path: relPath,
      abs_path: `C:/Repos/keel/${relPath}`,
      content,
      size: content.length,
      truncated: false,
      is_binary: false
    };
  },

  async writeWorktreeFile(worktreeId: string, relPath: string, content: string, original: string): Promise<FileDocument> {
    if (isTauriRuntime()) return invoke<FileDocument>('write_worktree_file', { worktreeId, relPath, content, original });
    if ((await this.readWorktreeFile(worktreeId, relPath)).content !== original) {
      throw new Error('File changed on disk. Copy your draft and reopen the file before merging.');
    }
    const lock = (await this.listFileLocks(worktreeId)).find(l => l.path === relPath);
    if (lock && (lock.session_id || lock.worktree_id !== worktreeId)) throw new Error('Locked by ' + lock.owner);
    getPreviewState().fileContents[relPath] = content;
    return this.readWorktreeFile(worktreeId, relPath);
  },

  async listWorktreeFiles(worktreeId: string, limit = 2500): Promise<FileTreeEntry[]> {
    if (isTauriRuntime()) return invoke<FileTreeEntry[]>('list_worktree_files', { worktreeId, limit });
    const all = getPreviewState().filesByWorktree[worktreeId] ?? getPreviewState().filesByWorktree['wt-main'] ?? [];
    return all.filter((f) => !f.is_dir).slice(0, limit);
  },

  async searchWorktreeFiles(
    worktreeId: string,
    query: string,
    limit = 80
  ): Promise<QuickOpenSearchResult> {
    if (isTauriRuntime()) {
      return invoke<QuickOpenSearchResult>('search_worktree_files', { worktreeId, query, limit });
    }
    const trimmed = query.trim();
    const matchLineCol = /^(.*?):(\d+)(?::(\d+))?$/.exec(trimmed);
    const pathQuery = matchLineCol ? matchLineCol[1] : trimmed;
    const line = matchLineCol ? Number(matchLineCol[2]) : null;
    const column = matchLineCol && matchLineCol[3] ? Number(matchLineCol[3]) : null;
    const files = await this.listWorktreeFiles(worktreeId, 2500);
    const ranked = files
      .map((f) => {
        const m = fuzzyScore(pathQuery, f.path);
        return m ? { name: f.name, path: f.path, abs_path: f.abs_path, score: m.score, indices: m.indices } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return {
      target: { path_query: pathQuery, line, column },
      is_absolute_path: pathQuery.startsWith('/') || /^[a-zA-Z]:[/\\]/.test(pathQuery),
      total_matches: ranked.length,
      matches: ranked.slice(0, limit)
    };
  },

  async getConfig(): Promise<AppConfig> {
    if (isTauriRuntime()) return invoke<AppConfig>('get_config');
    return structuredClone(getPreviewState().config);
  },

  async updateConfig(config: AppConfig): Promise<AppConfig> {
    if (isTauriRuntime()) return invoke<AppConfig>('update_config', { config });
    getPreviewState().config = structuredClone(config);
    return structuredClone(config);
  },

  async getOnboardingStatus(): Promise<OnboardingProgressSnapshot> {
    if (isTauriRuntime()) return invoke<OnboardingProgressSnapshot>('get_onboarding_status');
    const st = getPreviewState();
    const marked = new Set(st.config.onboarding.completed_steps);
    const steps = [
      {
        id: 'two-worktrees',
        section: 'milestone',
        title: 'Work on two tasks at once',
        subtitle: 'Work on two tasks at once',
        description:
          'Work in 2 different git worktrees at once. Each one is isolated (even in the same project).',
        done: st.worktrees.some((w) => !w.is_main) || marked.has('two-worktrees')
      },
      {
        id: 'notifications',
        section: 'setup',
        title: 'Turn on notifications',
        subtitle: 'Turn on notifications',
        description: 'Know the moment an agent finishes, needs attention, or gets blocked.',
        done: !st.config.notifications_muted || marked.has('notifications')
      },
      {
        id: 'default-agent',
        section: 'setup',
        title: 'Choose your default agent',
        subtitle: 'Choose your default agent',
        description: 'Start new work faster with your preferred agent CLI already selected.',
        done: st.config.agents.default_agent !== 'auto' || marked.has('default-agent')
      },
      {
        id: 'agent-capabilities',
        section: 'setup',
        title: 'Give agents Keel skills',
        subtitle: 'Give agents Keel skills',
        description:
          'Install the skills agents use to control your desktop and orchestrate parallel sub-workers.',
        done: marked.has('agent-capabilities')
      },
      {
        id: 'setup-script',
        section: 'setup',
        title: 'Automate workspace setup',
        subtitle: 'Automate workspace setup',
        description: 'Save install/build commands so every new worktree is ready for agents.',
        done:
          st.config.onboarding.workspace_setup_script.trim().length > 0 ||
          marked.has('setup-script')
      },
      {
        id: 'add-two-repos',
        section: 'setup',
        title: 'Start work in multiple repos',
        subtitle: 'Start work in multiple repos',
        description: 'Bring your key repositories into Keel so you can start agent runs from one sidebar.',
        done: st.projects.length >= 2 || marked.has('add-two-repos')
      }
    ];
    const doneCount = steps.filter((s) => s.done).length;
    return {
      done_count: doneCount,
      total: steps.length,
      first_incomplete_step_id: steps.find((s) => !s.done)?.id ?? null,
      steps
    };
  },

  async markOnboardingStep(stepId: string, done: boolean): Promise<OnboardingProgressSnapshot> {
    if (isTauriRuntime()) {
      return invoke<OnboardingProgressSnapshot>('mark_onboarding_step', { stepId, done });
    }
    const cfg = getPreviewState().config;
    cfg.onboarding.completed_steps = cfg.onboarding.completed_steps.filter((s) => s !== stepId);
    if (done) cfg.onboarding.completed_steps.push(stepId);
    return this.getOnboardingStatus();
  },

  async detectAgentCatalog(): Promise<AgentCatalogResponse> {
    if (isTauriRuntime()) return invoke<AgentCatalogResponse>('detect_agent_catalog');
    const st = getPreviewState();
    return {
      wsl_supported: false,
      wsl_distros: [],
      catalog: st.presets
        .filter((p) => p.id !== 'shell')
        .map((p) => ({
          id: p.id,
          name: p.name,
          command: p.command,
          installed: ['claude', 'codex'].includes(p.id),
          resolved_path: ['claude', 'codex'].includes(p.id)
            ? `C:/Users/demo/.local/bin/${p.command}.exe`
            : null,
          supported_permissions: ['own', 'ask', 'auto', 'full-access'],
          default_full_access_flag: ['claude', 'antigravity'].includes(p.id) ? '--dangerously-skip-permissions' : '--yolo',
          docs_url: 'https://github.com',
          install_command:
            p.id === 'antigravity'
              ? 'irm https://antigravity.google/cli/install.ps1 | iex'
              : p.id === 'cursor'
                ? "irm 'https://cursor.com/install?win32=true' | iex"
                : p.id === 'aider'
                  ? 'irm https://aider.chat/install.ps1 | iex'
                  : p.id === 'opencode'
                    ? 'npm install -g @opencode/cli'
                    : p.id === 'codex'
                      ? 'npm install -g @openai/codex'
                      : p.id === 'claude'
                        ? 'irm https://claude.ai/install.ps1 | iex'
                        : null,
          install_available: ['claude', 'codex', 'antigravity', 'cursor', 'opencode', 'aider'].includes(
            p.id
          )
        }))
    };
  },

  async getProviderAccounts(): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) return invoke<ProviderAccountsSnapshot>('get_provider_accounts');
    return previewProviderAccounts();
  },

  async addManagedAccount(provider: string, label?: string | null): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) {
      return invoke<ProviderAccountsSnapshot>('add_managed_account', {
        provider,
        label: label ?? null
      });
    }
    const st = getPreviewState();
    const id = `${provider}-${Date.now()}`;
    const arr = st.config.accounts.provider_order[provider] ?? [];
    st.config.accounts.provider_order[provider] = [...arr, id];
    if (label?.trim()) {
      st.config.accounts.managed_display_names[provider] = {
        ...(st.config.accounts.managed_display_names[provider] ?? {}),
        [id]: label.trim()
      };
    }
    return previewProviderAccounts();
  },

  async selectManagedAccount(
    provider: string,
    accountId: string | null
  ): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) {
      return invoke<ProviderAccountsSnapshot>('select_managed_account', {
        provider,
        accountId
      });
    }
    if (accountId) {
      getPreviewState().config.accounts.active_managed_ids[provider] = accountId;
    } else {
      delete getPreviewState().config.accounts.active_managed_ids[provider];
    }
    return previewProviderAccounts();
  },

  async renameManagedAccount(
    provider: string,
    accountId: string,
    displayName: string | null
  ): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) {
      return invoke<ProviderAccountsSnapshot>('rename_managed_account', {
        provider,
        accountId,
        displayName
      });
    }
    const names = getPreviewState().config.accounts.managed_display_names;
    names[provider] = { ...(names[provider] ?? {}), [accountId]: displayName ?? '' };
    return previewProviderAccounts();
  },

  async removeManagedAccount(provider: string, accountId: string): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) {
      return invoke<ProviderAccountsSnapshot>('remove_managed_account', {
        provider,
        accountId
      });
    }
    const order = getPreviewState().config.accounts.provider_order[provider] ?? [];
    getPreviewState().config.accounts.provider_order[provider] = order.filter((x) => x !== accountId);
    return previewProviderAccounts();
  },

  async reorderManagedAccounts(
    provider: string,
    orderedIds: string[]
  ): Promise<ProviderAccountsSnapshot> {
    if (isTauriRuntime()) {
      return invoke<ProviderAccountsSnapshot>('reorder_managed_accounts', {
        provider,
        orderedIds
      });
    }
    getPreviewState().config.accounts.provider_order[provider] = orderedIds;
    return previewProviderAccounts();
  },

  async saveProviderSecret(key: string, plaintext: string): Promise<ProviderSecretStatus> {
    if (isTauriRuntime()) {
      return invoke<ProviderSecretStatus>('save_provider_secret', { key, plaintext });
    }
    previewSecretMap.set(key, {
      key,
      configured: true,
      hint: `••••${plaintext.slice(-4)}`,
      protection: 'dpapi'
    });
    return previewSecretMap.get(key)!;
  },

  async deleteProviderSecret(key: string): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>('delete_provider_secret', { key });
    return previewSecretMap.delete(key);
  },

  async listSkillStatuses(): Promise<AgentSkillStatus[]> {
    if (isTauriRuntime()) return invoke<AgentSkillStatus[]>('list_skill_statuses');
    return Array.from(previewSkillState.values());
  },

  async installAgentSkill(skillId: string): Promise<AgentSkillStatus> {
    if (isTauriRuntime()) return invoke<AgentSkillStatus>('install_agent_skill', { skillId });
    const existing = previewSkillState.get(skillId);
    if (existing) {
      const updated: AgentSkillStatus = {
        ...existing,
        installed: true,
        targets: existing.targets.map((t) => ({ ...t, installed: true }))
      };
      previewSkillState.set(skillId, updated);
      return updated;
    }
    return {
      id: skillId,
      name: skillId,
      description: 'Keel skill',
      installed: true,
      targets: [],
      install_command: `keel skill install ${skillId}`
    };
  },

  async getComputerUseStatus(liveProbe = false): Promise<ComputerUseStatus> {
    if (isTauriRuntime()) return invoke<ComputerUseStatus>('get_computer_use_status', { liveProbe });
    return {
      platform: 'win32',
      ready: true,
      execution_policy: 'RemoteSigned',
      permissions: [
        {
          id: 'accessibility',
          label: 'UI Automation / Accessibility',
          status: 'granted',
          detail: 'Read app interface trees and perform requested UI actions.'
        },
        {
          id: 'screenshots',
          label: 'Window Capture',
          status: 'granted',
          detail: 'Capture app windows so agents can inspect visual state.'
        }
      ],
      probe_summary: liveProbe
        ? 'Windows UI Automation active (root: Desktop 1).'
        : 'Windows UI Automation available without additional TCC prompts.'
    };
  },

  async getVoiceCatalog(): Promise<SpeechModelInfo[]> {
    if (isTauriRuntime()) return invoke<SpeechModelInfo[]>('get_voice_catalog');
    return [...previewSpeechModels];
  },

  async downloadVoiceModel(modelId: string): Promise<SpeechModelInfo> {
    if (isTauriRuntime()) return invoke<SpeechModelInfo>('download_voice_model', { modelId });
    const m = previewSpeechModels.find((x) => x.id === modelId);
    if (m) m.downloaded = true;
    return m ?? previewSpeechModels[0];
  },

  async deleteVoiceModel(modelId: string): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>('delete_voice_model', { modelId });
    const m = previewSpeechModels.find((x) => x.id === modelId);
    if (m) {
      m.downloaded = false;
      return true;
    }
    return false;
  },

  async processDictationTest(
    samples: number[],
    sampleRate: number,
    sampleText?: string | null
  ): Promise<DictationProcessResult> {
    if (isTauriRuntime()) {
      return invoke<DictationProcessResult>('process_dictation_test', {
        samples,
        sampleRate,
        sampleText: sampleText ?? null
      });
    }
    const raw = sampleText?.trim() || 'Um, open the sidebar and, uh, run the Rust tests.';
    const cleaned = raw.replace(/\b(um|uh),?\s*/gi, '').trim();
    return {
      rms: 0.14,
      peak: 0.42,
      wav_bytes: 44 + samples.length * 2,
      raw_transcript: raw,
      cleaned_transcript: cleaned.charAt(0).toUpperCase() + cleaned.slice(1),
      provider_used: 'local-pipeline',
      elapsed_ms: 4
    };
  },

  async validateOpenAiCompatibleUrl(baseUrl: string): Promise<string> {
    if (isTauriRuntime()) return invoke<string>('validate_openai_compatible_url', { baseUrl });
    const u = new URL(baseUrl.trim());
    const p = u.pathname.replace(/\/+$/, '');
    u.pathname = p.endsWith('/audio/transcriptions') ? p : `${p}/audio/transcriptions`;
    return u.toString();
  },

  async listenEngineEvents(handler: (ev: EngineEvent) => void): Promise<UnlistenFn> {
    if (isTauriRuntime()) {
      return listen<EngineEvent>('keel://engine-event', (event) => {
        handler(event.payload);
      });
    }
    previewListeners.add(handler);
    return () => {
      previewListeners.delete(handler);
    };
  },

  windowControls: {
    async isMaximized(): Promise<boolean> {
      if (!isTauriRuntime()) return false;
      try {
        return await getCurrentWindow().isMaximized();
      } catch {
        return false;
      }
    },
    async minimize(): Promise<void> {
      if (!isTauriRuntime()) return;
      await getCurrentWindow().minimize();
    },
    async toggleMaximize(): Promise<void> {
      if (!isTauriRuntime()) return;
      await getCurrentWindow().toggleMaximize();
    },
    async close(): Promise<void> {
      if (!isTauriRuntime()) return;
      await getCurrentWindow().close();
    },
    async onResized(cb: () => void): Promise<UnlistenFn> {
      if (!isTauriRuntime()) return () => {};
      return getCurrentWindow().onResized(cb);
    }
  }
};

const previewSecretMap = new Map<string, ProviderSecretStatus>();

const previewSkillState = new Map<string, AgentSkillStatus>([
  [
    'orchestration',
    {
      id: 'orchestration',
      name: 'Orchestration skill',
      description: 'Coordinates worker terminals and parallel worktrees across agents.',
      installed: false,
      targets: [
        {
          agent_id: 'claude',
          agent_name: 'Claude Code',
          skill_dir: '~/.claude/skills/keel-orchestration',
          installed: false,
          agent_cli_detected: true
        },
        {
          agent_id: 'codex',
          agent_name: 'Codex',
          skill_dir: '~/.codex/skills/keel-orchestration',
          installed: false,
          agent_cli_detected: true
        },
        {
          agent_id: 'antigravity',
          agent_name: 'Antigravity CLI',
          skill_dir: '~/.gemini/skills/keel-orchestration',
          installed: false,
          agent_cli_detected: true
        }
      ],
      install_command: 'keel skill install orchestration'
    }
  ],
  [
    'computer-use',
    {
      id: 'computer-use',
      name: 'Computer Use skill',
      description: 'Enables agents to inspect and operate local desktop apps.',
      installed: false,
      targets: [
        {
          agent_id: 'claude',
          agent_name: 'Claude Code',
          skill_dir: '~/.claude/skills/keel-computer-use',
          installed: false,
          agent_cli_detected: true
        }
      ],
      install_command: 'keel skill install computer-use'
    }
  ]
]);

const previewSpeechModels: SpeechModelInfo[] = [
  {
    id: 'parakeet-tdt-0.6b-v3-int8',
    label: 'Parakeet TDT v3',
    provider: 'local',
    model_type: 'transducer',
    size_mb: 705,
    quality_tier: 4,
    quality_label: 'Very good',
    languages_summary: '25 European languages',
    recommended: true,
    downloaded: false,
    file_name: 'parakeet-tdt-0.6b-v3-Q8_0.gguf',
    download_url: null,
    license: 'CC-BY-4.0'
  },
  {
    id: 'parakeet-unified-en-0.6b',
    label: 'Parakeet Unified EN',
    provider: 'local',
    model_type: 'transducer',
    size_mb: 697,
    quality_tier: 5,
    quality_label: 'Excellent',
    languages_summary: 'English',
    recommended: false,
    downloaded: false,
    file_name: 'parakeet-unified-en-0.6b-Q8_0.gguf',
    download_url: null,
    license: 'NVIDIA Open Model License'
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    provider: 'local',
    model_type: 'whisper',
    size_mb: 845,
    quality_tier: 5,
    quality_label: 'Excellent',
    languages_summary: '99+ languages',
    recommended: false,
    downloaded: false,
    file_name: 'whisper-large-v3-turbo-Q8_0.gguf',
    download_url: null,
    license: 'MIT'
  },
  {
    id: 'sense-voice-zh-en-ja-ko-yue',
    label: 'SenseVoice',
    provider: 'local',
    model_type: 'senseVoice',
    size_mb: 241,
    quality_tier: 4,
    quality_label: 'Very good',
    languages_summary: 'ZH, EN, JA, KO, YUE',
    recommended: false,
    downloaded: false,
    file_name: 'SenseVoiceSmall-Q8_0.gguf',
    download_url: null,
    license: 'FunASR Model License'
  },
  {
    id: 'whisper-tiny',
    label: 'Whisper Tiny',
    provider: 'local',
    model_type: 'whisper',
    size_mb: 44,
    quality_tier: 2,
    quality_label: 'Fair',
    languages_summary: '99+ languages',
    recommended: false,
    downloaded: true,
    file_name: 'whisper-tiny-Q8_0.gguf',
    download_url: null,
    license: 'Apache-2.0'
  },
  {
    id: 'openai-gpt-transcribe',
    label: 'GPT Transcribe',
    provider: 'openai',
    model_type: 'openai',
    size_mb: 0,
    quality_tier: 5,
    quality_label: 'Cloud',
    languages_summary: 'Multilingual',
    recommended: false,
    downloaded: false,
    file_name: null,
    download_url: null,
    license: null
  },
  {
    id: 'openai-compatible',
    label: 'OpenAI-compatible',
    provider: 'openai-compatible',
    model_type: 'openai',
    size_mb: 0,
    quality_tier: null,
    quality_label: 'Custom endpoint',
    languages_summary: 'Multilingual',
    recommended: false,
    downloaded: false,
    file_name: null,
    download_url: null,
    license: null
  }
];

function previewProviderAccounts(): ProviderAccountsSnapshot {
  const st = getPreviewState();
  const orderClaude = st.config.accounts.provider_order.claude ?? [];
  const orderCodex = st.config.accounts.provider_order.codex ?? [];
  return {
    claude: orderClaude.map((id) => ({
      id,
      provider: 'claude',
      email: 'dev@keel.local',
      display_name: st.config.accounts.managed_display_names.claude?.[id] || null,
      organization: 'Personal',
      plan: 'max',
      config_dir: `~/.keel/accounts/claude/${id}`,
      is_active: st.config.accounts.active_managed_ids.claude === id
    })),
    codex: orderCodex.map((id) => ({
      id,
      provider: 'codex',
      email: 'dev@keel.local',
      display_name: st.config.accounts.managed_display_names.codex?.[id] || null,
      organization: null,
      plan: 'pro',
      config_dir: `~/.keel/accounts/codex/${id}`,
      is_active: st.config.accounts.active_managed_ids.codex === id
    })),
    detected: [
      {
        provider: 'claude',
        label: 'Claude Code',
        signed_in: true,
        email: 'dev@keel.local',
        plan: 'max',
        auth_source: '~/.claude',
        warning: null
      },
      {
        provider: 'codex',
        label: 'Codex',
        signed_in: true,
        email: 'dev@keel.local',
        plan: 'pro',
        auth_source: '~/.codex/auth.json',
        warning: null
      },
      {
        provider: 'antigravity',
        label: 'Antigravity CLI',
        signed_in: false,
        email: null,
        plan: null,
        auth_source: 'Official CLI',
        warning: null
      },
      {
        provider: 'cursor',
        label: 'Cursor',
        signed_in: false,
        email: null,
        plan: null,
        auth_source: 'Local Cursor profile',
        warning: null
      },
      {
        provider: 'copilot',
        label: 'GitHub Copilot',
        signed_in: false,
        email: null,
        plan: null,
        auth_source: '~/.config/github-copilot',
        warning: null
      },
      {
        provider: 'grok',
        label: 'Grok',
        signed_in: false,
        email: null,
        plan: null,
        auth_source: '~/.grok/auth.json',
        warning: null
      }
    ],
    secrets: Array.from(previewSecretMap.values()),
    system_claude_email: 'dev@keel.local',
    system_codex_email: 'dev@keel.local',
    codex_warning: null
  };
}

function mutatePreviewGit(
  worktreeId: string,
  relPath: string,
  mutate: (c: GitFileChange) => void
): GitWorktreeDetails {
  const st = getPreviewState();
  const details = st.gitByWorktree[worktreeId] ?? {
    branch: 'main',
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    changes: []
  };
  details.changes = details.changes.map((c) => {
    if (c.path !== relPath) return c;
    const copy = { ...c };
    mutate(copy);
    return copy;
  });
  st.gitByWorktree[worktreeId] = details;
  return { ...details };
}
