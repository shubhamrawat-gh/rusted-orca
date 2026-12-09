# Keel Architecture

## 1. Design Principles

1. **Engine owns all state.** PTYs, bounded scrollback ring buffers, git status caches, agent state machines, and workspace layouts live inside the Rust `Engine` (`engine-core`). The UI is a replaceable view that can reload or detach/re-attach at any time without losing running sessions.
2. **UI-agnostic core.** None of the `engine-*` crates depend on Tauri or any webview API. A future native shell (GPUI, Iced, egui) can drive `Engine` directly.
3. **Typed cross-crate contracts.** Every boundary message between engine, Tauri shell, local IPC, and the `keel` CLI is defined in `engine-protocol` with an explicit `PROTOCOL_VERSION`.
4. **Zero JSON/base64 on the terminal hot path.** Raw PTY bytes move from blocking reader threads through bounded ring buffers and frame coalescers directly into Tauri v2 raw binary `ipc::Channel` payloads.
5. **Bounded memory everywhere.** Fixed-capacity byte ring buffers per terminal, bounded tokio channels with explicit backpressure/drop policies, bounded git diff payloads, and event-driven debounced filesystem watching (never polling loops).

## 2. Crate Dependency Diagram

```mermaid
flowchart TD
    app["crates/app (Tauri v2 shell, mimalloc, binary IPC)"]
    cli["crates/keel-cli (`keel` native CLI)"]
    ipc["crates/engine-ipc (Unix socket / Windows named pipe JSON-RPC)"]
    core["crates/engine-core (`Engine` handle, coordinator, HUD metrics)"]
    pty["crates/engine-pty (portable-pty, reader threads, ring buffers)"]
    git["crates/engine-git (porcelain parsers, diff model, git CLI ops)"]
    agents["crates/engine-agents (TOML presets, status detector, fan-out plans)"]
    store["crates/engine-store (TOML config hot-reload, SQLite WAL state)"]
    proto["crates/engine-protocol (versioned typed requests, events, errors)"]
    ui["ui/ (Svelte 5 + Vite + xterm.js + lazy CodeMirror 6)"]

    app --> core
    app --> ipc
    app --> proto
    app -. "raw binary IPC Channel" .- ui

    cli --> proto
    cli -. "local socket / named pipe JSON-RPC" .-> ipc

    ipc --> core
    ipc --> proto

    core --> pty
    core --> git
    core --> agents
    core --> store
    core --> proto

    pty --> proto
    git --> proto
    agents --> proto
    store --> proto
```

## 3. Process & Threading Model

- **Main desktop process (`keel-app`):**
  - Global allocator: `mimalloc` (`#[global_allocator]`).
  - Tokio multi-thread runtime with a small bounded worker pool (`worker_threads = 4`, bounded blocking pool) for git subprocesses, SQLite reads/writes, file watching, and local JSON-RPC socket handling.
  - **One dedicated OS blocking-read thread per active PTY** inside `engine-pty` (`std::thread::Builder`), avoiding tokio blocking-pool starvation under heavy output floods.
  - **Coalescing dispatcher:** batches PTY chunks every ~8-16 ms (or up to 64 KiB max frame) and pushes raw binary frames to subscribed UI channels; applies backpressure when the channel fills without dropping bytes from the session's authoritative ring buffer.
  - **WebView2 / WebKit / WebKitGTK UI (`ui/`):** mounts `xterm.js` (with WebGL addon capped to visible panes only; canvas/DOM fallback) and lazily imports CodeMirror 6, diff viewer, and settings modules only when opened.

## 4. Data Flow & Persistence

- **Configuration (`config.toml`):** User-editable TOML file in the OS config directory (`%APPDATA%\keel\config.toml` on Windows, `~/.config/keel/config.toml` on Linux, `~/Library/Application Support/keel/config.toml` on macOS). Watched via `notify` with debouncing and hot-reloaded into `Engine`.
- **Workspace state (`state.sqlite`):** `rusqlite` (bundled SQLite) in `WAL` mode with `synchronous = NORMAL`, storing registered repositories, worktree labels/last-active timestamps, tab/split layout trees, and persisted workspace preferences.
- **File watching:** `notify` watches active worktree roots while filtering `.git` internals (except `HEAD` and `index` change signals), `node_modules`, `target`, and build artifact folders, feeding a debounced git status refresh pipeline.

## 5. Security Boundaries

- **Path canonicalization:** Every path received from UI commands or CLI RPCs is canonicalized and verified against registered repository/worktree roots before filesystem read/write or git execution.
- **Argument-array execution:** All git commands, shell launches, and agent commands execute via `Command::new(program).args(args)` without shell interpolation (`cmd.exe /c` or `sh -c` is never constructed from untrusted strings).
- **Tauri least privilege:** Strict Content Security Policy (`default-src 'self'`), minimal capability ACLs scoped strictly to app-defined IPC commands and window/notification permissions (no blanket `shell` or `fs` scope plugins).
- **Zero telemetry & zero network runtime calls:** No analytics, crash reporters, auto-updaters, or background HTTP requests exist in any crate or UI module.

## 6. Stage 3 native chat

The new chat crates are independent of Tauri. `keel-chat-proto` owns the versioned chat event envelope, while `engine-protocol` continues to carry workspace and terminal commands. `keel-registry` embeds a provider index and independent model blocks. The native CLI expands the index at first catalog access and expands a provider block only when its models are requested.

The current desktop shell is React after M9. Stage 3 Svelte chat surfaces will mount as lazy features at C3. Native chat provider connections and delegated vendor sessions follow [the authentication policy](AUTH_POLICY.md).
