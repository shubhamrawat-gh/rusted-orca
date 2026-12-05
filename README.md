# Keel

**Keel** (`keel`) is a fast, lightweight, Rust-native **Agent Development Environment (ADE)** for running multiple CLI coding agents in parallel across isolated git worktrees, with hardware-accelerated terminals, zero runtime telemetry, and local IPC control.

Built with a pure-Rust engine (`crates/engine-*`), **Tauri v2**, **Svelte 5**, **`xterm.js`** (WebGL on active panes only), and lazy-loaded **CodeMirror 6**.

---

## Core Capabilities (Phase 1)

- **Projects & Isolated Git Worktrees:** Recent-first repository registry persisted in SQLite WAL (`state.sqlite`); create, list, rename, refresh, and safely delete linked git worktrees with branch/dirty/ahead-behind counters.
- **Engine-Owned Terminals:** Native ConPTY (Windows 11) and POSIX PTY (`portable-pty`) sessions owned in Rust (surviving UI tab switches and reloads) with raw binary Tauri IPC streaming (`Vec<u8>`, zero JSON/base64 on the hot path), fixed per-session memory ring buffers (default `4 MiB`), multi-tab & infinite binary H/V splits, drag-resize, spatial pane navigation, pane zoom, WebGL rendering on visible panes only, bracketed paste, mouse reporting, 24-bit color, OSC titles/hyperlinks, and scrollback search.
- **Multi-Shell Support:** Auto-discovers PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, and WSL on Windows (`zsh`, `bash`, `fish`, `sh` on macOS/Linux).
- **TOML Agent Launcher & Side-by-Side Fan-Out:** Ships presets for Claude Code, Codex, Gemini CLI, Cursor Agent, OpenCode, Aider, and Shell (`presets.toml`, extendable via `config.toml` or `agents.toml`). One click launches an agent inside the active worktree, or **Fan-Out** sends one prompt to N chosen agents across N isolated new worktrees rendered side-by-side.
- **Real-Time Status & Notifications:** Tracks `idle | working | needs-input | done | exited` via OSC titles/spinners, OSC 9/777, standalone `BEL`, ANSI-stripped visible lines, and per-preset regexes; fires native OS notifications + toasts once per `NeedsInput` / `Done` transition (with mute toggle).
- **Git Review Panel & Hunk Staging:** Event-driven active-worktree file watcher (`notify-debouncer-mini`), staged/unstaged file lists, lazy unified + split diff viewer, file-level and **hunk-level** stage/unstage/discard (with confirmation), and commits executed via the system `git` CLI.
- **File Explorer & Lazy CodeMirror 6 Editor:** Confined worktree file browser with drag-path-to-terminal pasting and syntax-highlighted editor (`Ctrl+S` save).
- **Command Palette (`Mod+K`), Hot-Reloaded TOML Settings (`Mod+,`), CLI (`keel`), and Resource HUD:** Fuzzy quick-open across commands, worktrees, sessions, agents, and active files; hot-reloaded `config.toml`; local named-pipe / Unix-socket JSON-RPC CLI; and status-bar Resource HUD showing engine RSS, total process-tree RSS, CPU, and per-session buffer sizes.

---

## Prerequisites

- **Rust** (`stable` toolchain, Rust 2021+, `rustfmt`, `clippy`)
- **Node.js 24+** and **pnpm 11+**
- **Git 2.25+**
- **ripgrep (`rg`)** for CI checks (`scripts/check-rebrand.sh`)
- **Platform webview dependencies:**
  - **Windows 11:** WebView2 Runtime (built into Windows 11) + MSVC Build Tools with Windows 10/11 SDK (or `x86_64-pc-windows-gnu` with WinLibs POSIX UCRT ahead of legacy MinGW on `PATH`, plus `--use-temp-file` `windres` wrapper if workspace path contains spaces — see [`docs/DECISIONS.md`](docs/DECISIONS.md))
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`
  - **macOS:** Xcode Command Line Tools

---

## Quick Start & Development

```bash
# 1. Install frontend dependencies
pnpm --dir ui install

# 2. Launch desktop app in dev mode (or from repo root with cargo-tauri installed)
cargo tauri dev
```

Release binary & bundle build:

```bash
pnpm --dir ui build
cargo build --workspace --release
# Optional installer packaging (requires platform bundle tools: NSIS/WiX on Windows, AppImage/deb tools on Linux, Xcode on macOS):
cargo tauri build
```

---

## Verification & Benchmarking

Run all quality gates:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
node --test ui/tests/*.test.ts
pnpm --dir ui check && pnpm --dir ui build
bash scripts/check-rebrand.sh
```

Run the automated benchmark & 8-terminal soak suite (`docs/BENCHMARKS.md`):

```powershell
# Windows 11
powershell -ExecutionPolicy Bypass -File scripts/bench.ps1 -SoakSecs 10
```

```bash
# macOS / Linux
bash scripts/bench.sh --soak-secs 10
```

---

## User Guide

### Default Keyboard Shortcuts (`Mod` = `Ctrl` on Windows/Linux, `Cmd` on macOS)

| Action | Default Binding | Config Key |
|---|---|---|
| Open Command Palette | `Mod+K` | `command_palette` |
| Open Settings | `Mod+,` | `open_settings` |
| New Terminal Tab | `Mod+Shift+T` | `new_tab` |
| Split Pane Right | `Mod+Shift+D` | `split_right` |
| Split Pane Down | `Mod+Shift+E` | `split_down` |
| Close Focused Pane | `Mod+Shift+W` | `close_pane` |
| Zoom / Unzoom Pane | `Mod+Shift+Z` | `zoom_pane` |
| Toggle Git Panel | `Mod+Shift+G` | `toggle_git` |
| Toggle Files Explorer | `Mod+Shift+B` | `toggle_files` |
| Focus Neighboring Pane | `Mod+Alt+Arrow` | Built-in spatial navigation |
| Cycle Tabs | `Ctrl+Tab` / `Ctrl+Shift+Tab` | Built-in tab switcher |

### Hot-Reloaded TOML Configuration

Keel stores configuration in your OS config directory under `keel/config.toml` (for example `%APPDATA%\keel\config.toml` on Windows or `~/.config/keel/config.toml` on Linux) and optional custom presets in `keel/agents.toml`. Editing either file externally—or saving via the **Settings** modal (`Mod+,`)—hot-reloads changes live without killing running terminals:

```toml
theme = "dark" # or "light"
font_family = "JetBrains Mono, Cascadia Code, Consolas, monospace"
font_size = 13
scrollback_cap_bytes = 4194304 # 4 MiB per PTY session
notifications_muted = false
default_shell = "powershell" # optional: auto-detect if omitted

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
```

Custom or overridden presets can be added via `[[agent_presets]]` in `config.toml` or `[[presets]]` in `agents.toml` (`id`, `name`, `command`, `args`, `env`, `icon`, `prompt_mode = "positional" | "flag" | "stdin" | "none"`, `prompt_flag`, `working_patterns`, `needs_input_patterns`, `done_patterns`).

### `keel` CLI Control

The `keel` CLI communicates directly with the running Keel desktop instance over a user-scoped Windows named pipe or Unix domain socket (`--endpoint` or `KEEL_IPC_ENDPOINT` overrides the socket path; `--json` outputs machine-readable JSON):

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

## Workspace & Documentation Map

- `crates/engine-protocol` — Versioned RPC, IPC framing, and event schema
- `crates/engine-store` — Hot-reloaded TOML config (`config.toml`) and SQLite WAL persistence (`state.sqlite`)
- `crates/engine-pty` — ConPTY/PTY manager, fast-path reader & bounded ring buffers
- `crates/engine-git` — Porcelain-v2 parsers, bounded diff/hunk engine, worktree & `git` CLI runner
- `crates/engine-agents` — TOML agent presets, OSC/ANSI/regex status tracker, fan-out planning
- `crates/engine-core` — UI-agnostic `Engine`, file explorer backend, filesystem watchers, resource HUD
- `crates/engine-ipc` — Cross-platform local named-pipe / Unix-socket JSON-RPC server
- `crates/app` — Tauri v2 desktop binary (`keel-app`)
- `crates/cli` — Thin CLI binary (`keel`)
- `ui/` — Svelte 5 + Vite workbench UI
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Crate graph & IPC architecture
- [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md) — Release LTO benchmarks & budget comparison
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — Autonomous engineering decisions log
- [`docs/PORTED_UNITS.md`](docs/PORTED_UNITS.md) — `rust-anything` recorded-parity units ledger
- [`docs/PROGRESS.md`](docs/PROGRESS.md) — Per-milestone verification log
- [`docs/PHASE2.md`](docs/PHASE2.md) — Prioritized Phase 2 roadmap

---

## Licensing & Attribution

Licensed under the MIT License. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for upstream MIT copyright and attribution notices.
