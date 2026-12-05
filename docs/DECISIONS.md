# Engineering Decisions Log

## 1. Application Identity and Complete Rebranding (`Keel` / `keel`)

- **Context:** The Phase 1 specification requires choosing `{{APP_NAME}}` and `{{APP_SLUG}}` for the display name, CLI binary, config directory, bundle identifier, and environment-variable prefix, while strictly forbidding any occurrences of the reference product name outside `reference/` and `THIRD_PARTY_NOTICES.md`. Meanwhile, the GitHub repository slug was chosen separately by the user.
- **Choice:** Name the product **Keel** (`APP_NAME = "Keel"`, `APP_SLUG = "keel"`, bundle ID `dev.keel.desktop` to avoid macOS `.app` suffix conflict, CLI binary `keel`, config directory `keel`, env prefix `KEEL_`). Keep `THIRD_PARTY_NOTICES.md` for MIT attribution and exclude `reference/` and `THIRD_PARTY_NOTICES.md` in `scripts/check-rebrand.sh`.
- **Why:** `keel` is concise (4 characters) for frequent CLI invocation (`keel worktree list`, `keel term read`, `keel status`), does not collide with standard Windows/Unix system binaries, conveys a structural Rust-backbone identity matching parallel worktrees, and satisfies the zero-match rebrand check across all product source and documentation files.
- **Trade-off:** The GitHub remote slug differs from the internal brand (`Keel`/`keel`), so in-repo documentation uses relative paths and the `Keel` brand name to keep the zero-match rebrand check green.

## 2. Windows Rust Toolchain Target (`x86_64-pc-windows-gnu` locally; `msvc` + `gnu` in CI)

- **Context:** On the local Windows 11 development machine, Visual Studio Build Tools 2026 (`18\BuildTools`) is installed with `VC.Tools.x86.x64`, while the Windows 10/11 SDK (`Windows Kits\10\Lib`) is absent, and an older 32-bit `C:\MinGW\bin` precedes WinLibs POSIX UCRT on `PATH`. Consequently, `stable-x86_64-pc-windows-msvc` fails during linking (`link.exe` / `kernel32.lib` missing), whereas `stable-x86_64-pc-windows-gnu` paired with WinLibs POSIX UCRT (`mingw64/bin`) compiles cleanly. In addition, GNU `windres` fails when workspace paths contain spaces (`--include-dir` forwarded unquoted to `cc1.exe`), while `llvm-windres` produces a `.rsrc` section that GNU `ld` drops when merging with WinLibs `default-manifest.o`, causing `comctl32.dll` v5.82 to load instead of v6.0 (`TaskDialogIndirect` `0xc0000139` startup crash).
- **Choice:** Ensure all Cargo crates, C-backed dependencies (`mimalloc`, `rusqlite` bundled, `portable-pty`, `tauri`), and CI workflows support both `x86_64-pc-windows-msvc` (standard GitHub Actions `windows-latest` runner) and `x86_64-pc-windows-gnu` (local WinLibs UCRT toolchain), without hardcoding machine-local paths in repository config files. Locally on GNU when the repo path has spaces, invoke `windres` via a local temp-file wrapper around WinLibs `windres.exe --use-temp-file` ahead of `WinLibs/mingw64/bin` so `tauri-winres` embeds the `Common-Controls 6.0.0.0` manifest and app icons properly.
- **Why:** Avoids modifying global system SDKs or breaking standard MSVC builds on CI and user machines while allowing reliable local compilation, testing, and Tauri launching on this workstation.
- **Trade-off:** Local Windows GNU builds from paths containing spaces require the `windres` `--use-temp-file` PATH shim (or installing the Windows 11 SDK for MSVC / checking out into a space-free path).

## 3. Svelte 5 + Vite Without Unnecessary Runtime Bloat

- **Context:** Section 6 mandates Tauri v2 with TypeScript + Svelte 5 + Vite, `xterm.js` (WebGL on visible panes only), and lazy-loaded CodeMirror 6, keeping dependencies minimal to stay under the cold-start (<700 ms) and idle RAM (<200 MB with 4 terminals) budgets.
- **Choice:** Build the frontend using pure Svelte 5 runes (`$state`, `$derived`, `$effect`), custom token-driven CSS (`ui/src/styles/tokens.css`), and zero heavy component frameworks or CSS-in-JS runtime libraries. Load `@xterm/xterm` + `@xterm/addon-webgl` only for currently visible terminal panes, and dynamically `import()` CodeMirror 6, diff-view modules, and settings panels on first open.
- **Why:** Eliminates framework overhead, keeps the initial renderer bundle tiny so WebView2 reaches interactive state rapidly, and guarantees WebGL contexts remain strictly bounded.
- **Trade-off:** UI primitives (dialogs, context menus, split panes, command palette) are authored directly in clean Svelte components rather than imported from a large third-party UI kit, which trades a little upfront component authoring for full control over keyboard accessibility, focus management, and bundle footprint.

## 4. Direct `git` CLI Execution With Pure-Rust Porcelain Parsers

- **Context:** Section 5.7 specifies using the `git` CLI for mutating operations for reliability, while using Rust parsers for porcelain output and diffs.
- **Choice:** Execute all git queries and mutations (`status --porcelain=v2 -z --branch`, `worktree list --porcelain -z`, `worktree add`, `worktree remove`, `diff`, `apply --cached`, `add`, `restore`, `commit`) via `std::process::Command` / `tokio::process::Command` with explicit argument arrays (`arg`/`args`), never via shell strings (`sh -c` or `cmd /c`), and parse outputs in pure Rust (`engine-git`).
- **Why:** Matches user git versions/configs/hooks faithfully (preventing index corruption or missing credential helpers), eliminates shell-injection risks, avoids EDR penalties on Windows (`cmd.exe /c` / `powershell -EncodedCommand`), and keeps pure parsing unit-testable and property-testable.
- **Trade-off:** Subprocess spawning adds ~5-15 ms per git refresh compared to `libgit2` in-process stat calls, so git status refreshes are strictly event-driven (file watcher + terminal activity) and debounced rather than polled.

## 5. Raw Binary Terminal Streaming and Bounded Ring Buffers

- **Context:** Sending terminal output through JSON/base64 creates severe CPU, allocation, and GC pressure under high-throughput floods (`yes` / 100 MB `cat`), and unbounded buffers cause OOM crashes.
- **Choice:** Each PTY session in `engine-pty` runs a dedicated OS blocking-read thread feeding a fixed-capacity byte ring buffer (configurable, default 4 MiB) and an 8-16 ms coalescing timer pushing raw `Vec<u8>` frames over Tauri `ipc::Channel<tauri::ipc::InvokeResponseBody>` (`ResponseBody::Raw`). Backpressure pauses/throttles PTY reads or drops intermediate UI frames while keeping the engine's ring buffer intact; re-attaching replays a bounded tail slice from the ring buffer (upgraded in M7 with optional Rust-side VTE snapshot state).
- **Why:** Zero JSON/base64 serialization overhead on the hot path, deterministic per-session memory ceiling, and immediate UI reload/tab-switch resilience because the Rust engine owns every PTY lifecycle.
- **Trade-off:** Before optional Rust-side terminal state (M7), re-attaching replays raw buffered ANSI bytes (bounded to the ring cap) rather than a pre-rendered screen grid snapshot, which works reliably for shells and interactive apps when the ring buffer starts on clean/bounded boundaries or full snapshot replay.

## 6. Local Socket / Named-Pipe JSON-RPC Protocol (`engine-protocol` + `engine-ipc`)

- **Context:** The `keel` CLI must communicate with the running desktop application on Windows, macOS, and Linux (`worktree`, `term`, `agent`, `status`) without network calls or HTTP server overhead.
- **Choice:** Use newline-delimited JSON-RPC 2.0 frames over a user-scoped Unix domain socket (`$XDG_RUNTIME_DIR/keel.sock` or `$TMPDIR/keel-$UID.sock`) on Unix and a user-scoped Windows named pipe (`\\.\pipe\keel-<user-hash>`) on Windows, carrying versioned `engine-protocol` v1 messages.
- **Why:** Zero TCP port conflicts, OS-enforced local-user isolation, zero runtime network sockets, and trivial framing for both short unary RPCs and CLI streaming commands.
- **Trade-off:** Requires the desktop app (engine host) to be running for live workspace/terminal RPCs; `keel status` cleanly reports when no running instance socket is reachable.

## 7. `rust-anything` Pure-Logic Porting via `--kind wasm` on GNU Hosts

- **Context:** On Windows machines with GNU host toolchain (`stable-x86_64-pc-windows-gnu`) and without MSVC `link.exe`, `rust-anything bridge --kind napi` fails during linking because `napi-rs` expects `libnode.dll` on Windows GNU targets. Meanwhile, `rust-anything bridge --kind wasm` targets `wasm32-unknown-unknown` via `rust-lld` while running build scripts on the configured host toolchain.
- **Choice:** Execute `rust-anything` record/port/build/diff/gate for pure TypeScript logic units using `--kind wasm` (with `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` locally when MSVC is unavailable), archive the recorded `.jsonl` cases under `tests/fixtures/recorded/<unit>/cases.jsonl`, and integrate the gated pure-Rust implementation directly into the corresponding workspace crate (`engine-agents`, `engine-git`, `engine-core`) with full recorded regression tests.
- **Why:** Achieves 100% behavioral verification and passing `rust-anything gate` across all recorded cases and line coverage without requiring MSVC or altering `reference/`.
- **Trade-off:** `--kind wasm` skips napi held-out fuzz checks in `rust-anything gate`, so we supplement recorded fixtures with explicit curated edge-case `--inputs` and `proptest` property tests in the workspace crate.

## 8. Idiomatic Rust Agent Status Tracker + TOML Presets (`engine-agents`)

- **Context:** `rust-anything` ported `osc-title-extraction.ts` (`642/642` recorded cases passing `rust-anything gate`) for bounded UTF-16 OSC `0/1/2` title extraction, whereas `agent-title-status.ts` depends on ~20 nested provider-specific TypeScript files (`providers/*.ts`, wrapper detectors, memo caches) and cannot run standalone without the full monorepo runtime. Meanwhile, Section 5.4 and 5.6 require TOML-defined presets (`command`, `args`, `env`, `icon`, `status patterns`) and real-time state classification (`idle | working | needs-input | done | exited`).
- **Choice:** Embed shipped default presets in `crates/engine-agents/presets.toml` (merged with `config.toml` `[[agent_presets]]` / `agents.toml` overrides) with explicit `prompt_mode` (`positional`, `flag`, `stdin`, `none`) and `prompt_flag` (`-i`, `--prompt`, `--message`). Implement `AgentStatusTracker` natively in `crates/engine-agents/src/status.rs` combining `osc_title` (`extract_all_osc_titles` + OSC `9`/`777`), standalone `BEL`, ANSI-stripped visible lines, per-preset regexes, and `proptest` property tests, plus clearing pre-transition `text_tail` on transitions so stale approval lines cannot re-trigger after `Done`.
- **Why:** Handles real CLI argument differences (`gemini -i`, `aider --message`, `claude <prompt>`) cleanly in TOML, guarantees strictly one desktop notification per `NeedsInput`/`Done` transition, and stays completely decoupled from `engine-pty` via an `OutputTap` callback.
- **Trade-off:** Niche third-party provider heuristics from the reference's `providers/*.ts` catalog are represented by user-extensible TOML regex patterns rather than hardcoded provider modules.
