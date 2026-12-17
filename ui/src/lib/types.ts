export type AgentStatus = 'idle' | 'working' | 'needs-input' | 'done' | 'exited';

export interface SessionBufferStat {
  session_id: string;
  worktree_id: string;
  title: string;
  buffer_bytes: number;
  buffer_capacity: number;
}

export interface HudSnapshot {
  process_rss_bytes: number;
  total_tree_rss_bytes: number;
  process_cpu_percent: number;
  session_count: number;
  total_buffer_bytes: number;
  per_session_buffers: SessionBufferStat[];
}

export interface KeybindingsConfig {
  command_palette: string;
  new_tab: string;
  close_pane: string;
  split_right: string;
  split_down: string;
  zoom_pane: string;
  open_settings: string;
  toggle_git: string;
  toggle_files: string;
  dictation: string;
}

export interface AgentsConfig {
  default_surface: 'terminal' | 'chat' | string;
  default_agent: string;
  disabled_agents: string[];
  permission_default: string;
  permission_overrides: Record<string, string>;
  cmd_overrides: Record<string, string>;
  default_args: Record<string, string>;
  default_env: Record<string, Record<string, string>>;
  status_hooks_enabled: boolean;
  check_cli_updates: boolean;
  claude_subagent_navigation: boolean;
  workspace_trust_enabled: boolean;
  codex_share_history: boolean;
  codex_terminal_isolation: boolean;
  codex_shared_server_warning: boolean;
  auto_generate_tab_titles: boolean;
  delete_agent_history_with_workspace: boolean;
  computer_awake_mode: 'off' | 'agent' | 'on' | string;
  prompt_cache_timer_enabled: boolean;
  prompt_cache_ttl_ms: number;
  local_runtime: string;
  wsl_distro: string | null;
}

export interface AccountsConfig {
  automatic_switching: boolean;
  local_runtime: string;
  wsl_distro: string | null;
  provider_order: Record<string, string[]>;
  active_managed_ids: Record<string, string>;
  managed_display_names: Record<string, Record<string, string>>;
  claude_usage_polling: boolean;
  claude_switch_running_sessions: 'ask' | 'restart' | 'keep' | string;
  gemini_cli_oauth_enabled: boolean;
  minimax_endpoint: 'overseas' | 'cn' | string;
  minimax_group_id: string;
  minimax_usage_models: string;
  opencode_workspace_id: string;
  zcode_plan_site: 'zai' | 'bigmodel' | string;
}

export interface OrchestrationConfig {
  nested_worker_max_depth: number;
  worker_auto_release_enabled: boolean;
  coordinator_approvals_enabled: boolean;
}

export interface VoiceDictationTerm {
  term: string;
  heard_as: string | null;
}

export interface VoiceConfig {
  enabled: boolean;
  mode: 'auto' | 'hold' | 'toggle' | string;
  model_source: 'local' | 'cloud' | string;
  stt_model: string;
  dictation_language: string;
  microphone_device_id: string | null;
  microphone_device_label: string | null;
  stop_after_silence_seconds: number | null;
  remove_filler_words: boolean;
  dictation_repo_name_hint: boolean;
  dictation_terms: VoiceDictationTerm[];
  ai_cleanup: boolean;
  ai_cleanup_agent: string | null;
  ai_cleanup_consent_agent: string | null;
  ai_cleanup_instructions: string;
  dictation_correction_word: string;
  speech_gpu: 'auto' | 'off' | string;
  unload_model_after_minutes: number | null;
  openai_compatible_base_url: string;
  openai_compatible_model: string;
}

export interface OnboardingConfig {
  completed_steps: string[];
  dismissed_sidebar_prompt: boolean;
  workspace_setup_script: string;
}

export interface AppConfig {
  theme: 'dark' | 'light';
  font_family: string;
  font_size: number;
  scrollback_cap_bytes: number;
  notifications_muted: boolean;
  default_shell: string | null;
  terminal_right_click_action: 'menu' | 'paste' | string;
  terminal_copy_on_select: boolean;
  terminal_confirm_multiline_paste: boolean;
  keybindings: KeybindingsConfig;
  agent_presets: AgentPreset[];
  agents: AgentsConfig;
  accounts: AccountsConfig;
  orchestration: OrchestrationConfig;
  voice: VoiceConfig;
  onboarding: OnboardingConfig;
}

export interface OnboardingStepState {
  id: string;
  section: 'milestone' | 'setup' | string;
  title: string;
  subtitle: string;
  description: string;
  done: boolean;
}

export interface OnboardingProgressSnapshot {
  done_count: number;
  total: number;
  first_incomplete_step_id: string | null;
  steps: OnboardingStepState[];
}

export interface AgentCatalogStatus {
  id: string;
  name: string;
  command: string;
  installed: boolean;
  resolved_path: string | null;
  supported_permissions: string[];
  default_full_access_flag: string | null;
  docs_url: string;
  install_command?: string | null;
  install_available?: boolean;
}

export interface AgentCatalogResponse {
  catalog: AgentCatalogStatus[];
  wsl_supported: boolean;
  wsl_distros: string[];
}

export interface ManagedProviderAccount {
  id: string;
  provider: string;
  email: string;
  display_name: string | null;
  organization: string | null;
  plan: string | null;
  config_dir: string;
  is_active: boolean;
}

export interface DetectedProviderStatus {
  provider: string;
  label: string;
  signed_in: boolean;
  email: string | null;
  plan: string | null;
  auth_source: string | null;
  warning: string | null;
}

export interface ProviderSecretStatus {
  key: string;
  configured: boolean;
  hint: string | null;
  protection: string;
}

export interface ProviderAccountsSnapshot {
  claude: ManagedProviderAccount[];
  codex: ManagedProviderAccount[];
  detected: DetectedProviderStatus[];
  secrets: ProviderSecretStatus[];
  system_claude_email: string | null;
  system_codex_email: string | null;
  codex_warning: string | null;
}

export interface AgentSkillTargetCoverage {
  agent_id: string;
  agent_name: string;
  skill_dir: string;
  installed: boolean;
  agent_cli_detected: boolean;
}

export interface AgentSkillStatus {
  id: string;
  name: string;
  description: string;
  installed: boolean;
  targets: AgentSkillTargetCoverage[];
  install_command: string;
}

export interface ComputerUsePermissionState {
  id: string;
  label: string;
  status: 'granted' | 'not-granted' | 'unsupported' | string;
  detail: string;
}

export interface ComputerUseStatus {
  platform: string;
  ready: boolean;
  execution_policy: string;
  permissions: ComputerUsePermissionState[];
  probe_summary: string | null;
}

export interface SpeechModelInfo {
  id: string;
  label: string;
  provider: string;
  model_type: string;
  size_mb: number;
  quality_tier: number | null;
  quality_label: string;
  languages_summary: string;
  recommended: boolean;
  downloaded: boolean;
  file_name: string | null;
  download_url: string | null;
  license: string | null;
}

export interface DictationProcessResult {
  rms: number;
  peak: number;
  wav_bytes: number;
  raw_transcript: string;
  cleaned_transcript: string;
  provider_used: string;
  elapsed_ms: number;
}

export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  last_opened_ms: number;
  kind?: 'git' | 'folder' | string;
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

export type LaunchMode = 'via-shell' | 'direct';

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
  exit_code?: number | null;
  launch_mode?: LaunchMode | null;
  resolved_command?: string | null;
}

export interface TerminalDiagnostics {
  session_id: string;
  worktree_id: string;
  title: string;
  launch_mode: string;
  program: string;
  resolved_command: string;
  args: string[];
  cwd: string;
  final_env_keys: string[];
  cols: number;
  rows: number;
  bytes_in: number;
  bytes_out: number;
  last_resize: string | null;
  last_queries: string[];
  exit_code: number | null;
  spawn_error: string | null;
  last_output_lines: string[];
  exited_early: boolean;
  uptime_ms: number;
  renderer?: 'webgl' | 'dom' | string;
}

export type PromptMode = 'positional' | 'flag' | 'stdin' | 'none';

export interface AgentPreset {
  id: string;
  name: string;
  command: string;
  args: string[];
  launch_mode?: LaunchMode | null;
  env: Record<string, string>;
  icon: string;
  prompt_mode: PromptMode;
  prompt_flag: string | null;
  resume_args?: string[];
  yolo_args?: string[];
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

export interface QuickOpenQueryTarget {
  path_query: string;
  line: number | null;
  column: number | null;
}

export interface QuickOpenFileMatch {
  name: string;
  path: string;
  abs_path: string;
  score: number;
  indices: number[];
}

export interface QuickOpenSearchResult {
  target: QuickOpenQueryTarget;
  is_absolute_path: boolean;
  total_matches: number;
  matches: QuickOpenFileMatch[];
}

export interface BootstrapPayload {
  app_name: string;
  protocol_version: number;
  theme: 'dark' | 'light';
  notifications_muted: boolean;
  config: AppConfig;
  config_path: string | null;
  hud: HudSnapshot;
  shells: ShellOption[];
  presets: AgentPreset[];
  projects: ProjectInfo[];
  worktrees: WorktreeInfo[];
  sessions: TerminalSessionInfo[];
  layouts: Record<string, string>;
}

export interface FileLock {
  id: string;
  project_id: string;
  worktree_id: string;
  path: string;
  session_id: string | null;
  owner: string;
  acquired_ms: number;
}

export type EngineEvent =
  | { kind: 'file_locks_changed'; project_id: string }
  | { kind: 'session_created'; session: TerminalSessionInfo }
  | {
      kind: 'session_closed';
      session_id: string;
      exit_code: number | null;
      diagnostics?: TerminalDiagnostics | null;
    }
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
