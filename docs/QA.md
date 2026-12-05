# Keel Manual QA Checklist

Checklist for verifying interactive workflows across desktop milestones.

## 1. Terminals, Tabs & Splits (M1 / M3)
- [ ] Launch `keel-app`; default host shell prompt appears immediately with crisp monospace rendering and 24-bit color (`echo -e "\x1b[38;2;45;212;191mtruecolor\x1b[0m"`).
- [ ] Switch shells via the top shell selector (`PowerShell 7`, `Windows PowerShell`, `Command Prompt`, `Git Bash`, `WSL` on Windows; `$SHELL` / `zsh` / `bash` / `fish` / `sh` on Unix) and create a new tab (`Ctrl+Shift+T`).
- [ ] Run interactive TUI (`vim` / `less`) and confirm terminal resize adapts cleanly.
- [ ] Split horizontally (`Ctrl+Shift+D`) and vertically (`Ctrl+Shift+E`), drag split sashes smoothly, navigate panes (`Ctrl+Alt+Arrow*`), zoom (`Ctrl+Shift+Z`), and close panes (`Ctrl+Shift+W`).
- [ ] Reload the webview mid-session and verify running PTY sessions stay alive and replay their buffered output.
- [ ] Copy (`Ctrl+Shift+C`), bracketed paste (`Ctrl+Shift+V`), and scrollback search (`Ctrl+Shift+F`) work reliably.

## 2. Projects & Git Worktrees (M2)
- [ ] Add a Git repository via folder picker (`+ Add`) or manual path (`Path`); recent projects sort newest-first across app restarts.
- [ ] Create a linked worktree (`+ Worktree`) from a chosen base branch with an optional custom label.
- [ ] Rename worktree label inline; confirm label persists across restart.
- [ ] Attempt to delete a worktree with uncommitted changes; verify safe refusal followed by explicit force-delete confirmation dialog.
- [ ] Confirm deleting a worktree terminates its live terminal sessions first so Windows directory removal succeeds cleanly.

## 3. Agent Launcher, Fan-Out, Status & Notifications (M4)
- [ ] Click any preset under **Agents** (`Claude Code`, `Codex`, `Gemini CLI`, `Cursor Agent`, `OpenCode`, `Aider`, `Shell`) to launch directly inside the active worktree; use `…` to pass an initial prompt.
- [ ] Open **⚡ Fan-Out**, enter one prompt, select N agents, and launch; verify N isolated worktrees/branches are created and all N panes render side by side with worktree branch badges.
- [ ] Exercise `Idle -> Working -> Needs Input -> Done -> Exited` transitions and confirm sidebar/pane semantic badges update live and desktop notifications fire once per `Needs Input` / `Done` transition.
- [ ] Toggle `Alerts` / `Muted` in the sidebar header and verify notifications are suppressed while muted.

## 4. Git Panel, Diff Viewer, Files & CodeMirror 6 Editor (M5)
- [ ] Open **Git** inspector; verify current branch, upstream, ahead/behind counts, **Staged Changes**, and **Changes** (modified + untracked) render accurately.
- [ ] Edit a file inside the active worktree from a terminal or external editor and verify the debounced watcher updates sidebar and Git panel counts automatically without manual polling.
- [ ] Click an unstaged file to open the lazy-loaded **Diff Viewer**; toggle between **Unified** and **Split** side-by-side modes.
- [ ] In a multi-hunk file, click **Stage Hunk** on one hunk and verify only that hunk moves to **Staged Changes**; click **Unstage Hunk** on the staged diff to revert it.
- [ ] Click **Discard Hunk** or **↺** discard file and verify the confirmation dialog blocks accidental data loss before reverting.
- [ ] Enter a commit message and click **Commit**; verify staged changes clear and working tree updates cleanly.
- [ ] Open **Files** inspector, expand nested folders lazily, click a text file to open the lazy-loaded **CodeMirror 6** editor with syntax highlighting, edit, and save via `Ctrl+S` or **Save**.
- [ ] Drag a file or folder from **Files** directly onto any terminal pane and verify its escaped/quoted path pastes into the terminal input.
