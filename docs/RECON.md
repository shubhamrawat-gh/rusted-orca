# Reference Architecture Reconnaissance

Behavioral and architectural study of the reference Electron/TypeScript ADE (`reference/`, MIT licensed). All product symbols and filenames from the reference are normalized with `<ref>` below so our repository stays strictly rebranded.

---

## 1. Process and IPC Model

- **Electron Main Process (`src/main/index.ts`):** Hosts app lifecycle, single-instance lock, deep-link URI handling, Windows std-handle setup, and ~95 IPC domains registered via eager and lazy handler groups (`registerMainProcessIpcHandlers`).
- **Preload Bridge (`src/preload/index.ts`):** Exposes `window.api` via `contextBridge.exposeInMainWorld`, bridging app, PTY, git, filesystem, worktrees, structured chat, embedded browser, emulator, ephemeral VMs, AI vault, hooks, skills, plugins, SSH, and layout APIs.
- **Utility Worker Host (`src/main/utility-worker-host/`):** Spawns an `Electron.utilityProcess` connected via `MessageChannelMain` to run `node:worker_threads` outside the main process's V8 heap limit, with 4 s startup timeout, exponential backoff (1–60 s), and 30 s idle teardown.
- **Detached PTY Daemon (`src/main/daemon/daemon-entry.ts`):** Owns live PTY sessions across UI restarts over Unix domain sockets or Windows named pipes, optionally delegating PTY spawning to a Rust helper (`native/<ref>-terminal-host`) speaking stdio JSON-RPC (`pty-bridge-v1`).
- **Loopback HTTP Hook Server (`src/main/agent-hooks/server/`):** Authenticated local HTTP POST server receiving live lifecycle and tool events from 23+ CLI agent integrations.
- **Local & Remote RPC Server (`src/main/runtime/rpc/server/`):** Listens on a local Unix socket / Windows named pipe for CLI automation and on WebSocket (`6768`/`6769`) for paired web/mobile clients.

## 2. Terminal Creation, Streaming, and Rendering

- **Spawning (`src/main/pty/`, `src/main/daemon/pty-subprocess/`):** Uses `node-pty` (or optional Rust PTY host). On Windows, selects `wsl.exe`, Git Bash, `pwsh.exe`/`powershell.exe` (with fallback chain `pwsh -> powershell -> cmd.exe`), or `cmd.exe`, wrapping startup to inject OSC 133 shell integration markers. On POSIX, resolves login shells (`zsh`, `bash`, `fish`, `sh`) and optionally wraps sessions in macOS TCC helpers or Linux systemd user scopes.
- **Buffering, Coalescing, and Backpressure:**
  - Daemon layer (`SessionOutputPlane`) coalesces chunks `< 64 KB` up to a `2 MB` pending buffer on a `2 ms` batch interval (`64 KB` bulk write slices; `32 MB` total hold cap).
  - Producer pause watchdogs (`SessionProducerPause`) halt PTY reads when downstream lags (`5 s` failsafe, `60 s` stall watchdog).
  - Main-to-renderer IPC flushes up to 2 chunks of `16 KB` every `2 ms`, splits around synchronized output sequences (DEC 2026), and pauses the PTY producer at `256 KB` in-flight (resuming at `32 KB`, capping renderer queue at `512 KB` per PTY / `8 MB` total).
- **UI Rendering & Re-attach:**
  - Uses `@xterm/xterm` with `FitAddon`, `SearchAddon`, `SerializeAddon`, `Unicode11Addon`, `WebLinksAddon`, and lazy `WebglAddon` / `LigaturesAddon` / `ImageAddon`.
  - Default desktop scrollback is `5,000` lines (`1,000`–`50,000`); daemon keeps a `1,000`-row `@xterm/headless` mirror for screen reads and cold-parked tab re-attach.
  - Inactive tabs are **cold-parked** (xterm DOM + WebGL context disposed) and rehydrated from serialized snapshots when revealed.

## 3. Projects and Git Worktrees

- **Model & Persistence:** `Project`, `Repo`, `Worktree`, and `WorktreeMeta` stored inside SQLite (`profile-state.db`, schema v3 using `node:sqlite` with a 256-entry LRU prepared statement cache). Supports both Git repositories and plain folder workspaces.
- **Naming & Paths:** Sanitizes worktree names (replaces emoji with shortcodes, preserves Unicode letters/numbers NFC-normalized, escapes Windows reserved device names, normalizes `-?.lock$` -> `-lock`, prepends optional branch prefix) and nests worktrees under `<workspaceRoot>/<repoName>/<sanitizedName>` with path-containment checks (`ensurePathWithinWorkspace`).
- **Status & Watching:** `WorktreeStatQueries` inspects `.git` metadata under bounded FS semaphores paired with `@parcel/watcher` (or native sidecar). Working-tree status runs `git status --porcelain=v2 -z` coalesced via single-flight leases to prevent redundant concurrent `git` spawns.

## 4. Agent Launch & Status Detection

- **Catalog:** 46+ TUI agent identifiers (`claude`, `codex`, `gemini`, `cursor`, `opencode`, `aider`, `copilot`, `amp`, `goose`, `cline`, `droid`, `kiro`, etc.).
- **Multi-Agent Execution:** Supports single-worktree launches, rapid "Create more" modal launches, multi-worker orchestration DAGs + mailbox (`run-create`, `worker-start`, `dispatch`, `send/check/reply`), and experimental Claude Agent Teams split panes.
- **4-Layer Detection & Precedence:**
  1. Managed loopback HTTP hooks (highest precedence, falls back after `120 s` silence).
  2. OSC `7501` / `9999` / `133` / `7` / `BEL` control sequences.
  3. Terminal title glyphs & patterns (`✳`, `✦`, `⏲`, `◇`, `✋`, Braille `U+2800..28FF`, quarter-circle `U+25D0..25D3`, and keywords `ready|idle|done`, `working|thinking|running`, `action required|permission|waiting`, with `3 s` stale working timeout).
  4. Screen/text JSON rule anchors + foreground OS process recognition (`node`/`python` wrappers and versioned binary names).
- **Notifications:** Arbitrates completion / `BEL` events via grace timers (hook `done` suppresses duplicate `BEL`) and dispatches native desktop + sound alerts gated by window focus and cooldowns.

## 5. Config, Persistence, Git Panel, Files, and CLI

- **Repo config (`ref.yaml`):** Setup/archive lifecycle scripts (hash-trusted), default terminal tabs, shared symlink directories, and VM recipes.
- **Keybindings (`~/.<ref>/keybindings.json`):** 100+ actions with platform-specific `Mod` (`Cmd` vs `Ctrl`) mapping and conflict diagnostics.
- **Git & Files:** Invokes system `git` CLI exclusively; computes diffs via `git` object/index reads + `diff` library; supports **file-level** staging/discard/commit (no hunk-level staging in the reference); virtualized file explorer (`@tanstack/react-virtual`) + `ripgrep` search + Monaco Editor & DiffViewer + Tiptap Markdown/PDF/CSV viewers.
- **CLI:** ~50 subcommand families communicating via newline-delimited JSON-RPC over a user-scoped Unix domain socket or Windows named pipe (`\\.\pipe\...`).

---

## 6. Feature Classification: Phase 1 / Later / Never

| Reference Feature | Disposition | Rationale |
|---|---|---|
| Local git repo registry (add/remove/recent-first) | **Phase 1** | Core workspace organization (M2) |
| Git worktree create/list/delete/rename + live status | **Phase 1** | Core isolation primitive (M2) |
| Multiple PTY sessions per worktree, tabs & infinite H/V splits | **Phase 1** | Core terminal workbench (M1/M3) |
| Zoom pane, keyboard pane navigation, drag resize | **Phase 1** | Essential split ergonomics (M3) |
| Engine-owned sessions, UI reload re-attach, bounded scrollback | **Phase 1** | Reliability & low RAM guarantee (M1/M3) |
| Windows 11 ConPTY multi-shell (pwsh, cmd, Git Bash, WSL) + macOS/Linux | **Phase 1** | First-class Windows + cross-platform parity (M1) |
| Scrollback search, copy/paste, bracketed paste, mouse, 24-bit color, OSC titles/links | **Phase 1** | Complete daily-driver terminal UX (M1) |
| TOML agent launcher presets (Claude, Codex, Gemini, Cursor, OpenCode, Aider, Shell) | **Phase 1** | Fast 1-click agent startup (M4) |
| Prompt fan-out to N chosen agents across N new worktrees side by side | **Phase 1** | High-leverage parallel workflow (M4) |
| Agent status detection (`idle/working/needs-input/done/exited`) + badges + notifications | **Phase 1** | Awareness across 5+ parallel agents (M4) |
| Git panel (changed files, unified/split diff, file + hunk stage/unstage, commit, discard) | **Phase 1** | Complete local review & commit loop; adds hunk staging (M5) |
| File tree + lazy-loaded CodeMirror 6 viewer/editor + drag path to terminal | **Phase 1** | Fast file inspection without Monaco overhead (M5) |
| Command palette / quick open (`Ctrl/Cmd+K`) with fuzzy matching | **Phase 1** | Keyboard-first navigation (M6) |
| Thin CLI (`keel`: `worktree`, `term`, `agent launch`, `status`) over local socket/pipe | **Phase 1** | Scriptable agent/user control (M6) |
| Single hot-reloaded TOML config + dark/light themes + keybindings | **Phase 1** | Clean minimal configuration (M6) |
| Status-bar Resource HUD (total RAM, CPU, per-session buffer size) | **Phase 1** | Continuous verification of lightweight budgets (M6) |
| SSH remote worktrees & remote daemon pairing | **Later (Phase 2)** | Valuable after local engine stabilizes; kept out to stay lean |
| WSL guest relay & distro-native file mirroring | **Later (Phase 2)** | Phase 1 supports WSL shell directly; full guest daemon waits for Phase 2 |
| Structured native chat / ACP transcript UI & AI Vault search | **Later (Phase 2)** | Phase 1 focuses on solid raw CLI agent terminals |
| Diff line annotations ("send review notes to agent") | **Later (Phase 2)** | Deferred per Phase 1 OUT spec |
| GitHub / GitLab / Linear / Jira issue & PR integrations | **Later (Phase 2)** | Deferred per Phase 1 OUT spec |
| Plugin sandbox, skills sharing, MCP manager | **Later (Phase 2)** | Deferred per Phase 1 OUT spec |
| Rich Markdown (Tiptap), PDF, Notebook, CSV viewers | **Later (Phase 2)** | CodeMirror 6 covers code/Markdown editing cleanly in Phase 1 |
| Scheduled bots, automations, Slack/Google connectors | **Later (Phase 2)** | Deferred beyond core workbench |
| Ephemeral cloud VM recipes | **Later (Phase 2)** | Out of scope for local desktop engine |
| Embedded Chromium browser & Design Mode | **Never** | Avoids bundling/driving Chromium inside a lightweight Rust ADE |
| Mobile companion app & cloud E2EE relay | **Never** | Out of core local desktop scope (or separate external project) |
| OS computer-use / screen capture drivers | **Never** | Security & scope boundary |
| Account switching / provider usage-quota scraping | **Never** | Fragile provider coupling; out of scope |
| Auto-updater | **Never** | Explicitly banned in Phase 1 / native package managers preferred |
| Telemetry, analytics, crash reporting (`posthog-node`) | **Never** | Explicitly banned (zero telemetry, zero runtime network calls) |
