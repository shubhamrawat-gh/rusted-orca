# Keel Terminal Compatibility Matrix (Stage 2, Part A2)

Tracks automated ConPTY/PTY compatibility verification across Windows shells, full-screen editors, CLI coding agents, and the React `xterm.js` frontend.

## Harness Components

- **Runner:** [`scripts/term-compat/run-compat.ps1`](../scripts/term-compat/run-compat.ps1)
- **Rust ConPTY Matrix Driver:** [`crates/engine-pty/examples/term_compat.rs`](../crates/engine-pty/examples/term_compat.rs)
- **Playwright WebView/xterm E2E Suite:** [`scripts/term-compat/ui-e2e-compat.mjs`](../scripts/term-compat/ui-e2e-compat.mjs)

## Scenarios Exercised

1. **Alt Screen & TUI Drawing:** Entering/exiting `\x1b[?1049h ... \x1b[?1049l` (`vim`, PowerShell, Claude Code, Codex).
2. **Truecolor / ANSI Styling:** 24-bit RGB (`\x1b[38;2;...m`) and ANSI SGR resets.
3. **Device / Position / Color Queries:** Headless unattached detection & answering of `CSI 6n`, `CSI ?6n`, `CSI 5n`, `CSI c`/`0c`, `CSI >c`/`>0c`, `CSI >q`/`>0q`, `CSI ?u`, and `OSC 10;?`/`11;?`, plus `strip_queries_for_replay` scrubbing before UI re-attach.
4. **Bracketed Paste & Line Normalization:** `\x1b[?2004h` + `\x1b[200~...\x1b[201~`, CRLF/LF normalization, `> 16 KiB` chunked backpressure writes, and multi-line paste safety confirmation.
5. **Mouse Reporting + Shift+Drag Override:** `term.modes.mouseTrackingMode !== 'none'` surfacing `Mouse capture · Shift+drag to select` in the status bar while Shift+drag preserves text selection.
6. **Resize Storms:** Rapid ConPTY resize sequences (`120x35` -> `42x16` -> `110x32`).
7. **Wide Unicode / Emoji / Box Drawing:** UTF-8 delivery across split chunks and shell echoes (`café`, `🚀`, `日本語`, `✓`).
8. **Long Lines:** `> 260` column output lines without truncation or panics.

## Observed Results (Windows 11 x86_64)

| Target | Status | Launch Mode | Exit Code | Bytes Out | Queries Answered | Resolved Path / Notes |
|---|---|---|---|---:|---:|---|
| `cmd` | **PASS** | `direct` | `0` | `1496` | `1` | `C:\WINDOWS\system32\cmd.exe` — marker=true, replay_stripped=true, resize_storm=3, unicode_ok=true |
| `powershell` | **PASS** | `direct` | `0` | `1221` | `1` | `C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe` — marker=true, replay_stripped=true, resize_storm=3, unicode_ok=true |
| `pwsh` | **SKIP** | `direct` | — | `0` | `0` | Not installed on host (`WindowsApps` store stub rejected cleanly by `is_real_executable`) |
| `git-bash` | **PASS** | `direct` | `0` | `1016` | `1` | `C:\Program Files\Git\bin\bash.exe` — marker=true, replay_stripped=true, resize_storm=3, unicode_ok=true |
| `wsl` | **SKIP** | `direct` | — | `0` | `0` | `C:\WINDOWS\System32\wsl.exe` present with no initialized distro (`wsl -l -q`) |
| `vim` | **PASS** | `direct` | `0` | `3045` | `1` | `C:\Program Files\Git\usr\bin\vim.exe` — alt-screen interactive `:q!` |
| `claude` | **PASS** | `via-shell` | running | `1364` | `3` | `C:\Users\ACER\.local\bin\claude.exe` — alive after 2.5s, rendered workspace trust prompt |
| `codex` | **PASS** | `via-shell` | running | `3489` | `1` | `C:\Users\ACER\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe` (`--no-daemon`) — alive after 2.5s, rendered interactive prompt |
| Frontend `ui-e2e-compat.mjs` | **PASS** | preview/browser | `0` | — | — | 6/6 scenarios passed (pure black sidebar, agent logos, 1-click toolbar & split, copy/paste, multiline Unicode confirm, context menu, diagnostics modal) |
