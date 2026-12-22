<div align="center">

<br />

<img src="docs/assets/keel-logo.png" width="84" height="84" alt="Keel logo" />

<h1>Keel</h1>

<p>
  <a href="https://github.com/shubhamrawat-gh/rusted-orca/releases/download/v0.1.8/Keel_0.1.8_x64-setup.exe"><strong>Download Keel 0.1.8 for Windows x64</strong></a>
  &nbsp;·&nbsp; <a href="https://shubhamrawat-gh.github.io/keel-website/download/">Download page</a>
  &nbsp; &middot; &nbsp; <a href="https://github.com/shubhamrawat-gh/keel-website">Website source</a>
  &nbsp;·&nbsp; <a href="https://github.com/shubhamrawat-gh/rusted-orca/releases/tag/v0.1.8">Release notes and SHA-256</a>
</p>

<p>
  <strong>A Rust-native workspace for orchestrating parallel CLI coding agents across isolated git worktrees.</strong>
</p>

<p>
  <a href="#overview">Overview</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#benchmarks">Benchmarks</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#cli">CLI</a> &nbsp;·&nbsp;
  <a href="#configuration">Configuration</a>
</p>

<br />

<img src="docs/assets/status-pulse.svg" alt="Keel runtime telemetry: 11.5 MiB engine RSS, 0.90 ms p50 echo, 60 KiB per hidden terminal, 4.07 MiB installer" />

<br /><br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workspace-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workspace-light.png" />
  <img src="docs/assets/workspace-dark.png" width="100%" alt="Keel multi-worktree agent and terminal workbench" />
</picture>

<p>
  <sub>Isolated git worktrees, hardware-accelerated split terminals, event-driven git review, and a live Resource HUD.</sub>
</p>

</div>

<br />

## Overview

Keel separates terminal ownership, git execution, agent telemetry, and persistence into a pure-Rust engine (`crates/engine-*`), leaving the desktop interface and CLI as thin, replaceable clients.

| Capability | Design |
|---|---|
| **Isolated Worktrees** | Recent-first project registry in SQLite WAL (`state.sqlite`), porcelain-v2 worktree lifecycle, branch and ahead/behind tracking, and natural worktree ordering. |
| **Engine-Owned Terminals** | Native ConPTY and POSIX PTY sessions (`portable-pty`) owned in Rust with `4 MiB` fixed ring buffers, raw binary `Vec<u8>` Tauri IPC streaming, uncontended flush fast-paths, infinite H/V binary splits, and WebGL rendering strictly on visible panes. |
| **Agent Orchestration** | Built-in presets for `claude`, `codex`, `antigravity`, `cursor`, `opencode`, `aider`, and `shell`, multi-worktree **Fan-Out**, real-time OSC/BEL/regex status detection (`idle` · `working` · `needs-input` · `done` · `exited`), nested worker depth guards, and local CLI skill installation. |
| **Zero-Polling Workspace** | Event-driven `notify` watcher (`250 ms` debounce), file & hunk-level Git stage/unstage/discard, lazy CodeMirror 6 (`Mod+S`), fuzzy Jump & Quick-Open palettes (`Mod+K`, `Mod+P` with `path:line:col`), DPAPI-sealed provider keys, and hot-reloaded TOML configuration. |
| **Local-First Control** | Cross-platform JSON-RPC control (`keel` CLI) over user-scoped Windows named pipes or Unix domain sockets, paired with zero runtime telemetry. |

---

## Architecture

<div align="center">
  <img src="docs/assets/worktree-flow.svg" width="100%" alt="Keel architecture flow from isolated worktrees through engine-core to Tauri UI and CLI" />
</div>

<br />

Keel compiles as a 9-crate Rust workspace (`unsafe_code = "deny"`, `mimalloc` global allocator) paired with a React 19 + TypeScript + Tailwind CSS v4 + Zustand v5 frontend.

| Component | Responsibility |
|---|---|
| `crates/engine-protocol` | Versioned typed RPC envelopes (`PROTOCOL_VERSION`), IPC framing, and shared domain events |
| `crates/engine-store` | Hot-reloaded TOML configuration (`config.toml`), SQLite WAL state (`state.sqlite`), and sealed provider secret storage |
| `crates/engine-pty` | Dedicated OS blocking-read threads per PTY, `4 MiB` ring buffers, `8 ms / 64 KiB` bulk coalescing, and multi-shell discovery |
| `crates/engine-git` | Argument-array `git` runner, porcelain-v2 parsers, and bounded unified/split diff & hunk engine |
| `crates/engine-agents` | Embedded TOML presets, OSC/ANSI/regex status tracker, permission mapping, fan-out planning, and worker depth guards |
| `crates/engine-core` | UI-agnostic `Engine`, debounced `notify` filesystem watchers, confined file explorer, quick-open ranking, voice/account helpers, and Resource HUD |
| `crates/engine-ipc` | Cross-platform local named-pipe / Unix-domain-socket JSON-RPC server |
| `crates/app` | Tauri v2 desktop binary (`keel-app`) with raw binary terminal channels and strict CSP |
| `crates/keel-cli` | Native terminal UI and workspace commands (`keel`) |
| `ui/` | React 19 + Vite + `xterm.js` 6 (WebGL on visible panes) + lazy-loaded CodeMirror 6 |

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the threading model and security boundaries, and [`docs/PORTED_UNITS.md`](docs/PORTED_UNITS.md) for verified recorded-parity fixtures.

---

## Benchmarks

Measured on the Release LTO build (`opt-level = 3`, `lto = "fat"`, `codegen-units = 1`, `strip = true`, `mimalloc`) on Windows 11 (`x86_64`). Full methodology and process-tree attribution live in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

| Metric | Budget | Measured |
|---|---|---|
| **Startup (window / live IPC)** | `< 700 ms` | **`85 ms`** window / **`551 ms`** IPC *(median)* |
| **Pure Rust Engine RSS (idle / 4 terms)** | `< 40 MB` | **`11.53 MiB`** idle / **`17.41 MiB`** (4 terms) |
| **Extra RAM per Hidden Terminal** | `< 3 MB` | **`60.0 KiB`** engine / **`192 KiB`** host |
| **Keystroke-to-Echo Latency** | `< 16 ms` (`p95`) | **`0.90 ms`** (`p50`) / **`16.42 ms`** (`p95`) · **`0.89 ms`** during flood |
| **100 MiB ConPTY Stream Flood** | Bounded ring, responsive | **`115.34 MB`** in `6.72 s` · ring capped at **`4.00 MiB`** |
| **8-Terminal Concurrent Soak (`10 s`)** | Zero leaks / crashes | **`648`** writes · **`0`** exits · **`+56 KiB`** RSS drift |
| **Release Artifacts** | `< 30 MB` | **`4.07 MiB`** NSIS setup · **`11.54 MiB`** `keel-app` + **`1.05 MiB`** `keel` |

Reproduce locally:

```powershell
# Windows 11
powershell -ExecutionPolicy Bypass -File scripts/bench.ps1 -SoakSecs 10
```

```bash
# macOS / Linux
bash scripts/bench.sh --soak-secs 10
```

---

## Quick Start

The Windows x64 installer includes the desktop app and CLI. New Keel terminals automatically use the bundled CLI. The installer is unsigned. Verify its SHA-256 against the release before running it.

To package both binaries on Windows with Tauri CLI 2 and the UI dependencies installed, run `pwsh -File scripts/package-windows.ps1`. The installer and its checksum appear under `release/bundle/nsis` in the Cargo target directory. The script removes its private Rust build directory when it finishes. Use `-KeepBuildCache` to reuse compiled dependencies or `-BundleOnly` to package an existing release build.

**Prerequisites:** Rust (`stable`, `rustfmt`, `clippy`), Node.js `24+`, `pnpm` `11+`, Git `2.25+`, and `ripgrep` (`rg`).

<details>
<summary>Platform WebView &amp; toolchain requirements</summary>

- **Windows 11:** WebView2 Runtime + MSVC Build Tools with Windows 10/11 SDK (or `x86_64-pc-windows-gnu` with WinLibs POSIX UCRT — see [`docs/DECISIONS.md`](docs/DECISIONS.md))
- **Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`
- **macOS:** Xcode Command Line Tools

</details>

```bash
# Install UI dependencies and launch desktop app in development mode
pnpm --dir ui install
cargo tauri dev
```

Build release binaries and platform installers:

```bash
pnpm --dir ui build
cargo build --workspace --release

# Optional platform installer bundle (NSIS/WiX, AppImage/deb, DMG/app)
cargo tauri build
```

---

## CLI

The `keel` CLI talks directly to the running desktop instance over a user-scoped Windows named pipe or Unix domain socket. Pass `--endpoint` (or set `KEEL_IPC_ENDPOINT`) to target a custom socket, and `--json` for machine-readable output.

<div align="center">
  <img src="docs/assets/cli-session.svg" width="100%" alt="Keel CLI workflow creating a worktree and launching Claude Code" />
</div>

<br />

```bash
keel status --json
keel worktree list [--project <PROJECT_ID>]
keel worktree create <BRANCH> [--project <PROJECT_ID>] [--base <REF>] [--label <LABEL>]
keel worktree delete <WORKTREE_ID> [--force]
keel agent launch <WORKTREE_ID> <PRESET_ID> [--prompt "<TASK>"]
keel term list [--worktree <WORKTREE_ID>]
keel term send <SESSION_ID> "<COMMAND>" [--enter]
keel term read <SESSION_ID> [--max-bytes 65536]
```

---

## Chat in the Windows app

Open a project and choose **Keel Chat** in the launch bar. Choose a provider, connect an API key and search for a model. The **+** menu also accepts a custom OpenAI-compatible endpoint. Use a base URL such as `http://localhost:11434/v1`. If model discovery is unavailable, type the exact model ID. The desktop and CLI share the provider catalog and Windows Credential Manager.

Chat sends the conversation to the selected endpoint. It does not read project files or execute tools. For coding agents, launch **OpenCode** or **Antigravity CLI** in the embedded terminal. They manage their own sign-in. See [provider details](docs/PROVIDERS.md).

## Orchestration

Open **Orchestration** next to **Command** in a project. The panel loads on demand.

- **Tasks** queues a prompt for any installed agent preset. Pick an optional prerequisite or file to back up first. Launch explicitly, check the result, then confirm completion to unlock dependents. Review any imported terminal text before sharing it.
- **Messages** is a project board. In a Keel terminal, run `keel mail "Build passed"` to post or `keel mail` to read recent posts. Use Refresh in the sidebar. These notes never execute as commands.
- **Memory** stores notes across a project's branches. Keel supplies them with agent launch prompts, native Codex turns and linked Keel Chat requests. In an existing terminal use `keel memory`. Keep secrets out.
- **History** resumes Keel Chat and Codex Native Chat for the current worktree. Keel stores messages, task results, notes and file snapshots locally in SQLite as plaintext. Delete records in the panel. Terminal agents retain their own conversation formats. Keel does not automatically capture raw terminal sessions.
- **Checkpoints** stores individual UTF-8 files up to 2 MiB. Preview a saved version before restoring. Keel verifies the current contents, honors editor locks and backs up displaced text. Deleted files, binary files and whole-project rewinds are outside this feature.
- **Compare** runs two agents in separate existing worktrees or inspects current changes. Load diffs to compare up to 20 changed files and 20,000 characters per tree. Draft a review in Keel Chat, inspect the diff and send it, or queue a CLI review. Fan-Out creates new isolated worktrees.

Keel Chat defaults to a fixed model. **Auto** uses recent models on the same provider endpoint, favoring reasoning models for reviews and debugging. The transcript meter estimates tokens from UTF-8 bytes. Older messages are shortened for large requests without changing saved history. Native Codex displays usage when reported. Terminal task estimates cover the prompt and saved handoff only. Each CLI controls its own model, context and permissions.

## Project file locks

Open **Files** with Ctrl+Shift+E (Cmd+Shift+E on macOS). Click the lock beside a file or in its editor header and choose the Keel editor or a running terminal. Click the status bar lock count to see owners across branches. Open a held lock to release it. **Release anyway** overrides another owner, so coordinate with them first.

The same relative path is reserved across all worktrees in one project. Other projects are independent. Plain folders work too. Keel blocks conflicting editor saves and Git discards, while reads and staging remain available. Terminal reservations end on release or exit. Editor locks last until released, their workspace is removed, or Keel exits. Locks live in the running engine and leave no files in your repository.

[View the Files panel with editor and agent locks](docs/assets/project-file-locks.png)

From a Keel terminal with the updated CLI on PATH, use project-relative paths, including for new files.

```sh
keel lock list --json
keel lock acquire src/main.rs
# Edit only if acquisition succeeded.
keel lock release src/main.rs
```

Keel supplies `KEEL_SESSION_ID` and `KEEL_WORKTREE_ID` to new terminals. From another shell, use `keel term list` and pass `--session <id>` to the lock command. A conflict returns a nonzero exit code. External tools can write directly to disk, so each worker must follow this protocol. The orchestration skill in Settings includes these instructions. Reinstall it to update a previously installed copy.

## Shortcuts

`Mod` maps to `Ctrl` on Windows/Linux and `Cmd` on macOS. Bindings are customizable via `config.toml` or the Settings view (`Mod+,`).

| Action | Default Binding | Config Key |
|---|---|---|
| Command Palette (`Search everything`) | `Mod+K` | `command_palette` |
| Quick Open File (`path:line:col`) | `Mod+P` | Built-in |
| Open Settings | `Mod+,` | `open_settings` |
| New Terminal Tab | `Mod+T` / `Mod+Shift+T` | `new_tab` |
| Create Worktree | `Mod+N` / `Mod+Shift+N` | Built-in |
| Split Pane Right / Down | `Mod+Shift+D` / `Alt+Shift+D` | `split_right` / `split_down` |
| Close Focused Pane | `Mod+W` / `Mod+Shift+W` | `close_pane` |
| Zoom / Unzoom Pane | `Mod+Shift+Z` / `Mod+Shift+Enter` | `zoom_pane` |
| Focus Neighboring Pane | `Mod+Alt+Arrow` / `Mod+[` `Mod+]` | Built-in |
| Toggle Left / Right Sidebar | `Mod+B` / `Mod+L` | Built-in |
| Toggle Source Control / Files | `Mod+Shift+G` / `Mod+Shift+E` | `toggle_git` / `toggle_files` |
| Search Terminal Scrollback | `Mod+F` | Built-in |
| Cycle Tabs / Worktrees | `Ctrl+Tab` / `Mod+Shift+Up/Down` | Built-in |
| Voice Dictation | `Alt+Space` | `dictation` |

---

## Configuration

Keel stores configuration in `%APPDATA%\keel\config.toml` on Windows, `~/.config/keel/config.toml` on Linux, and `~/Library/Application Support/keel/config.toml` on macOS (plus optional `agents.toml`). Edits hot-reload live without interrupting active terminals.

<details>
<summary>Example <code>config.toml</code> &amp; custom agent presets</summary>

```toml
theme = "dark" # or "light"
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
dictation = "Alt+Space"
```

Add or override agent definitions via `[[agent_presets]]` in `config.toml` or `[[presets]]` in `agents.toml` (`id`, `name`, `command`, `args`, `env`, `icon`, `prompt_mode = "positional" | "flag" | "stdin" | "none"`, `prompt_flag`, `working_patterns`, `needs_input_patterns`, `done_patterns`).

</details>

<details>
<summary>Verification &amp; CI quality gates</summary>

```bash
pnpm --dir ui install
node --test ui/tests/*.test.ts
pnpm --dir ui check && pnpm --dir ui build
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
bash scripts/check-rebrand.sh
```

</details>

---

## Documentation & License

| Document | Contents |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Crate dependency graph, threading model, and security boundaries |
| [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md) | Release LTO benchmark numbers and profiling notes |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Engineering decisions log |
| [`docs/PORTED_UNITS.md`](docs/PORTED_UNITS.md) | Recorded-parity verification ledger (`tests/fixtures/recorded/`) |
| [`docs/PHASE2.md`](docs/PHASE2.md) | Phase 2 roadmap |

Licensed under the MIT License. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for upstream MIT copyright and attribution notices.
