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
