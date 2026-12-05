# Keel

A Rust-native, lightweight Agent Development Environment (ADE) built for running multiple CLI coding agents in parallel across isolated git worktrees.

## Prerequisites

- **Rust** (`stable` toolchain, Rust 2021+, `rustfmt`, `clippy`)
- **Node.js 24+** and **pnpm 11+**
- **Git 2.25+**
- **ripgrep (`rg`)** for codebase checks (`scripts/check-rebrand.sh`)
- **Platform webview dependencies:**
  - **Windows 11:** WebView2 Runtime (built into Windows 11) + MSVC Build Tools / Windows SDK (or `x86_64-pc-windows-gnu` with WinLibs POSIX UCRT ahead of legacy MinGW on `PATH`)
  - **Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`, `libssl-dev`
  - **macOS:** Xcode Command Line Tools

## Development

```bash
# 1. Install UI dependencies
pnpm --dir ui install

# 2. Launch the desktop app in development mode
cargo tauri dev
```

On Windows with the GNU toolchain (if Windows SDK for MSVC is not installed):

```powershell
$env:PATH = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin;" + $env:PATH
cargo +stable-x86_64-pc-windows-gnu tauri dev
```

## Build & Quality Gates

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --dir ui check && pnpm --dir ui build
bash scripts/check-rebrand.sh
```

Release build:

```bash
cargo tauri build
```

## Workspace Layout

- `crates/engine-protocol` — Versioned typed RPC/event definitions shared across engine, app, and CLI
- `crates/engine-store` — Hot-reloaded TOML configuration (`config.toml`) and SQLite WAL state (`state.sqlite`)
- `crates/engine-pty` — `portable-pty` session manager, dedicated reader threads, bounded ring buffers
- `crates/engine-git` — Porcelain git parsers, worktree lifecycle, diff structures, git CLI runner
- `crates/engine-agents` — TOML agent presets, status detection state machine, fan-out plans
- `crates/engine-core` — UI-agnostic `Engine` handle and resource HUD metrics
- `crates/engine-ipc` — Local Unix socket / Windows named pipe JSON-RPC server
- `crates/app` — Tauri v2 desktop shell (`mimalloc`, binary IPC channel)
- `crates/cli` — `keel` CLI thin client
- `ui/` — Svelte 5 + Vite workbench frontend

## Licensing & Attribution

Licensed under the MIT License. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for upstream attribution.
