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

export interface BootstrapPayload {
  app_name: string;
  protocol_version: number;
  theme: 'dark' | 'light';
  hud: HudSnapshot;
  shells: ShellOption[];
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
    }
  | { kind: 'worktree_updated'; worktree: WorktreeInfo }
  | { kind: 'hud_updated'; hud: HudSnapshot }
  | { kind: 'config_reloaded' };
