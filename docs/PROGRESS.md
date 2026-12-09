# Progress Log

## Stage 0 — Reconnaissance, Baseline, Architecture & Tooling Plan

- Created new remote GitHub repository, initialized local `main` branch, added `reference/` to `.gitignore`, and shallow-cloned the upstream MIT reference repository into `reference/` without modifying it.
- Installed `rust-anything` (`5.1.1`) and `ripgrep` (`16.0.0`); ran `rust-anything setup` and `rust-anything doctor`.
- Ran `rust-anything analyze` across `reference/src/shared` (`616` units, `4,349` source files), `reference/src/cli` (`64` units, `562` source files), and `reference/src/main` (`1,342` units, `12,922` source files).
- Completed Stage 0 documents:
  - `docs/DECISIONS.md`
  - `docs/RECON.md`
  - `docs/BASELINE.md`
  - `docs/ARCHITECTURE.md`
  - `docs/RUST_ANYTHING_PLAN.md`
  - `docs/PORTED_UNITS.md`
  - `docs/DESIGN.md`

## Milestone M0 — Workspace, Shell Skeleton, CI & Rebrand Gate

- Scaffolded 9-crate Cargo workspace (`engine-protocol`, `engine-store`, `engine-pty`, `engine-git`, `engine-agents`, `engine-core`, `engine-ipc`, `app`, `cli`), Svelte 5 + Vite frontend (`ui/`), token design system (`ui/src/styles/tokens.css`), original SVG/ICO/PNG icons (`crates/app/icons/`), `.github/workflows/ci.yml`, `THIRD_PARTY_NOTICES.md`, and `scripts/check-rebrand.sh`.
- Verified `cargo tauri dev --no-watch` opens the `Keel` desktop window (`keel-app.exe` started cleanly, `WorkingSet64: 45,080,576` bytes / ~43.0 MiB in debug build; `Vite v6.4.6` ready in `812 ms`).
- Quality gates run and verified:
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`8` tests passed across workspace crates: `cli` `1`, `engine-agents` `1`, `engine-core` `1`, `engine-git` `1`, `engine-ipc` `1`, `engine-protocol` `1`, `engine-pty` `1`, `engine-store` `1`).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `41.80 kB` JS + `5.98 kB` CSS in `~500 ms`).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M1 — Single Terminal, Solid (ConPTY + Raw Binary IPC + xterm.js)

- **`rust-anything` port #1 (`parse_shell_args`):**
  - Bridged `reference/src/shared/shell-args.ts` using `--kind wasm` (`RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu`), recorded `222` inputs (including curated quote/backslash/whitespace cases, `100%` line coverage: `36/36`), passed `rust-anything diff` (`222/222 exact`) and `rust-anything gate` (`0` warnings, `0` unsafe code).
  - Integrated `parse_shell_args` into `crates/engine-agents/src/shell_args.rs` and archived all `222` cases in `tests/fixtures/recorded/shell_args/cases.jsonl` replayed by unit tests.
- **Engine & PTY/ConPTY session lifecycle (`engine-pty`, `engine-core`, `keel-app`):**
  - Implemented cross-platform host shell discovery (`engine-pty/src/shells.rs`): Windows `pwsh.exe` / `powershell.exe` / `cmd.exe` / Git Bash / WSL (rejecting zero-byte WindowsApps Store alias stubs that fail `CreateProcessW`) and Unix `$SHELL` / `zsh` / `bash` / `fish` / `sh`.
  - Implemented `PtyManager` (`engine-pty/src/session.rs`) with `portable-pty`, dedicated blocking reader threads (`16 KiB` chunks), bounded `ByteRingBuffer` (`4 MiB` default cap), `8 ms` / `64 KiB` coalescing flusher with immediate leading-frame delivery, `512 KiB` staged high-water Condvar backpressure (auto-clearing on detach/EOF), ConPTY initial `\x1b[6n` headless unblock, and lifecycle forwarding into `Engine` and `ResourceHudSnapshot`.
  - Exposed raw binary Tauri IPC in `crates/app/src/main.rs`: `attach_terminal` streams `Vec<u8>` frames via `tauri::ipc::Channel<tauri::ipc::Response>` (`ArrayBuffer` in WebView2, zero JSON/base64), and `write_terminal` consumes `tauri::ipc::InvokeBody::Raw` bytes (`x-session-id` header). Updated CSP (`connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost`) and bundle id (`dev.keel.desktop`).
- **Frontend (`ui/src/lib/TerminalPane.svelte`, `ui/src/App.svelte`, `ui/vite.config.ts`):**
  - Integrated `@xterm/xterm` (`6.0.0`), `@xterm/addon-fit`, `@xterm/addon-search` (`Ctrl+Shift+F`), `@xterm/addon-web-links`, and `@xterm/addon-webgl` (visible pane only with automatic DOM fallback on context loss), truecolor reactive dark/light themes, bracketed paste (`Ctrl+Shift+V` via `term.paste()`), copy (`Ctrl+Shift+C`), OSC titles, sequential byte write ordering, shell switcher, tab switching, and reload-safe backend re-attach.
- **Verification commands and observed results:**
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`15` tests passed across crates: `cli` `1`, `engine_agents` `2` incl. `222`-case recorded fixture replay, `engine_core` `2`, `engine_git` `1`, `engine_ipc` `1`, `engine_protocol` `1`, `engine_pty` `6` incl. real ConPTY interactive spawn/write/resize/re-attach/exit & `100 MiB` ring+backpressure flood in `1.20 s`, `engine_store` `1`).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `64.34 kB` app JS + `481.81 kB` split `xterm` chunk + `15.21 kB` CSS in `1.12 s`, `0` warnings).
  - `bash scripts/check-rebrand.sh` (via Git Bash): passed (`OK: rebrand check passed (0 matches).`).
  - `cargo-tauri build --no-bundle` (release LTO binary) + standalone launch check: `target/release/keel-app.exe` = `8,259,584` bytes (`7.88 MB`), window handle ready in `863 ms`, Rust host RSS `42.4 MB` (`44,457,984` bytes), WebView2 `98.7 MB`, ConPTY `conhost.exe` (`8.52 MB`) + `powershell.exe` (`71.31 MB`) spawned automatically.

## Milestone M2 — Projects & Worktrees

- **`rust-anything` ports #2 & #3 (`worktree_parser`, `branch_ref_label`):**
  - Bridged `git-worktree-porcelain-parser.ts` (with `git-cquoted-path.ts`) using `--kind wasm`: recorded `231` inputs (`98%` line coverage), fixed JS `null` vs `$undefined` distinction cleanly, passed `rust-anything diff` (`231/231 exact`) and `rust-anything gate` (`0` warnings, `0` unsafe code).
  - Bridged `branch-ref-label.ts` (`--keep branchRefLabels` for Map Wire marker): recorded `444` cases (`branchRefLabel`: `226`, `probedDefaultBranchRef`: `218`), passed `rust-anything diff` (`444/444 exact`) and `rust-anything gate`.
  - Archived recorded `.jsonl` fixtures in `tests/fixtures/recorded/worktree_parser/cases.jsonl` and `tests/fixtures/recorded/branch_label/cases.jsonl` replayed by `engine-git` tests; updated `docs/PORTED_UNITS.md`.
- **Persistence, Git Engine & Isolation (`engine-store`, `engine-git`, `engine-pty`, `engine-core`, `keel-app`):**
  - Added thread-safe WAL SQLite `StateStore` (`crates/engine-store/src/lib.rs`) persisting recent-first projects (`last_opened_ms DESC`), persistent custom worktree labels (`worktree_meta`), and cascading project metadata removal without touching repositories on disk.
  - Built real Git CLI worktree engine (`crates/engine-git/src/lib.rs`, `naming.rs`, `worktree_parser.rs`) with argument arrays only, `GIT_OPTIONAL_LOCKS=0` & `GIT_TERMINAL_PROMPT=0`, Windows `CREATE_NO_WINDOW` flag to eliminate console window flashes, Windows `\\?\` normalization, Windows reserved device-name escaping (`CON`, `NUL`, `COM1..9`, `LPT1..9`) with `proptest` fuzzing, repo validation, dirty/ahead/behind parsing (`--porcelain=v2 -z --branch`), linked worktree creation (`worktree add -b`), main-worktree & uncommitted-changes safety gates on removal.
  - Wired `PtyManager::close_sessions_for_worktree` cleanly before worktree deletion (eliminating Windows directory lock errors), automatic worktree-isolated terminal `cwd` resolution, `RpcRequest::{WorktreeList, WorktreeCreate, WorktreeDelete}` in `Engine::handle_rpc`, and `tauri-plugin-dialog` native folder picker + CRUD commands in `crates/app/src/main.rs`.
- **Frontend (`ui/src/App.svelte`, `ui/src/lib/types.ts`):**
  - Added recent-first project switcher (OS folder picker + manual path input + remove), per-project worktree list with live dirty/changed/ahead/behind badges, active terminal count badges, isolated per-worktree tab scoping, Create Worktree modal (new branch + base branch selector + label), inline rename, and force-delete confirmation dialog for dirty worktrees.
- **Verification commands and observed results:**
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `76.23 kB` app JS + `481.81 kB` split `xterm` chunk + `18.91 kB` CSS in `1.22 s`, `0` warnings).
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`22` tests passed across crates: `cli` `1`, `engine_agents` `2`, `engine_core` `3` incl. full isolated project/worktree/terminal lifecycle, `engine_git` `6` incl. `231` worktree parser cases + `226` branch label cases + `proptest` naming + real Git temp repo tests, `engine_ipc` `1`, `engine_protocol` `1`, `engine_pty` `6`, `engine_store` `2`).
  - `bash scripts/check-rebrand.sh` (via Git Bash): passed (`OK: rebrand check passed (0 matches).`).

## Milestone M3 — Tabs, Infinite Splits, Drag-Resize, Spatial Navigation & Zoom

- **Layout Persistence (`engine-store`, `engine-core`, `keel-app`):**
  - Implemented SQLite `save_layout`, `get_layout`, `list_layouts`, and cascading cleanup on project/worktree removal in `StateStore` (`crates/engine-store/src/lib.rs`), exposed via `Engine` (`crates/engine-core/src/lib.rs`) and `BootstrapPayload` + `save_worktree_layout` command (`crates/app/src/main.rs`).
- **Recursive Split Tree Engine & Spatial Navigation (`ui/src/lib/layout.ts`, `ui/src/lib/SplitTree.svelte`, `ui/src/App.svelte`):**
  - Built recursive binary split-tree state & operations (`createSinglePaneTab`, `splitPane`, `closePane` collapse-on-close, `clampSplitRatio` `[0.12, 0.88]`, `collectPaneRects`, geometric `findSpatialNeighbor`, and `reconcileLayoutWithSessions` preserving active splits across UI reloads while pruning exited sessions and adopting external sessions).
  - Implemented recursive `SplitTree.svelte` with `4px` pointer-capture drag dividers (`col-resize` / `row-resize`), automatic `ResizeObserver` -> `FitAddon` -> ConPTY resize propagation, hover/focus pane toolbar (Split Right `◫`, Split Down `⊟`, Zoom `⤢`, Close `×`), pane zoom mode (`Ctrl+Shift+Z`) restricting WebGL rendering strictly to visible panes, and full keyboard bindings (`Ctrl+Shift+T/W/D/E/Z`, `Ctrl+Alt+Arrow*`, `Ctrl+Tab`/`Ctrl+Shift+Tab`).
  - Added Node unit test suite (`ui/tests/layout.test.ts`) verifying infinite split nesting, spatial neighbor geometry, ratio clamping, collapse-on-close, and reload reconciliation.
- **Verification commands and observed results:**
  - `node --test ui/tests/layout.test.ts`: passed (`2` tests passed, `0` failed in `105 ms`).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `89.40 kB` app JS + `481.81 kB` split `xterm` chunk + `21.32 kB` CSS in `1.17 s`, `0` warnings).
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`22` workspace unit/integration tests passed, `0` failed, incl. SQLite `layouts` round-trip & cascading cleanup).
  - `bash scripts/check-rebrand.sh` (via Git Bash): passed (`OK: rebrand check passed (0 matches).`).

## Milestone M4 — Agent Launcher, Fan-Out, Status Tracking & Notifications

- **`rust-anything` port #4 (`osc_title`) + idiomatic status engine (`engine-agents`):**
  - Ported `osc-title-extraction.ts` via `--kind wasm` (`642` recorded cases, `95%` line coverage, `642/642` exact, `0` warnings, `0` unsafe) into `crates/engine-agents/src/osc_title.rs` with fixtures archived in `tests/fixtures/recorded/osc_title/cases.jsonl` and extended for OSC `9`/`777` notifications.
  - Shipped TOML-defined built-in presets in `crates/engine-agents/presets.toml` (`claude`, `codex`, `gemini`, `cursor`, `opencode`, `aider`, `shell`) supporting `env`, `icon`, `prompt_mode`/`prompt_flag`, per-preset status regexes, and user overrides via `config.toml` (`[[agent_presets]]`) or `agents.toml`.
  - Implemented `AgentStatusTracker` (`crates/engine-agents/src/status.rs`) tracking `idle | working | needs-input | done | exited`, standalone `BEL`, OSC title glyphs/spinners, OSC `9`/`777`, ANSI-stripped visible lines, post-transition tail clearing (preventing stale permission text re-triggers), and `proptest` property tests.
  - Added deterministic collision-free fan-out branch planning (`plan_fanout_worktrees`) in `crates/engine-agents/src/lib.rs`.
- **Engine, PTY Hook, Windows `.cmd` Shim & Native Notifications (`engine-pty`, `engine-core`, `keel-app`):**
  - Added low-overhead `OutputTap` hook and Windows `.cmd`/`.bat` `ComSpec` argument-array invocation in `engine-pty/src/session.rs`.
  - Wired `Engine::launch_agent`, `Engine::fan_out_agents`, `Engine::set_notifications_muted`, real-time `AgentStatusChanged` / single-fire `AgentNotification` events, and `RpcRequest::AgentLaunch` in `crates/engine-core/src/lib.rs`.
  - Added `tests/fixtures/fake_agent.mjs` plus integration tests exercising every transition (`Idle -> Working -> NeedsInput -> Working -> Done -> Exited`), single-notification-per-transition guarantees, mute suppression, and isolated multi-worktree fan-out.
  - Exposed Tauri commands (`list_agent_presets`, `launch_agent`, `fan_out_agents`, `set_notifications_muted`) and native desktop notification dispatch via `tauri-plugin-notification` in `crates/app/src/main.rs`.
- **Frontend (`ui/src/App.svelte`, `ui/src/lib/SplitTree.svelte`, `ui/src/lib/layout.ts`):**
  - Added one-click sidebar agent preset launcher (plus `"With Prompt"` modal), `⚡ Fan-Out` modal launching N chosen agents into N new worktrees and rendering all N sessions side by side via `buildBalancedSplitTree`, per-worktree/per-pane semantic status badges, clickable agent chips, mute toggle, and in-app notification toasts.
- **Verification commands and observed results:**
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`32` tests passed, `0` failed across all workspace crates, incl. fake-agent transition/notification & fan-out PTY integration tests).
  - `node --test ui/tests/layout.test.ts`: passed (`3` tests passed, `0` failed).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `103.99 kB` app JS + `481.81 kB` split `xterm` chunk + `28.51 kB` CSS in `3.54 s`).
  - `cargo +stable-x86_64-pc-windows-gnu build -p keel-app` + launch check: window handle created (`HasExited=False`, `HWND=984756`, debug host `RSS=56,745,984` bytes / ~54.1 MiB).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M5 — Git Panel, Hunk Staging, File Tree & Lazy CodeMirror 6 Editor

- **Git Engine & Hunk Patch Pipeline (`engine-git::diff`, `engine-protocol`):**
  - Added porcelain-v2 per-file staged/unstaged/renamed/untracked/conflicted parsing (`parse_porcelain_v2_details`), bounded unified diff + hunk patch extraction (`parse_unified_diff`, capped at `1.5 MiB` / `8,000` lines), synthetic untracked file diffs, `validate_repo_relative_path`, and `git` CLI operations (`stage_file`, `unstage_file`, `discard_file`, `stage_hunk`, `unstage_hunk`, `discard_hunk`, `commit_staged`).
  - Added `proptest` property tests and full temp-repo multi-hunk stage/unstage/discard/commit integration tests.
- **Confined File Engine & Debounced Active-Worktree Watcher (`engine-core::files`, `engine-core::watcher`, `keel-app`):**
  - Implemented `resolve_worktree_subpath` canonicalization + traversal/symlink escape blocking, lazy `list_worktree_dir`, bounded `read_worktree_file` (`2 MiB` cap + binary detection), and `write_worktree_file`.
  - Replaced the 4 s frontend git polling timer with event-driven `ActiveWorktreeWatcher` (`notify-debouncer-mini`, `250 ms` debounce), watching strictly the active worktree (plus linked worktree `.git/index` / `HEAD` / `refs`) while ignoring `.git` objects, `node_modules`, `target`, `dist`, `.svelte-kit`, and `build`.
  - Exposed Tauri commands (`watch_worktree`, `git_details`, `git_file_diff`, `git_stage_file`, `git_unstage_file`, `git_discard_file`, `git_stage_hunk`, `git_unstage_hunk`, `git_discard_hunk`, `git_commit`, `list_worktree_dir`, `read_worktree_file`, `write_worktree_file`).
- **Frontend & Manual QA (`ui/src/`, `docs/QA.md`):**
  - Built `GitPanel.svelte`, lazy-loaded `DiffViewer.svelte` (unified + split modes + per-hunk stage/unstage/discard with confirmation), lazy `FileExplorer.svelte` with drag-to-terminal path pasting in `TerminalPane.svelte`, and lazy-loaded `CodeEditor.svelte` (CodeMirror 6 with syntax highlighting and `Ctrl+S` save).
  - Documented the end-to-end manual QA checklist in `docs/QA.md`.
- **Verification commands and observed results:**
  - `cargo fmt --all -- --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`38` tests passed, `0` failed across all crates).
  - `node --test ui/tests/layout.test.ts`: passed (`3` tests passed, `0` failed).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `index` `119.34 kB` + lazy `DiffViewer` `6.11 kB` + lazy `CodeEditor` `29.21 kB` + lazy `codemirror-langs` `620.84 kB` in `2.49 s`).
  - `cargo +stable-x86_64-pc-windows-gnu build -p keel-app` + launch check: passed (`HasExited=False`, `HWND=1049908`, debug host `RSS=56,700,928` bytes / ~54.1 MiB).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M6 — Command Palette, Hot-Reloaded TOML Settings, `keel` CLI IPC & Enriched Resource HUD

- **Command Palette & Fuzzy Scorer (`ui/src/lib/fuzzy.ts`, `ui/src/lib/CommandPalette.svelte`, `ui/src/App.svelte`, `engine-core::files`):**
  - Added bounded flat worktree indexing (`list_worktree_files`, skipping `.git`, `node_modules`, `target`, `dist`, `.svelte-kit`, `build`) in `engine-core::files` and exposed it via Tauri (`list_worktree_files`).
  - Implemented subsequence fuzzy matching (`fuzzyScore`) and keyboard shortcut matching (`matchesShortcut`) in `ui/src/lib/fuzzy.ts` plus unit tests in `ui/tests/fuzzy.test.ts`.
  - Built `CommandPalette.svelte` (`Mod+K`) to search across commands, worktrees, live terminal sessions, agent presets, and active-worktree files with highlighted matches and keyboard navigation.
- **Hot-Reloaded TOML Config, Keybindings & Lazy Settings UI (`engine-store`, `engine-core`, `ui/src/lib/SettingsModal.svelte`):**
  - Extended `AppConfig` with `KeybindingsConfig` (`command_palette`, `new_tab`, `close_pane`, `split_right`, `split_down`, `zoom_pane`, `open_settings`, `toggle_git`, `toggle_files`) and reactive terminal `font_size` / `font_family` propagation in `SplitTree.svelte` + `TerminalPane.svelte`.
  - Added debounced config directory watching (`watch_config_dir`) in `engine-core/src/watcher.rs`, emitting `EngineEvent::ConfigReloaded` when `config.toml` or `agents.toml` is edited externally, plus `get_config` / `update_config` Tauri commands and lazy-loaded `SettingsModal.svelte` (`vite` code-split chunk `5.83 kB`).
- **`keel` CLI & Local Named-Pipe / Unix-Socket JSON-RPC (`engine-ipc`, `engine-protocol`, `crates/cli`):**
  - Implemented newline-delimited JSON-RPC v1 framing (`RpcEnvelope`, `RpcReplyEnvelope`, `default_ipc_endpoint` supporting `KEEL_IPC_ENDPOINT`) over local Unix domain sockets and Windows named pipes (`engine-ipc::start_ipc_server` / `send_rpc_request`).
  - Implemented full `keel` CLI subcommands (`status`, `worktree list|create|delete`, `term list|send|read`, `agent launch`, `--endpoint`, `--json`) plus an end-to-end test in `crates/cli/tests/cli_e2e.rs` spawning the real `keel` binary against a live `IpcServer`.
- **Enriched Resource HUD (`engine-core`, `engine-protocol`, `ui/src/App.svelte`):**
  - Extended `ResourceHudSnapshot` with `total_tree_rss_bytes` (summing Rust engine + WebView2 + child shell/agent descendants) and `per_session_buffers`, surfaced in the status bar with an interactive per-session buffer breakdown popover.
- **Verification commands and observed results:**
  - `cargo +stable-x86_64-pc-windows-gnu fmt --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`41` tests passed, `0` failed: `cli` `1` + `cli_e2e` `1` + `engine-agents` `11` + `engine-core` `7` + `engine-git` `10` + `engine-ipc` `2` + `engine-protocol` `1` + `engine-pty` `6` + `engine-store` `2`).
  - `node --test ui/tests/layout.test.ts ui/tests/fuzzy.test.ts`: passed (`5` tests passed, `0` failed).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build`: `index` `132.60 kB`, lazy `SettingsModal` `5.83 kB`, lazy `CodeEditor` `29.21 kB`, lazy `DiffViewer` `6.11 kB` in `2.88 s`).
  - `cargo +stable-x86_64-pc-windows-gnu build --workspace` + live IPC check: `keel-app.exe` launched (`HasExited=False`, `HWND=1377470`, debug host `RSS=58,159,104` bytes) and `keel.exe status --json` returned live status (`protocol_version=1`, `process_rss_bytes=59,031,552`, `total_tree_rss_bytes=417,615,872`, `session_count=0`).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M7 — Profiling, Engine Hardening, Automated Benchmarks & 8-Terminal Soak

- **Hot-Path Optimizations & Terminal State Evaluation (`engine-pty`, `engine-agents`, `engine-core`):**
  - Fixed ConPTY interactive output lag in `crates/engine-pty/src/session.rs` (`OutputShared::take_flush_action` skips the `8 ms` / Windows `15.625 ms` coalescing sleep for small uncontended frames while keeping `8 ms` / `64 KiB` coalescing & `512 KiB` backpressure active on bursts).
  - Added fast paths in `crates/engine-agents/src/status.rs` skipping `raw_tail` / UTF-16 OSC parsing without `ESC`, skipping regex scans on plain shells without configured patterns, and reusing `scratch_visible`.
  - Optimized `Engine::hud_snapshot` in `crates/engine-core/src/lib.rs` to poll CPU+RSS strictly on `self.inner.pid` and scan child-tree memory transiently without retaining unrelated OS process records.
  - Evaluated moving terminal grid state to `vte` / `alacritty_terminal` in [`docs/DECISIONS.md`](DECISIONS.md) (#11): retained `xterm.js` + bounded Rust ring buffers because WebView2's multi-process footprint is fixed while hidden sessions cost only `60 KiB` in Rust and `0` DOM/WebGL objects.
- **Automated Benchmark & Soak Harness (`scripts/bench.ps1`, `scripts/bench.sh`, `crates/engine-core/examples/perf_bench.rs`, `docs/BENCHMARKS.md`):**
  - Added cross-platform desktop + pure-engine benchmark harnesses and documented all observed Release LTO results vs [`docs/BASELINE.md`](BASELINE.md) in [`docs/BENCHMARKS.md`](BENCHMARKS.md).
- **Verification commands and observed results:**
  - `cargo +stable-x86_64-pc-windows-gnu fmt --check` & `clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`41` tests passed, `0` failed across all workspace crates).
  - `cargo +stable-x86_64-pc-windows-gnu build --workspace --release` + `cargo build --release -p engine-core --example perf_bench`: passed (`keel-app.exe` = `12,105,728` B / `11.54 MiB`; `keel.exe` = `1,103,360` B / `1.05 MiB`).
  - `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bench.ps1 -SkipBuild -SoakSecs 10`: passed (`exit 0`); median startup `85 ms` window / `551 ms` IPC; standalone engine `11.53 MiB` idle, `17.41 MiB` (4 terms), `17.65 MiB` (8 terms, `+60.0 KiB`/hidden term); interactive ConPTY echo `p50 = 0.90 ms`, `p95 = 16.42 ms`; 100 MiB ConPTY flood `115.34 MB` drained in `6.72 s` capped at `4.00 MiB` (`4,194,304 B`) with concurrent echo `p95 = 0.89 ms`; `10 s` 8-terminal soak completed `648` writes with `0` exits and `+56 KiB` net engine RSS.
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M8 — Packaging, CI Bundling, User Guide & Final Deliverables

- **Packaging & CI Configuration (`crates/app/tauri.conf.json`, `.github/workflows/ci.yml`):**
  - Verified `tauri.conf.json` build hooks (`beforeBuildCommand: "pnpm build"`, `beforeDevCommand: "pnpm dev"`) and produced a signed/un-signed Windows NSIS desktop installer via `cargo tauri build --target x86_64-pc-windows-gnu --bundles nsis --ci`: `Keel_0.1.0_x64-setup.exe` (`4,268,991 B` / **`4.07 MiB`**).
  - Updated `.github/workflows/ci.yml` with Node UI unit tests (`node --test ui/tests/*.test.ts`) and a cross-platform `package` matrix job (`windows-latest`, `ubuntu-latest`, `macos-latest`) building Tauri bundles + `keel` CLI on tags/manual dispatch.
- **Documentation & Phase 2 Backlog (`README.md`, `docs/BENCHMARKS.md`, `docs/PHASE2.md`, `docs/FINAL_REPORT.md`, `THIRD_PARTY_NOTICES.md`):**
  - Expanded [`README.md`](../README.md) with prerequisites, build/bench commands, keyboard shortcut reference, hot-reloaded TOML schema, and `keel` CLI user guide.
  - Authored [`docs/PHASE2.md`](PHASE2.md) prioritizing deferred capabilities and WebView2 footprint optimization.
  - Authored [`docs/FINAL_REPORT.md`](FINAL_REPORT.md) with full verified evidence, benchmark summary, and honest gap accounting.
- **Verification commands and observed results:**
  - `cargo +stable-x86_64-pc-windows-gnu fmt --check`: passed (`exit 0`).
  - `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`41` tests passed, `0` failed across all workspace crates).
  - `node --test ui/tests/layout.test.ts ui/tests/fuzzy.test.ts`: passed (`5` tests passed, `0` failed).
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`svelte-check`: `0 errors and 0 warnings`; `vite build` in `3.52 s`).
  - `cargo +stable-x86_64-pc-windows-gnu tauri build --target x86_64-pc-windows-gnu --bundles nsis --ci`: passed (`Keel_0.1.0_x64-setup.exe` = `4,268,991` B / `4.07 MiB`; patched `keel-app.exe` = `12,474,880` B / `11.90 MiB`).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Milestone M9 — Phase 1 UI/UX Parity Addendum (React 19 + Tailwind CSS v4 + Rust Search/Sort)

- **MIT Attribution, Rebrand Compliance & Specification (`docs/UI_SPEC.md`, `THIRD_PARTY_NOTICES.md`, `scripts/check-rebrand.sh`):**
  - Audited upstream renderer architecture and produced [`docs/UI_SPEC.md`](UI_SPEC.md) covering technology stack, screen/panel inventory, exact light/dark surface tokens, typography (`Geist-Variable.woff2`), layout proportions, keyboard shortcuts, and xterm.js palettes.
  - Preserved upstream MIT copyright notice in the companion root MIT license file linked from `THIRD_PARTY_NOTICES.md` and About Keel, while keeping `scripts/check-rebrand.sh` passing with zero matches across product sources.
- **`rust-anything` Ports #5 & #6 (`text_order`, `quick_open` in `engine-core` & `engine-protocol`):**
  - Ported `text-order.ts` (`520/520` recorded cases exact) into `crates/engine-core/src/text_order.rs` and wired `sidebar_cmp` into `Engine::list_worktrees` for natural accent-folded sorting.
  - Ported `quick-open-query-target.ts` (`457/457` recorded cases exact) into `crates/engine-core/src/quick_open.rs` paired with Rust-cached fuzzy file ranking (`Engine::search_worktree_files`, invalidated by `ActiveWorktreeWatcher` & `write_file`) exposed via `search_worktree_files` Tauri command.
- **React 19 + Tailwind CSS v4 Frontend Migration (`ui/src/`):**
  - Migrated `ui/` from Svelte 5 to React 19, TypeScript, Tailwind CSS v4, Zustand v5 (`ui/src/store/useAppStore.ts`), `lucide-react`, Radix UI (`Dialog`, `DropdownMenu`, `ContextMenu`, `Popover`), `cmdk`, `sonner`, `@tanstack/react-virtual`, `@xterm/xterm` (`@xterm/addon-unicode11` + active-only `@xterm/addon-webgl`), lazy CodeMirror 6, and thin `ui/src/engine/client.ts` IPC adapter.
  - Configured frameless custom titlebar chrome (`decorations: false` in `crates/app/tauri.conf.json`, `core:window:*` capabilities, `WindowControls`, `TitlebarLeftControls`, `4px` drag strip + `32px` tabs), lifted `#2a2a2a` / `#f5f5f5` virtualized left sidebar (`240px`), `340px` right inspector (`Changes` / `Files`), `24px` bottom telemetry bar, `Mod+K` / `Mod+P` palettes, two-column `SettingsView`, `Landing`, and `SplitPaneLanding`.
- **Verification commands and observed results:**
  - `pnpm --dir ui check && pnpm --dir ui build`: passed (`tsc --noEmit`: `0` errors; `vite build`: `Geist-Variable` `69.56 kB`, lazy `DiffViewer` `7.30 kB`, lazy `SettingsView` `12.10 kB`, lazy `CodeEditor` `29.89 kB`).
  - `node --test ui/tests/layout.test.ts ui/tests/fuzzy.test.ts`: passed (`5` tests passed, `0` failed).
  - `node scripts/visual-parity.mjs`: passed (`9/9` Phase 1 captures in [`docs/ui-reference/`](ui-reference/) and [`docs/parity-report.md`](parity-report.md), `0` console/page errors).
  - `cargo fmt --all -- --check` & `cargo +stable-x86_64-pc-windows-gnu clippy --workspace --all-targets -- -D warnings`: passed (`0` warnings/errors).
  - `cargo +stable-x86_64-pc-windows-gnu test --workspace`: passed (`43` tests passed, `0` failed across all crates incl. `520` `text_order` + `457` `quick_open_target` recorded cases).
  - `cargo tauri build --target x86_64-pc-windows-gnu --no-bundle`: passed (`keel-app.exe` = `12,889,600` B / `12.29 MiB`; launched cleanly with `HasExited=False`, `HWND=2557308`, host RSS `54.95 MiB`).
  - `bash scripts/check-rebrand.sh`: passed (`OK: rebrand check passed (0 matches).`).

## Stage 3 C0 — Native CLI and provider catalog foundation

- Verified the Stage 2 precondition. The Chromium/xterm suite passed 6 scenarios, including one-click launch, split launch, copy and paste, multiline Unicode, and terminal diagnostics. The Windows PTY compatibility matrix passed 7 scenarios, including the installed Codex and Claude Code binaries. PowerShell 7 was unavailable. The Codex probe stayed active and rendered its prompt after emitting 2,695 bytes.
- Hardened the terminal clipboard's Unicode chunk boundaries and corrected multiline echo in the browser preview. Removed vendor credential discovery and copying. Fresh CLI profiles use vendor sign-in and Windows Codex uses `--no-daemon` for an isolated profile. [Bugfix log](BUGFIX_LOG.md) · [Authentication policy](AUTH_POLICY.md)
- Added the Rust workspace packages, versioned chat events, and an independently compressed Models.dev catalog. The packer reported 329 providers, 10,056 models, and 913,262 packed bytes. `keel models` reads the catalog offline. C1 starts provider connections and records adapter evidence. [Agent study](AGENT_STUDY.md) · [Provider verification](PROVIDERS.md)
- Moved the existing CLI to `crates/keel-cli` and preserved its desktop commands. The standalone Ratatui frame draws before Tokio, catalog parsing, or desktop IPC. `keel --version` and `keel --bench-startup` have synchronous dispatch. [Startup measurements](BENCHMARKS.md#stage-3-c0-cli-startup)

### Verification commands

- `pnpm --dir ui check` and `pnpm --dir ui build` passed. Vite reported the existing large-chunk warning.
- `node --test ui/tests/*.test.ts` passed 10 tests. `node scripts/term-compat/ui-e2e-compat.mjs` passed 6 scenarios.
- The Windows `term_compat.exe` probe produced the shell and agent matrix. [Compatibility matrix](TERMINAL_COMPAT.md)
- `cargo fmt --all -- --check`, `cargo clippy --offline --locked --workspace --all-targets -- -D warnings`, and `cargo test --offline --locked --workspace --no-fail-fast` passed on the Windows GNU toolchain. The 81 tests include all catalog model blocks and the existing CLI-to-desktop RPC flow. The desktop test link emitted a duplicate-manifest warning and the test executable started successfully.
- `cargo build --offline --locked -p keel-cli --release` passed on Windows. The executable reported `keel 0.1.0`, listed 329 providers with `keel models --json` and listed 43 OpenAI catalog models with `keel models openai --json`.
- `cargo build --locked -p keel-cli --release` passed on Alpine Linux under WSL2. A real PTY probe verified that a bare `keel` invocation drew the first frame and exited successfully on Escape.
- Hyperfine measured a 26.0 ms Windows warm frame and a 25.3 ms Windows `--version`, above the C0 targets. Details and the remaining startup gate are in [Benchmarks](BENCHMARKS.md#stage-3-c0-cli-startup).
- `bash scripts/check-rebrand.sh` passed on the staged tree exported with `git checkout-index`. The same command in the working directory reported matches in the unrelated untracked `website/` directory.
