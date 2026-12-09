# Keel Bugfix Log (Stage 2, Part A)

Tracks every P0 bug from Step A0 onwards with reproduction steps, observed failing output, verified root cause, implemented fix, and guarding regression tests.

---

## Bug 1 & Bug 2: Terminal Copy and Paste Do Not Work on Windows 11

- **Symptom:** Pressing `Ctrl+C` (with selection), `Ctrl+V`, `Ctrl+Insert`, or `Shift+Insert` in the Keel terminal does not copy or paste text; right-clicking does nothing; `Ctrl+Shift+V` double-pastes or fails in WebView2; selecting text inside mouse-reporting TUIs (Codex, Claude Code, vim) fails without guidance.
- **Reproduction:**
  - Script: [`scripts/repro/repro-ui-bugs.mjs`](../scripts/repro/repro-ui-bugs.mjs)
  - Observed failing output prior to fix:
    ```json
    {
      "copies": [],
      "reads": 2,
      "hasContextMenu": false
    }
    ```
    - `Ctrl+C` falls through to `xterm.js` and transmits `\x03` (SIGINT) instead of copying selected text (`copies: []`).
    - `Ctrl+V` falls through to `xterm.js` and transmits `\x16` (`^V`) instead of pasting (`reads: 0` before `Ctrl+Shift+V`).
    - `Ctrl+Shift+V` calls `navigator.clipboard.readText()` twice (`reads: 2`) because `attachCustomKeyEventHandler` did not filter `ev.type === 'keydown'`.
    - Right-click opens no context menu (`hasContextMenu: false`).
    - `crates/app/Cargo.toml` and `crates/app/capabilities/default.json` lacked `tauri-plugin-clipboard-manager`, causing WebView2 `navigator.clipboard.readText()` to fail/block in desktop builds.
- **Root Cause:**
  1. `ui/src/components/workspace/TerminalPane.tsx` (`attachCustomKeyEventHandler`, lines 251–264) only checked `ev.shiftKey` (`Ctrl+Shift+C`/`Ctrl+Shift+V`), ignored `Ctrl+C` with selection, `Ctrl+V`, `Ctrl+Insert`, and `Shift+Insert`, and omitted `ev.type === 'keydown'` checks.
  2. `crates/app` did not register `tauri-plugin-clipboard-manager` or grant `clipboard-manager:allow-read-text` / `clipboard-manager:allow-write-text` capabilities, relying solely on browser `navigator.clipboard`.
  3. `TerminalPane.tsx` lacked a right-click context menu, mouse-reporting (`Shift+drag`) status hint, line-ending normalization / chunked backpressure paste / multi-line confirmation.
- **Fix:**
  1. Added [`ui/src/lib/clipboard.ts`](../ui/src/lib/clipboard.ts) wrapping `tauri-plugin-clipboard-manager` (`readText`/`writeText`) with `navigator.clipboard` browser fallback, and registered `tauri-plugin-clipboard-manager` in [`crates/app/Cargo.toml`](../crates/app/Cargo.toml), [`crates/app/src/main.rs`](../crates/app/src/main.rs), and [`crates/app/capabilities/default.json`](../crates/app/capabilities/default.json) (`clipboard-manager:allow-read-text`, `clipboard-manager:allow-write-text`).
  2. Added pure TypeScript clipboard/paste logic in [`ui/src/lib/terminalClipboard.ts`](../ui/src/lib/terminalClipboard.ts) and wired it into [`ui/src/components/workspace/TerminalPane.tsx`](../ui/src/components/workspace/TerminalPane.tsx): `ev.type === 'keydown'` guard eliminating double-paste, Windows Terminal semantics (`Ctrl+C` copy-if-selection else SIGINT, `Ctrl+Shift+C`, `Ctrl+Insert`, `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert`), native capture-phase `paste` interception, CRLF/LF normalization, chunked backpressure paste (`> 16 KiB` -> `4 KiB` frames), multi-line confirmation prompt, optional copy-on-select, Radix right-click ContextMenu / quick-paste toggle (`appConfig` fields in [`crates/engine-store/src/lib.rs`](../crates/engine-store/src/lib.rs) + [`ui/src/components/settings/SettingsView.tsx`](../ui/src/components/settings/SettingsView.tsx)), and live mouse-capture `Shift+drag` status badge in [`ui/src/components/status-bar/StatusBar.tsx`](../ui/src/components/status-bar/StatusBar.tsx).
- **Guarding Test:** [`ui/tests/terminalClipboard.test.ts`](../ui/tests/terminalClipboard.test.ts), [`scripts/term-compat/ui-e2e-compat.mjs`](../scripts/term-compat/ui-e2e-compat.mjs), and `real_pty_preserves_multiline_unicode_paste_bytes` in [`crates/engine-pty/src/session.rs`](../crates/engine-pty/src/session.rs).

---

## Bug 3: Codex Will Not Open in a Keel Terminal (Errors or Blank Screen)

- **Symptom:** Launching Codex in Keel either errors out (`app server did not become ready` / auth error) or renders a completely blank dark terminal pane titled `Terminal shell`.
- **Reproduction:**
  - Probe: [`crates/engine-core/examples/repro_part_a.rs`](../crates/engine-core/examples/repro_part_a.rs)
  - Observed failing output prior to fix:
    ```text
    === PROBE: codex_with_user_cfg_headless_delay ===
    spawned session_id=111129d6-c8f9-4a8c-861d-d7aec55c612b, shell=codex, title=Codex
    +2692ms SessionClosed exit_code=Some(1)
    +2692ms chunk (901B): Error: app server did not become ready on C:\Users\ACER\AppData\Local\keel\accounts\codex\4ae6ddcf-351d-4b97-835b-87263d2fab29\app-server-control\app-server-control.sock
    SUMMARY codex_with_user_cfg_headless_delay: total_bytes=4376, exited=Some(Some(1))

    === PROBE: codex_with_user_cfg_no_daemon ===
    +3663ms chunk (172B): account/read failed: Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again. (code -32603)
    +3667ms SessionClosed exit_code=Some(1)
    ```
    Meanwhile, `codex_with_default_cfg_headless_delay` (with `CODEX_HOME` untouched) started Codex `v0.175.0` cleanly and remained alive (`exited=None`).
- **Root Cause:**
  1. `crates/engine-core/src/accounts.rs` (`active_account_env_for_preset`) injected an isolated `CODEX_HOME` path (`C:\Users\ACER\AppData\Local\keel\accounts\codex\<uuid>`, 91 chars), making `app-server-control\app-server-control.sock` **127 characters**—exceeding Windows `AF_UNIX` `sun_path` limit (108 bytes)—and pointing Codex at a stale `auth.json` snapshot instead of leaving `CODEX_HOME` untouched unless explicitly configured, while `Engine::launch_agent` also ignored `codex_terminal_isolation` (`--no-daemon`).
  2. When Codex (or any session) exited early with `exit_code = 1`, `ui/src/store/useAppStore.ts` (`session_closed`, line 1474) deleted the session from `state.sessions` without closing the pane or surfacing diagnostics, so `SplitTree.tsx` fell back to `title="Terminal" shell="shell"` and `TerminalPane.tsx` swallowed `attachTerminal` errors (`.catch(() => {})`), producing the blank `Terminal shell` pane.
  3. `crates/engine-pty/src/session.rs` only scanned the very first read chunk for `\x1b[6n` (missing queries in later chunks while unattached, plus missing DA1/DA2/XTVERSION/Kitty/OSC color headless responses and replay query suppression), lacked real Windows registry `PATH` merging, lacked `"via-shell"` launch mode default on Windows, and hardcoded `100x30` spawn sizes without frontend measurement or WebGL fallback diagnostics.
- **Fix:**
  1. Left system `~/.codex` (`CODEX_HOME`) untouched unless an isolated managed slot is explicitly selected (removed auto-activation inside `add_managed_account` in [`crates/engine-core/src/lib.rs`](../crates/engine-core/src/lib.rs) and shortened newly generated managed slot directory names to 8 chars in [`crates/engine-core/src/accounts.rs`](../crates/engine-core/src/accounts.rs)), and passed `--no-daemon` when `codex_terminal_isolation` is enabled in `Engine::launch_agent_with_options`.
  2. Added [`crates/engine-platform/src/env.rs`](../crates/engine-platform/src/env.rs) (`real_user_path_os`, `build_child_base_env` merging Windows HKCU/HKLM registry `PATH`, setting `TERM=xterm-256color`, `COLORTERM=truecolor`, `HOME`/`USERPROFILE`), configured `LaunchMode::ViaShell` as Windows agent default in [`crates/engine-pty/src/session.rs`](../crates/engine-pty/src/session.rs) using env-argument PowerShell/POSIX wrapper invocation (`KEEL_BIN`/`KEEL_ARG_*`), added [`crates/engine-pty/src/queries.rs`](../crates/engine-pty/src/queries.rs) (`TerminalQueryMonitor` answering `CSI 6n`/`?6n`/`5n`/`c`/`>c`/`>q`/`?u` + `OSC 10;?`/`11;?` while unattached, and `strip_queries_for_replay`), added WebGL context pooling + DOM fallback and measured initial PTY sizing in `TerminalPane.tsx`, and added OSC `7501` status handling in [`crates/engine-agents/src/osc_title.rs`](../crates/engine-agents/src/osc_title.rs).
  3. Kept failed/early-exited sessions visible in [`ui/src/store/useAppStore.ts`](../ui/src/store/useAppStore.ts) (`session_closed` + synthetic `failed-*` fallback), added `terminal_diagnostics` RPC + [`ui/src/components/modals/TerminalDiagnosticsModal.tsx`](../ui/src/components/modals/TerminalDiagnosticsModal.tsx), and rendered the actionable inline Error Banner in `TerminalPane.tsx` (resolved command, args, cwd, exit/error, last 40 output lines, contextual recovery hints incl. `Use System ~/.codex & Retry`, `Retry`, `Open in plain shell`, `Copy diagnostics`).
- **Guarding Test:** `via_shell_preserves_spaces_exit_code_and_diagnostics` and `queries::tests::*` in [`crates/engine-pty/src/session.rs`](../crates/engine-pty/src/session.rs), `launch_agent_supports_mock_cmd_direct_and_missing_binary_error` in [`crates/engine-core/src/lib.rs`](../crates/engine-core/src/lib.rs), and [`crates/engine-pty/examples/term_compat.rs`](../crates/engine-pty/examples/term_compat.rs).

---

## Bug 4: Agent Launch Buttons Unreliable / Missing One-Click Launcher

- **Symptom:** Users cannot click a direct toolbar preset button (Claude Code, Codex, Gemini CLI, OpenCode, Aider, Shell, custom) to immediately open that agent in a terminal tab; clicking presets in menus opens a prompt modal instead of one-click launching, and Codex failures appear silently/blank instead of matching consistent preset behavior.
- **Reproduction:**
  - Script: [`scripts/repro/repro-ui-bugs.mjs`](../scripts/repro/repro-ui-bugs.mjs)
  - Observed failing output prior to fix:
    ```text
    NOTE: Toolbar launcher present = false
    ```
  - Inspecting `ui/src/store/useAppStore.ts` (`triggerAgentPreset`, line 833) confirmed that every preset in `crates/engine-agents/presets.toml` has `prompt_mode = "positional" | "flag" | "stdin"`, so `triggerAgentPreset` always called `openModal('agent-prompt', preset.id)` instead of launching in one click.
- **Root Cause:**
  1. No toolbar launcher existed with direct per-preset buttons (`click` = new tab, `middle-click`/`modifier` = split, muted + install hint when missing).
  2. `triggerAgentPreset` unconditionally gated launches behind the prompt modal instead of treating primary click as direct launch and providing `"Open with prompt…"` and `"Resume last session"` as per-preset secondary actions.
  3. `crates/engine-agents/presets.toml` and `AgentPreset` lacked `launch_mode`, `resume_args`, and `yolo_args` metadata, and global shortcuts lacked `Ctrl+Alt+1..9` preset bindings.
- **Fix:**
  1. Extended `AgentPreset` and [`crates/engine-agents/presets.toml`](../crates/engine-agents/presets.toml) with `launch_mode`, `resume_args`, and `yolo_args`, plus `build_launch_invocation_with_options` in [`crates/engine-agents/src/lib.rs`](../crates/engine-agents/src/lib.rs) and `LaunchAgentOptions` in [`ui/src/store/useAppStore.ts`](../ui/src/store/useAppStore.ts).
  2. Added [`ui/src/components/workspace/AgentToolbar.tsx`](../ui/src/components/workspace/AgentToolbar.tsx) mounted in [`ui/src/App.tsx`](../ui/src/App.tsx) with 1-click launch buttons per preset (middle/Ctrl-click opens as split pane), muted missing-CLI indicator with Install hint/action, secondary menu (`Open with prompt…`, `Resume last session`, `Split Right/Down`, `Launch YOLO`), `Ctrl+Alt+1..9` global shortcuts, and matching entries in [`ui/src/components/palettes/CommandPalettes.tsx`](../ui/src/components/palettes/CommandPalettes.tsx).
  3. Enhanced left sidebar [`ui/src/components/sidebar/WorktreeSidebar.tsx`](../ui/src/components/sidebar/WorktreeSidebar.tsx) and dark sidebar surface tokens ([`ui/src/styles/tokens.css`](../ui/src/styles/tokens.css), [`ui/src/index.css`](../ui/src/index.css)) to pure `#000000` black with clickable open/working agent logo stacks.
- **Guarding Test:** `launch_agent_supports_mock_cmd_direct_and_missing_binary_error` in [`crates/engine-core/src/lib.rs`](../crates/engine-core/src/lib.rs) and [`scripts/term-compat/ui-e2e-compat.mjs`](../scripts/term-compat/ui-e2e-compat.mjs).
