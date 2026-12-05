# Keel Phase 1 Final Report

**Keel** (`keel`) delivers Phase 1 of a Rust-native, lightweight Agent Development Environment (ADE) built with a 9-crate Rust workspace, Tauri v2, Svelte 5, `xterm.js` (WebGL on visible panes only), and lazy-loaded CodeMirror 6.

---

## 1. Architecture Summary

Keel strictly decouples PTY/process ownership, git operations, agent tracking, persistence, and local IPC from the WebView UI ([`docs/ARCHITECTURE.md`](ARCHITECTURE.md)):

- **`engine-protocol`** — Versioned typed RPC envelopes (`RpcRequest` / `RpcResponse` / `EngineEvent` v1) and user-scoped IPC endpoint resolution (`KEEL_IPC_ENDPOINT`).
- **`engine-store`** — Hot-reloaded single TOML config (`config.toml` + optional `agents.toml`) and SQLite WAL persistence (`state.sqlite`) for recent-first projects, linked worktree labels, and split layouts.
- **`engine-pty`** — `portable-pty` (Windows ConPTY / POSIX PTY) session lifecycle, per-session fixed ring buffers (default `4 MiB`), interactive uncontended fast-path flushing, `8 ms` / `64 KiB` bulk coalescing, `512 KiB` backpressure, and Windows multi-shell auto-detection (`pwsh`, `powershell`, `cmd`, Git Bash, WSL).
- **`engine-git`** — Direct system `git` CLI execution via argument arrays (`git status --porcelain=v2 -z --branch`, `git worktree`, `git diff`, `git apply`, `git commit`) paired with pure-Rust porcelain parsers and bounded unified/hunk diff slicing (`1.5 MiB` / `8,000` lines).
- **`engine-agents`** — Embedded TOML presets (`claude`, `codex`, `gemini`, `cursor`, `opencode`, `aider`, `shell`), OSC `0/1/2/9/777` + standalone `BEL` + ANSI-stripped line regex state tracking (`idle | working | needs-input | done | exited`), single notification transitions, and collision-free fan-out branch planning.
- **`engine-core`** — UI-agnostic `Engine`, `ActiveWorktreeWatcher` (`notify-debouncer-mini`, `250 ms` debounce), `watch_config_dir` TOML hot-reloader, confined worktree file browser/editor backend (`2 MiB` cap), and process-tree Resource HUD.
- **`engine-ipc`** — Local named-pipe (Windows) / Unix-domain-socket JSON-RPC server (zero TCP sockets or runtime network calls).
- **`keel-app` & `cli` (`keel`)** — Tauri v2 desktop binary (`MiMalloc` global allocator, raw `Vec<u8>` PTY streaming channel) and standalone CLI client (`status`, `worktree`, `term`, `agent`).

---

## 2. Phase 1 Scope Compliance

All **IN-scope** features specified for Phase 1 are implemented cleanly:

1. **Projects & Worktrees:** Add/remove recent-first git repos, create/list/rename/safely delete linked git worktrees with branch, ahead/behind, dirty flag, and changed-file count.
2. **Terminals:** Multi-tab infinite binary splits, drag resize, spatial navigation (`Mod+Alt+Arrow`), zoom (`Mod+Shift+Z`), reload/tab-switch session preservation, bounded configurable scrollback caps, raw binary IPC, multi-shell Windows 11 support, copy/paste, bracketed paste, mouse reporting, 24-bit color, OSC titles/links, and scrollback search.
3. **Agent Launcher & Fan-Out:** 7 shipped TOML presets + custom overrides, 1-click worktree launch + prompt modes, N-agent Fan-Out across N isolated worktrees side-by-side.
4. **Status & Notifications:** Sidebar/pane badges, desktop + toast alerts once per `NeedsInput`/`Done` transition, global mute toggle.
5. **Git Panel & Files:** Event-driven refresh (zero polling), staged/unstaged lists, lazy unified + split diff viewer, file + hunk stage/unstage/discard with confirmation, commit flow, lazy file tree with drag-path-to-terminal, and lazy CodeMirror 6 editor (`Ctrl+S`).
6. **Command Palette, Settings, CLI & Resource HUD:** `Mod+K` fuzzy finder across commands/worktrees/terminals/agents/files, `Mod+,` lazy Settings modal synced with hot-reloaded `config.toml`, full `keel` CLI over local IPC, and Resource HUD displaying engine RSS, total process-tree RSS, CPU, and per-session buffer sizes.

Zero OUT-of-scope features (`SSH`, `WSL daemon`, `Tiptap`/`PDF`, `GitHub/Jira` bots, cloud VMs, embedded browser, telemetry, auto-updater) were included; they are prioritized for follow-up in [`docs/PHASE2.md`](PHASE2.md).

---

## 3. `rust-anything` Recorded Parity Ledger

Four pure-logic reference units were ported via `rust-anything` (`--kind wasm`) and integrated with archived recorded fixtures (`tests/fixtures/recorded/`) matching **1,539 / 1,539** recorded cases ([`docs/PORTED_UNITS.md`](PORTED_UNITS.md)):

- `shell-args.ts` -> `engine-agents` (`222/222` exact, `100%` coverage)
- `git-worktree-porcelain-parser.ts` + `git-cquoted-path.ts` -> `engine-git` (`231/231` exact, `98%` coverage)
- `branch-ref-label.ts` -> `engine-git` (`444/444` exact)
- `osc-title-extraction.ts` -> `engine-agents` (`642/642` exact, `95%` coverage)

Two additional candidates (`large-diff-render-limit.ts` and `text-match-ranges.ts`) were inspected and evaluated cleanly; idiomatic Rust / TypeScript implementations with `proptest` and unit suites were chosen and recorded in [`docs/DECISIONS.md`](DECISIONS.md) (#9, #10).

---

## 4. Verification & Benchmarks Summary

All verification suites ran cleanly on the final workspace state:

- `cargo +stable-x86_64-pc-windows-gnu fmt --check` — Passed (`0` diffs)
- `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings` — Passed (`0` warnings/errors, `unsafe_code = "deny"`)
- `cargo +stable-x86_64-pc-windows-gnu test --workspace` — Passed (`41` tests passing across `cli`, `cli_e2e`, `engine-agents`, `engine-core`, `engine-git`, `engine-ipc`, `engine-protocol`, `engine-pty`, `engine-store`, `keel-app`; `0` skipped)
- `node --test ui/tests/layout.test.ts ui/tests/fuzzy.test.ts` — Passed (`5` tests passing, `0` failed)
- `pnpm --dir ui check && pnpm --dir ui build` — `svelte-check`: `0 errors and 0 warnings`; Vite core chunk `132.60 kB` with lazy-loaded `CodeEditor` (`29.21 kB`), `codemirror-langs` (`620.84 kB`), `DiffViewer` (`6.11 kB`), and `SettingsModal` (`5.83 kB`)
- `cargo +stable-x86_64-pc-windows-gnu tauri build --target x86_64-pc-windows-gnu --bundles nsis --ci` — Passed (`Keel_0.1.0_x64-setup.exe` = **`4.07 MiB`** / `4,268,991 B`)
- `bash scripts/check-rebrand.sh` — Passed (`0` matches outside `reference/` and `THIRD_PARTY_NOTICES.md`)

**Key Measured Benchmarks ([`docs/BENCHMARKS.md`](BENCHMARKS.md)):**
- Startup (median of 3 runs): **`85 ms`** window creation / **`551 ms`** live IPC ready (`< 700 ms` budget **met**)
- Standalone Rust engine RSS: **`11.53 MiB`** idle / **`17.41 MiB`** w/ 4 terminals / **`60.0 KiB`** per hidden terminal (`< 40 MB` & `< 3 MB` budgets **met**)
- Keystroke-to-echo latency: **`0.90 ms`** median (`p50`), **`16.42 ms`** `p95` (`0.89 ms` `p95` during concurrent 100 MiB flood)
- 100 MiB ConPTY flood: **`115.34 MB`** drained in **`6.72 s`**, ring strictly capped at **`4.00 MiB`**, UI/concurrent probe unaffected
- 8-terminal `10 s` parallel soak: `648` concurrent writes, **`0`** dropped sessions, **`+56 KiB`** RSS delta
- Packaging: **`4.07 MiB`** NSIS Windows installer / **`11.54 MiB`** desktop executable + **`1.05 MiB`** CLI (`< 30 MB` budget **met**)

**Known Gaps & Next Steps:**
- **Windows 11 Multi-Process Working Set (`< 200 MB` budget):** While Keel's own Rust core (`17.41 MiB` for 4 terminals) and host process (`45.23 MiB`) are well below budget, Edge WebView2 (`~328 MiB` across 6 Chromium sandbox processes) + 4 Windows PowerShell 5.1 shells (`~83.4 MiB` each) bring total OS process-tree RAM on Windows 11 to `379.3 MiB` idle and `695.1 MiB` with 4 PowerShell shells. Addressing this via optional native `wgpu` rendering or WebView2 memory flags is prioritized first in [`docs/PHASE2.md`](PHASE2.md).
- **Local Toolchain Note:** On this workstation without the Windows 10/11 SDK installed, local builds compile cleanly via `stable-x86_64-pc-windows-gnu` (WinLibs POSIX UCRT + temp-file `windres` wrapper for spaces in workspace path), while GitHub Actions CI (`.github/workflows/ci.yml`) builds across `windows-latest` (MSVC + Tauri bundle), `ubuntu-latest`, and `macos-latest`.
