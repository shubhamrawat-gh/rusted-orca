export type AgentStatus = 'idle' | 'working' | 'needs-input' | 'done' | 'exited';

export interface HudSnapshot {
  process_rss_bytes: number;
  process_cpu_percent: number;
  session_count: number;
  total_buffer_bytes: number;
}

export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  last_opened_ms: number;
}

export interface WorktreeStatusSummary {
  branch: string;
  ahead: number;
  behind: number;
  dirty: boolean;
  changed_files: number;
}

export interface WorktreeInfo {
  id: string;
  project_id: string;
  label: string;
  path: string;
  branch: string;
  is_main: boolean;
  status: WorktreeStatusSummary;
}

export interface ShellOption {
  id: string;
  label: string;
  program: string;
  args: string[];
  is_default: boolean;
}

export interface TerminalSessionInfo {
  id: string;
  worktree_id: string;
  title: string;
  shell: string;
  cols: number;
  rows: number;
  buffer_bytes: number;
  buffer_capacity: number;
  agent_preset: string | null;
  agent_status: AgentStatus;
}

export type PromptMode = 'positional' | 'flag' | 'stdin' | 'none';

export interface AgentPreset {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  icon: string;
  prompt_mode: PromptMode;
  prompt_flag: string | null;
  working_patterns: string[];
  needs_input_patterns: string[];
  done_patterns: string[];
}

export interface FanOutLaunchItem {
  preset_id: string;
  worktree: WorktreeInfo;
  session: TerminalSessionInfo;
}

export interface FanOutResult {
  prompt: string;
  items: FanOutLaunchItem[];
}

export type GitChangeKind =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflicted';

export interface GitFileChange {
  path: string;
  old_path: string | null;
  kind: GitChangeKind;
  staged: boolean;
  unstaged: boolean;
}

export interface GitWorktreeDetails {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  changes: GitFileChange[];
}

export type DiffLineKind = 'context' | 'add' | 'delete';

export interface DiffLine {
  kind: DiffLineKind;
  old_line: number | null;
  new_line: number | null;
  text: string;
}

export interface DiffHunk {
  header: string;
  old_start: number;
  old_count: number;
  new_start: number;
  new_count: number;
  patch: string;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  old_path: string | null;
  staged: boolean;
  is_binary: boolean;
  truncated: boolean;
  hunks: DiffHunk[];
}

export interface FileTreeEntry {
  name: string;
  path: string;
  abs_path: string;
  is_dir: boolean;
  size: number;
}

export interface FileDocument {
  path: string;
  abs_path: string;
  content: string;
  size: number;
  truncated: boolean;
  is_binary: boolean;
}

export interface BootstrapPayload {
  app_name: string;
  protocol_version: number;
  theme: 'dark' | 'light';
  notifications_muted: boolean;
  hud: HudSnapshot;
  shells: ShellOption[];
  presets: AgentPreset[];
  projects: ProjectInfo[];
  worktrees: WorktreeInfo[];
  sessions: TerminalSessionInfo[];
  layouts: Record<string, string>;
}

export type EngineEvent =
  | { kind: 'session_created'; session: TerminalSessionInfo }
  | { kind: 'session_closed'; session_id: string; exit_code: number | null }
  | {
      kind: 'agent_status_changed';
      session_id: string;
      worktree_id: string;
      previous: AgentStatus;
      current: AgentStatus;
      title: string;
      notification_body?: string | null;
    }
  | {
      kind: 'agent_notification';
      session_id: string;
      worktree_id: string;
      status: AgentStatus;
      title: string;
      body: string;
    }
  | { kind: 'worktree_updated'; worktree: WorktreeInfo }
  | { kind: 'git_changed'; worktree_id: string }
  | { kind: 'hud_updated'; hud: HudSnapshot }
  | { kind: 'config_reloaded' };
