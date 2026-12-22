import { BENCHMARK_NUMBERS } from './benchmarks'

export type NavRoute = {
  path: string
  label: string
  short: string
  summary: string
}

export const NAV_ROUTES: NavRoute[] = [
  {
    path: '/',
    label: 'Overview',
    short: 'Home',
    summary: 'Rust workspace and live interactive terminal preview',
  },
  {
    path: '/workbench',
    label: 'Workbench',
    short: 'Workbench',
    summary: 'Split terminals, isolated worktrees, shortcuts, and git review',
  },
  {
    path: '/benchmarks',
    label: 'Benchmarks',
    short: 'Speed',
    summary: 'Release LTO numbers, M7 optimizations, and memory attribution',
  },
  {
    path: '/architecture',
    label: 'Architecture',
    short: 'Engine',
    summary: 'Rust crate topology, threading, binary IPC, and security',
  },
  {
    path: '/download',
    label: 'Download',
    short: 'Download',
    summary: 'Windows x64 installer, source builds and Cargo CLI setup',
  },
  {
    path: '/cli',
    label: 'CLI',
    short: 'CLI',
    summary: 'keel local JSON-RPC commands and source quickstart',
  },
  {
    path: '/docs',
    label: 'Docs',
    short: 'Docs',
    summary: 'TOML configuration, Phase 2 roadmap, FAQ, and licensing',
  },
]

export const PAGE_TITLES: Record<string, string> = {
  '/': 'Keel — Parallel agent workspace in pure Rust',
  '/workbench': 'Workbench — Keel',
  '/benchmarks': 'Benchmarks — Keel',
  '/architecture': 'Architecture — Keel',
  '/cli': 'CLI & Quickstart — Keel',
  '/download': 'Download — Keel',
  '/docs': 'Docs, Config & Roadmap — Keel',
}

export const UPSTREAM_ORCA_URL = 'https://github.com/stablyai/orca'
export const REPO_URL = 'https://github.com/shubhamrawat-gh/rusted-orca'
export const WINDOWS_VERSION = '0.1.8'
export const WINDOWS_FILENAME = `Keel_${WINDOWS_VERSION}_x64-setup.exe`
export const RELEASE_URL = `${REPO_URL}/releases/tag/v${WINDOWS_VERSION}`
export const WINDOWS_RELEASE = `${REPO_URL}/releases/download/v${WINDOWS_VERSION}/${WINDOWS_FILENAME}`
export const WINDOWS_DOWNLOAD = import.meta.env.VITE_WINDOWS_MIRROR === 'true'
  ? `${import.meta.env.BASE_URL}downloads/${WINDOWS_FILENAME}`
  : WINDOWS_RELEASE
export const MIT_URL = 'https://opensource.org/license/mit'

export const AGENTS = [
  {
    id: 'claude',
    name: 'claude',
    promptMode: 'positional',
    flag: '—',
    command: 'claude',
    note: 'Default positional prompt; tracks OSC titles and prompt waiting states.',
  },
  {
    id: 'codex',
    name: 'codex',
    promptMode: 'positional',
    flag: '—',
    command: 'codex',
    note: 'Isolated profile launch; skips daemon socket limits on Windows (--no-daemon).',
  },
  {
    id: 'antigravity',
    name: 'antigravity',
    promptMode: 'flag',
    flag: '-i',
    command: 'agy',
    note: 'Interactive prompt flag (-i) with real-time working/done classification.',
  },
  {
    id: 'cursor',
    name: 'cursor',
    promptMode: 'positional',
    flag: '—',
    command: 'cursor-agent',
    note: 'Runs inside a dedicated PTY bound to the target git worktree root.',
  },
  {
    id: 'opencode',
    name: 'opencode',
    promptMode: 'flag',
    flag: '--prompt',
    command: 'opencode',
    note: 'Supports structured prompt dispatch and OSC progress detection.',
  },
  {
    id: 'aider',
    name: 'aider',
    promptMode: 'flag',
    flag: '--message',
    command: 'aider',
    note: 'Clean git-diff friendly CLI execution without worktree index collisions.',
  },
  {
    id: 'shell',
    name: 'shell',
    promptMode: 'none',
    flag: '—',
    command: 'pwsh / zsh / sh',
    note: 'Bypassed regex fast-path at 11.1x higher ingestion speed for plain shells.',
  },
] as const

export const HEADLINE_METRICS = [
  {
    id: 'echo',
    label: 'Keystroke echo (p50)',
    value: BENCHMARK_NUMBERS.echoP50Ms,
    decimals: 2,
    suffix: ' ms',
    baseline: `${BENCHMARK_NUMBERS.echoPreM7Ms} ms before M7`,
    budget: '< 16 ms p95',
    delta: `${BENCHMARK_NUMBERS.echoSpeedup} faster`,
  },
  {
    id: 'rss',
    label: 'Rust engine RSS',
    value: BENCHMARK_NUMBERS.engineIdleMib,
    decimals: 2,
    suffix: ' MiB',
    baseline: `${BENCHMARK_NUMBERS.engine4TermsMib} MiB w/ 4 terms`,
    budget: '< 40 MB budget',
    delta: '3.5x under',
  },
  {
    id: 'hidden',
    label: 'Hidden terminal RAM',
    value: BENCHMARK_NUMBERS.hiddenEngineKib,
    decimals: 1,
    suffix: ' KiB',
    baseline: `${BENCHMARK_NUMBERS.hiddenHostKib} KiB host`,
    budget: '< 3 MB budget',
    delta: '50x under',
  },
  {
    id: 'installer',
    label: 'NSIS desktop setup',
    value: BENCHMARK_NUMBERS.installerMib,
    decimals: 2,
    suffix: ' MiB',
    baseline: `${BENCHMARK_NUMBERS.appBinaryMib} MiB app + ${BENCHMARK_NUMBERS.cliBinaryMib} MiB CLI`,
    budget: '< 30 MB budget',
    delta: '7.4x under',
  },
] as const

export const BENCHMARK_ROWS = [
  {
    metric: 'Cold boot time (window ready)',
    reference: `> ${BENCHMARK_NUMBERS.orcaBootMs.toLocaleString('en-US')} ms (6+ s) Electron Orca`,
    budget: '< 700 ms',
    measured: `${BENCHMARK_NUMBERS.coldBootMs} ms cold boot · ${BENCHMARK_NUMBERS.bootSpeedup}x faster`,
    status: 'PASS',
  },
  {
    metric: 'Rust engine RSS (idle)',
    reference: '~180-280 MB Electron main',
    budget: '< 40 MB',
    measured: `${BENCHMARK_NUMBERS.engineIdleMib} MiB (12,087,296 B)`,
    status: 'PASS',
  },
  {
    metric: 'Rust engine RSS (4 terminals)',
    reference: '-',
    budget: '< 40 MB engine',
    measured: `${BENCHMARK_NUMBERS.engine4TermsMib} MiB (18,259,968 B)`,
    status: 'PASS',
  },
  {
    metric: 'Desktop host RSS (keel-app.exe, 4 terms)',
    reference: '-',
    budget: 'Includes WebView2 COM',
    measured: '45.23 MiB (+0.85 MiB vs idle)',
    status: 'MEASURED',
  },
  {
    metric: 'Extra RAM per hidden terminal',
    reference: '~15-40 MB est.',
    budget: '< 3 MB',
    measured: '60.0 KiB engine / 192 KiB host',
    status: 'PASS',
  },
  {
    metric: 'Keystroke-to-echo latency',
    reference: '~25-80 ms est.',
    budget: '< 16 ms (p95)',
    measured: '0.90 ms p50 / 16.42 ms p95 (0.89 ms flood)',
    status: 'NEAR TARGET',
  },
  {
    metric: '100 MiB ConPTY stream flood',
    reference: '26 longtasks / 256 KB pause',
    budget: 'Bounded ring, responsive',
    measured: '115.34 MB in 6.72 s · ring capped at 4.00 MiB',
    status: 'PASS',
  },
  {
    metric: '8-terminal concurrent soak (10 s)',
    reference: '10% drift guard',
    budget: 'Zero leaks / crashes',
    measured: '648 writes · 0 exits · +56 KiB drift',
    status: 'PASS',
  },
  {
    metric: 'Release binary artifacts',
    reference: '~350-500 MB est.',
    budget: '< 30 MB',
    measured: '4.07 MiB NSIS · 11.54 MiB app + 1.05 MiB CLI',
    status: 'PASS',
  },
] as const

export const M7_OPTIMIZATIONS = [
  {
    id: 'pty-flush',
    title: 'Interactive PTY flush fast-path',
    file: 'crates/engine-pty/src/session.rs',
    before: '15.85 ms p50',
    after: '0.90 ms p50',
    speedup: '17.6x faster',
    detail:
      'Bypassed the 8 ms coalescing sleep (which quantized to Windows 15.625 ms timer ticks) when subscriber queues are uncontended and the previous frame was < 4 KiB. Flood-concurrent p95 dropped 18.1x from 16.17 ms to 0.89 ms.',
  },
  {
    id: 'osc-fastpath',
    title: 'Non-OSC bulk status fast-path',
    file: 'crates/engine-agents/src/status.rs',
    before: '218.54 ms / 100 MiB',
    after: '19.72 ms / 100 MiB',
    speedup: '11.1x faster',
    detail:
      'Skipped UTF-16 OSC scanning when output chunks lack ESC bytes, bypassed visible-text regex passes on plain shell sessions, and reused a single scratch_visible allocation across chunks.',
  },
  {
    id: 'hud-snapshot',
    title: 'Transient process-tree HUD scan',
    file: 'crates/engine-core/src/lib.rs',
    before: '5.11 ms / call',
    after: '3.83 ms / call',
    speedup: '25% faster · -290 KiB base',
    detail:
      'Scoped sysinfo CPU polling to self.inner.pid and computed child tree RSS on demand so Windows builds avoid retaining 300+ process entries in memory.',
  },
] as const

export const CLI_STARTUP_ROWS = [
  { measurement: 'First frame, cold', budget: '< 50 ms', win11: '45.1 ms (first sample)', linux: '17.1 ms mean (15 runs)' },
  { measurement: 'First frame, warm', budget: '< 20 ms', win11: '26.0 ms (22.0-30.1 ms)', linux: '4.1 ms (3.0-9.1 ms)' },
  { measurement: 'keel --version, warm', budget: '< 10 ms', win11: '25.3 ms (21.7-28.4 ms)', linux: '4.4 ms (2.1-20.8 ms)' },
] as const

export type CrateSpec = {
  name: string
  layer: 'host' | 'engine' | 'stage3' | 'ui'
  path: string
  role: string
  details: string
  invariants: string[]
  deps: string[]
}

export const CRATES: CrateSpec[] = [
  {
    name: 'engine-core',
    layer: 'engine',
    path: 'crates/engine-core',
    role: 'UI-agnostic Engine coordinator, debounced file watcher, quick-open ranking, and HUD metrics',
    details:
      'Owns active workspace state, coordinates PTYs, git worktrees, and agent lifecycles without touching Tauri or any WebView API. Any native UI (Tauri, CLI, future GPUI/wgpu) talks to Engine::handle.',
    invariants: ['Zero Tauri/WebView imports', 'Canonicalized path boundaries', 'Debounced notify watcher (250 ms)'],
    deps: ['engine-pty', 'engine-git', 'engine-agents', 'engine-store', 'engine-protocol'],
  },
  {
    name: 'engine-pty',
    layer: 'engine',
    path: 'crates/engine-pty',
    role: 'Dedicated OS reader threads per ConPTY/POSIX PTY with 4 MiB ring buffers and bulk coalescing',
    details:
      'Spawns one std::thread blocking reader per active PTY to keep the Tokio worker pool free during 100 MiB floods. Streams raw Vec<u8> binary frames with uncontended keystroke flush fast-paths.',
    invariants: ['4.00 MiB capped byte ring', '8 ms / 64 KiB bulk coalescing', 'Uncontended interactive bypass'],
    deps: ['engine-protocol', 'engine-platform'],
  },
  {
    name: 'engine-git',
    layer: 'engine',
    path: 'crates/engine-git',
    role: 'Argument-array git runner, porcelain-v2 parsers, worktree lifecycle, and hunk patch slicing',
    details:
      'Invokes git directly with explicit argument arrays (zero sh -c or cmd /c) so user hooks, signing, and credential helpers work identically. Bounds diffs to 1.5 MiB / 8,000 lines.',
    invariants: ['Zero shell interpolation', 'Porcelain-v2 -z parsing', 'File & hunk stage/unstage/discard'],
    deps: ['engine-protocol'],
  },
  {
    name: 'engine-agents',
    layer: 'engine',
    path: 'crates/engine-agents',
    role: 'Embedded TOML presets, OSC/BEL/regex status classifier, fan-out planning, and depth guards',
    details:
      'Classifies idle, working, needs-input, done, and exited states via OutputTap hooks without polling. Clears pre-transition buffers on state transitions so stale prompts never re-fire.',
    invariants: ['642/642 OSC recorded fixtures', 'Recursive fan-out depth guards', '11.1x plain-shell fast-path'],
    deps: ['engine-protocol'],
  },
  {
    name: 'engine-store',
    layer: 'engine',
    path: 'crates/engine-store',
    role: 'Hot-reloaded TOML configuration, SQLite WAL state persistence, and OS keychain secrets',
    details:
      'Persists recent projects, worktree labels, and split layout trees in bundled rusqlite WAL mode while watching config.toml and agents.toml for live edits without restarting sessions.',
    invariants: ['SQLite WAL (synchronous = NORMAL)', 'DPAPI / OS keyring sealed keys', 'Zeroize secret buffers'],
    deps: ['engine-protocol'],
  },
  {
    name: 'engine-ipc',
    layer: 'engine',
    path: 'crates/engine-ipc',
    role: 'Local Windows named-pipe and Unix-domain-socket JSON-RPC 2.0 server',
    details:
      'Exposes the running desktop Engine to keel CLI invocations over user-scoped local pipes/sockets with zero TCP port binding and zero network exposure.',
    invariants: ['User-scoped pipe / UDS only', 'Zero open TCP ports', 'Newline-delimited JSON-RPC'],
    deps: ['engine-core', 'engine-protocol'],
  },
  {
    name: 'engine-protocol',
    layer: 'engine',
    path: 'crates/engine-protocol',
    role: 'Versioned typed RPC envelopes (PROTOCOL_VERSION) and shared domain events',
    details:
      'Single contract boundary shared across the desktop shell, core engine, IPC server, and CLI binary so requests and events stay strongly typed.',
    invariants: ['Explicit PROTOCOL_VERSION', 'Typed request & event enums'],
    deps: [],
  },
  {
    name: 'engine-platform',
    layer: 'engine',
    path: 'crates/engine-platform',
    role: 'Cross-platform shell discovery, process-tree attribution, and OS path safety',
    details:
      'Discovers PowerShell, cmd, WSL distros, zsh, bash, and POSIX shells cleanly and abstracts Windows/Unix platform conventions.',
    invariants: ['No hardcoded host paths', 'Cross-platform Windows/macOS/Linux'],
    deps: [],
  },
  {
    name: 'app (keel-app)',
    layer: 'host',
    path: 'crates/app',
    role: 'Tauri v2 desktop binary with mimalloc global allocator, strict CSP, and raw binary PTY channels',
    details:
      'Delivers a 4.07 MiB NSIS installer and 11.54 MiB binary using raw binary ipc::Channel payloads for terminal output and strict Tauri ACL boundaries.',
    invariants: ['mimalloc #[global_allocator]', 'default-src self strict CSP', 'unsafe_code = deny'],
    deps: ['engine-core', 'engine-ipc', 'engine-protocol'],
  },
  {
    name: 'keel-cli (keel)',
    layer: 'host',
    path: 'crates/keel-cli',
    role: 'Native terminal UI, startup benchmark runner, and workspace CLI over local JSON-RPC',
    details:
      'Single binary compiling down to ~2.5 MB on Windows/Linux. Draws native terminal frames synchronously with Ratatui/Crossterm or dispatches workspace RPCs to keel-app.',
    invariants: ['Single unified binary', 'Machine-readable --json output', '2.00 ms provider index parse'],
    deps: ['engine-protocol', 'keel-registry', 'keel-chat-proto'],
  },
  {
    name: 'keel-registry & keel-chat-proto',
    layer: 'stage3',
    path: 'crates/keel-registry · crates/keel-chat-proto',
    role: 'Stage 3 compressed provider catalog and versioned native chat protocol',
    details:
      'Embeds compressed provider blocks inflated strictly on demand when requested by keel models or Stage 3 chat sessions. Decoupled from Tauri.',
    invariants: ['On-demand block inflation', 'Independent chat event envelope'],
    deps: ['keel-agent', 'keel-auth', 'keel-delegate', 'keel-mcp', 'keel-providers', 'keel-session', 'keel-tools'],
  },
  {
    name: 'ui/',
    layer: 'ui',
    path: 'ui/',
    role: 'React 19, Vite, xterm.js 6 (WebGL on visible panes), and lazy CodeMirror 6',
    details:
      'Stateless view layer connected via thin IPC adapters. Unmounts WebGL contexts when panes hide and lazy-loads CodeMirror 6 and DiffViewer only when opened.',
    invariants: ['WebGL strictly on visible panes', 'Lazy CodeMirror 6 & settings', 'Zero polling loops'],
    deps: ['app (raw binary IPC)'],
  },
]

export const SHORTCUTS = [
  { action: 'Command Palette (Search everything)', binding: 'Mod+K', key: 'command_palette', group: 'Navigation' },
  { action: 'Quick Open File (path:line:col)', binding: 'Mod+P', key: 'Built-in', group: 'Navigation' },
  { action: 'Open Settings', binding: 'Mod+,', key: 'open_settings', group: 'Navigation' },
  { action: 'New Terminal Tab', binding: 'Mod+T / Mod+Shift+T', key: 'new_tab', group: 'Terminals' },
  { action: 'Create Worktree', binding: 'Mod+N / Mod+Shift+N', key: 'Built-in', group: 'Worktrees' },
  { action: 'Split Pane Right / Down', binding: 'Mod+Shift+D / Alt+Shift+D', key: 'split_right / split_down', group: 'Panes' },
  { action: 'Close Focused Pane', binding: 'Mod+W / Mod+Shift+W', key: 'close_pane', group: 'Panes' },
  { action: 'Zoom / Unzoom Pane', binding: 'Mod+Shift+Z / Mod+Shift+Enter', key: 'zoom_pane', group: 'Panes' },
  { action: 'Focus Neighboring Pane', binding: 'Mod+Alt+Arrow / Mod+[ Mod+]', key: 'Built-in', group: 'Panes' },
  { action: 'Toggle Left / Right Sidebar', binding: 'Mod+B / Mod+L', key: 'Built-in', group: 'Navigation' },
  { action: 'Toggle Source Control / Files', binding: 'Mod+Shift+G / Mod+Shift+E', key: 'toggle_git / toggle_files', group: 'Git & Files' },
  { action: 'Search Terminal Scrollback', binding: 'Mod+F', key: 'Built-in', group: 'Terminals' },
  { action: 'Cycle Tabs / Worktrees', binding: 'Ctrl+Tab / Mod+Shift+Up/Down', key: 'Built-in', group: 'Worktrees' },
  { action: 'Voice Dictation', binding: 'Alt+Space', key: 'dictation', group: 'Agents' },
] as const

export type CliDemo = {
  id: string
  label: string
  cmd: string
  summary: string
  footer: string
  lines: { tone: 'muted' | 'bone' | 'jade' | 'rust' | 'slate'; text: string }[]
}

export const CLI_DEMOS: CliDemo[] = [
  {
    id: 'status',
    label: 'status',
    cmd: 'keel status --json',
    summary: 'Print live Rust engine memory, process tree RSS, CPU usage, and active terminal count.',
    footer: 'exit 0 · named pipe',
    lines: [
      { tone: 'muted', text: '{' },
      { tone: 'bone', text: '  "type": "status",' },
      { tone: 'bone', text: '  "protocol_version": 1,' },
      { tone: 'bone', text: '  "hud": {' },
      { tone: 'bone', text: '    "process_rss_bytes": 12087296,' },
      { tone: 'bone', text: '    "total_tree_rss_bytes": 397729792,' },
      { tone: 'bone', text: '    "process_cpu_percent": 1.4,' },
      { tone: 'bone', text: '    "session_count": 4,' },
      { tone: 'jade', text: '    "total_buffer_bytes": 440320' },
      { tone: 'bone', text: '  }' },
      { tone: 'muted', text: '}' },
    ],
  },
  {
    id: 'worktree',
    label: 'worktree',
    cmd: 'keel worktree create feat/rust-core --base main',
    summary: 'Create a linked porcelain-v2 git worktree and register it in the running workspace.',
    footer: 'exit 0 · worktree created',
    lines: [
      {
        tone: 'jade',
        text: 'Created worktree wt_04 (feat/rust-core) at C:\\Repos\\keel\\.worktrees\\feat-rust-core',
      },
      { tone: 'muted', text: '' },
      { tone: 'slate', text: '$ keel worktree list' },
      { tone: 'bone', text: 'wt_01  main            main            changed=2  C:\\Repos\\keel' },
      {
        tone: 'bone',
        text: 'wt_04  feat/rust-core  feat/rust-core  changed=0  C:\\Repos\\keel\\.worktrees\\feat-rust-core',
      },
    ],
  },
  {
    id: 'agent',
    label: 'agent',
    cmd: 'keel agent launch wt_04 claude --prompt "port the git panel"',
    summary: 'Start a configured CLI coding agent inside any registered worktree.',
    footer: 'exit 0 · session s_07',
    lines: [
      { tone: 'jade', text: 'Launched agent session s_07 in worktree wt_04 (claude)' },
      { tone: 'muted', text: '' },
      { tone: 'slate', text: '$ keel term list --worktree wt_04' },
      { tone: 'bone', text: 's_07  wt_04  Working  120x32  4096 B  claude' },
    ],
  },
  {
    id: 'term',
    label: 'term',
    cmd: 'keel term send s_07 "cargo test --workspace" --enter',
    summary: 'Send input to a running terminal or read its reconstructed VT100 screen.',
    footer: 'exit 0 · 23 bytes sent',
    lines: [
      { tone: 'jade', text: 'Sent 23 bytes to s_07' },
      { tone: 'muted', text: '' },
      { tone: 'slate', text: '$ keel term read s_07 --screen' },
      { tone: 'bone', text: '   Compiling engine-core v0.1.0 (C:\\Repos\\keel\\crates\\engine-core)' },
      { tone: 'jade', text: '    Finished `test` profile [unoptimized + debuginfo] target(s) in 1.42s' },
      { tone: 'bone', text: 'test result: ok. 28 passed; 0 failed; 0 ignored' },
    ],
  },
  {
    id: 'models',
    label: 'models',
    cmd: 'keel models openai',
    summary: 'List provider models from the built-in catalog without starting a network call.',
    footer: 'exit 0 · local catalog',
    lines: [
      { tone: 'bone', text: 'openai/gpt-5          GPT-5' },
      { tone: 'bone', text: 'openai/gpt-5-mini     GPT-5 Mini' },
      { tone: 'bone', text: 'openai/o3             o3' },
      { tone: 'jade', text: 'openai/codex-mini     Codex Mini' },
    ],
  },
]

export const CLI_COMMANDS = [
  { cmd: 'keel lock list --json', desc: 'See project file owners across worktrees from a Keel terminal.' },
  { cmd: 'keel lock acquire <PATH>', desc: 'Reserve a project-relative file for this terminal before editing.' },
  { cmd: 'keel lock release <PATH>', desc: 'Release this terminal’s reservation once the edit is complete.' },
  { cmd: 'keel status [--json]', desc: 'Print engine RSS, terminals, worktrees, and live IPC reachability.' },
  { cmd: 'keel worktree list [--project <ID>]', desc: 'List registered repositories and natural-ordered worktrees.' },
  { cmd: 'keel worktree create <BRANCH> [--project <ID>] [--base <REF>] [--label <LABEL>]', desc: 'Create a new git worktree and register it in SQLite WAL.' },
  { cmd: 'keel worktree delete <WORKTREE_ID> [--force]', desc: 'Remove an isolated worktree and clean up attached state.' },
  { cmd: 'keel agent launch <WORKTREE_ID> <PRESET_ID> [--prompt "<TASK>"]', desc: 'Start a configured coding agent inside a worktree PTY.' },
  { cmd: 'keel term list [--worktree <WORKTREE_ID>]', desc: 'Inspect active PTY sessions, dimensions, and byte ring usage.' },
  { cmd: 'keel term send <SESSION_ID> "<COMMAND>" [--enter]', desc: 'Write bytes directly into a running terminal session.' },
  { cmd: 'keel term read <SESSION_ID> [--max-bytes 65536]', desc: 'Read buffered terminal tail from the engine ring.' },
  { cmd: 'keel models [PROVIDER]', desc: 'Open or filter the compressed Stage 3 provider/model catalog.' },
  { cmd: 'keel --bench-startup', desc: 'Benchmark raw Ratatui first-frame flush latency.' },
] as const

export const CONFIG_TOML = `theme = "dark" # or "light"
font_family = "JetBrains Mono, Cascadia Code, Consolas, monospace"
font_size = 13
scrollback_cap_bytes = 4194304 # 4 MiB per PTY session
notifications_muted = false
# default_shell = "pwsh" # auto-detected when omitted

[keybindings]
command_palette = "Mod+K"
new_tab = "Mod+Shift+T"
close_pane = "Mod+Shift+W"
split_right = "Mod+Shift+D"
split_down = "Mod+Shift+E"
zoom_pane = "Mod+Shift+Z"
open_settings = "Mod+,"
toggle_git = "Mod+Shift+G"
toggle_files = "Mod+Shift+B"
dictation = "Alt+Space"`

export const AGENTS_TOML = `[[presets]]
id = "claude"
name = "Claude Code"
command = "claude"
args = []
prompt_mode = "positional"
working_patterns = ["Thinking", "Editing", "Running"]
needs_input_patterns = ["Allow", "Approve", "(y/n)"]
done_patterns = ["Done", "Completed"]

[[presets]]
id = "antigravity"
name = "Antigravity CLI"
command = "agy"
args = []
prompt_mode = "flag"
prompt_flag = "-i"`

export const ROADMAP_PRIORITIES = [
  {
    priority: 'Priority 1 · Footprint & Terminal Core',
    items: [
      {
        title: 'WebView2 tuning & optional wgpu viewport',
        detail:
          'Phase 1 showed the Rust core uses 11.5 to 17.7 MiB while Edge WebView2 uses ~328 MiB across 6 processes. Tuning WebView2 flags and testing a wgpu + alacritty_terminal viewport targets under 80 MB total RAM.',
      },
      {
        title: 'Rust-side VTE screen snapshots for cold re-attach',
        detail:
          'Complement the 4 MiB byte ring with deterministic screen grid snapshots so complex TUIs (Vim, Claude TUI) rehydrate instantaneously with kilobyte payloads.',
      },
      {
        title: 'Global workspace text search (ignore + grep-searcher)',
        detail:
          'Add Mod+Shift+F multi-file project grep backed directly by Rust ripgrep crates alongside Mod+P quick-open.',
      },
    ],
  },
  {
    priority: 'Priority 2 · Remote & OS Environments',
    items: [
      {
        title: 'SSH remote worktrees & headless keel-daemon pairing',
        detail:
          'Split engine-core cleanly over SSH/stdio or encrypted tunnels so local UI and CLI attach to remote Linux devboxes and keep long-running agents alive across laptop sleeps.',
      },
      {
        title: 'WSL guest mirroring & distro-aware indexing',
        detail:
          'Extend direct wsl.exe shell support with guest-side filesystem watching and fast UNC path translation.',
      },
      {
        title: 'Optional loopback hook bridge',
        detail:
          'Add opt-in local-socket structured hook endpoints for tool-call timelines alongside zero-config OSC/regex detection.',
      },
    ],
  },
  {
    priority: 'Priority 3 · Workflow & Orchestration',
    items: [
      {
        title: 'Diff line annotations ("Send review comment to agent")',
        detail:
          'Compose review comments directly on diff lines/hunks and inject structured feedback into the active worktree agent terminal.',
      },
      {
        title: 'Issue & PR provider connectors',
        detail:
          'Opt-in GitHub, GitLab, Linear, and Jira connectors to spin up worktrees from assigned issues and inspect CI checks.',
      },
      {
        title: 'Structured multi-agent task DAGs',
        detail:
          'Explicit task graphs and artifact handoff layered cleanly atop keel JSON-RPC and Fan-Out primitives.',
      },
    ],
  },
] as const

export const FAQS = [
  {
    question: 'What does Keel do?',
    answer:
      'Keel runs multiple CLI coding agents side by side, including Claude Code, Codex, and Antigravity. Each agent works in its own git branch worktree with split terminal panes and a git diff panel.',
  },
  {
    question: 'Does it eliminate Electron?',
    answer:
      'Yes. Electron apps bundle Chromium and Node.js. Keel uses a lightweight Tauri v2 desktop shell over a Rust engine (11.53 MiB idle) and reports OS WebView2 host memory separately alongside engine memory.',
  },
  {
    question: 'Which CLI coding agents work out of the box?',
    answer:
      'Built-in presets cover claude, codex, antigravity, cursor, opencode, aider, and your system shell. You can add custom tools or change flags in config.toml and agents.toml.',
  },
  {
    question: 'Does Keel modify my git repository or hooks?',
    answer:
      'No. Branches use standard git worktrees, so your git hooks, commit signing, and remotes keep working as usual. Workspace layout and history stay in a local SQLite database.',
  },
  {
    question: 'Does anything leave my machine?',
    answer:
      'No. Keel has no cloud account, no analytics, and no telemetry. Local CLI automation runs over your OS user named pipe or Unix domain socket, and API keys stay in the OS keychain.',
  },
  {
    question: 'Which operating systems are supported?',
    answer:
      'Windows x64 has a downloadable installer with the Keel CLI included. macOS and Linux also compile and run directly from source with stable Rust.',
  },
] as const
