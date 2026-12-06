# Keel UI/UX Specification (Upstream Parity Blueprint)

Extracted directly from `src/renderer/` and `src/shared/` in the `reference/` clone so Keel matches the upstream application's layout, spacing, color tokens, typography, interactions, keyboard shortcuts, empty states, and panel behavior identically while keeping Keel's branding and Rust engine.

*(All product identifiers from the upstream repository are referred to generically as **upstream** or **Keel** outside [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) and its linked root MIT license notice.)*

---

## 1. Upstream Renderer Technology Stack & WebView Compatibility

| Layer | Upstream Stack (`package.json` in `reference/`) | Keel Target Stack (`ui/package.json`) | WebView2 / System WebView Notes |
|---|---|---|---|
| **UI Framework** | React `~19.2.9` + React DOM `~19.2.9` | React `^19` + React DOM `^19` | Full support across WebView2, WebKitGTK, WKWebView |
| **Language** | TypeScript (`electron-vite` + Vite) | TypeScript + Vite (`vite.config.ts`) | Identical |
| **Styling** | Tailwind CSS `^4.3.5` + `@tailwindcss/vite` + `tw-animate-css` + `class-variance-authority` + `clsx` + `tailwind-merge` | Identical (`tailwindcss` v4 + `@tailwindcss/vite` + `tw-animate-css` + `cva` + `clsx` + `tailwind-merge`) | Modern CSS (`@theme`, `color-mix`, `oklch`) verified supported in Edge WebView2 on Windows 11 |
| **State Manager** | `zustand` `^5.1.0` | `zustand` `^5` | Runs cleanly without middleware bloat |
| **Icons** | `lucide-react` `^0.577.0` + minimal structural SVGs (`SidebarToggleIcon`) | `lucide-react` + Keel original logo & generic Lucide/structural icons (no upstream artwork/mascot copied) | Pure vector SVG |
| **UI Primitives** | `radix-ui` `^1.6.7`, `cmdk` `^1.1.1`, `sonner` `2.0.7` | `@radix-ui` / `radix-ui`, `cmdk`, `sonner` | Radix portals & focus traps run cleanly in WebView2 |
| **Lists & Drag-Drop** | `@tanstack/react-virtual` `^3.14.13`, `@dnd-kit/core` `^6.3.1`, `@dnd-kit/sortable` `^10.0.0` | Virtualized worktrees / files / diffs / palette rows; tab & sidebar drag interactions | Zero DOM bloat for large trees |
| **Terminal** | `@xterm/xterm` + `fit`, `search`, `unicode11`, `web-links`, `webgl` | Identical `@xterm/xterm` + `fit`, `search`, `unicode11`, `web-links`, `webgl` (active panes only) | Only visible panes mount live `xterm.js` instances; background tabs detach cleanly to Rust ring buffers |
| **Code Viewer / Editor & Diffs** | `monaco-editor` `^0.55.1` + `@monaco-editor/react` + `@pierre/diffs` | **Workaround:** Lazy CodeMirror 6 (`@codemirror/*`) styled inside `--editor-surface` (`#1e1e1e` / `#fff`) + Rust-computed bounded diffs in dense split/unified viewer | Preserves `< 30 MB` binary, `< 700 ms` startup, and `< 200 MB` RAM budgets while keeping identical header/toggle chrome (`EditorPanelHeader`, inline/side-by-side toggles) |
| **Fonts** | `Geist-Variable.woff2` (`@font-face`), `SF Mono` / `Cascadia Code` / `Consolas` mono stack | Identical (`Geist` variable sans + OS mono stack) | Bundled `Geist-Variable.woff2` (`69.5 KB`) matches upstream sans typography on Windows 11 |
| **Engine Bridge** | Electron `window.api` preload IPC | Thin typed adapter `ui/src/engine/client.ts` wrapping Tauri `invoke` + `listen` + preview fallback | Single seam decouples React UI from Rust engine (`crates/app`) |

### Upstream Runtime Reference Capture Feasibility (`docs/ui-reference/`)
As documented in [`docs/BASELINE.md`](BASELINE.md), the upstream Electron application in `reference/` cannot be compiled or launched on this workstation because `reference/*/node_modules` and `out/` are absent, `reference/` is read-only per repository rules, and MSVC Windows 10/11 SDK headers/libs required by upstream `node-gyp` native addons (`node-pty`, `@parcel/watcher`, `@vscode/windows-process-tree`) are not installed. Therefore:
- Every token, dimension, layout rule, shortcut, and component anatomy in this spec was extracted directly from upstream TypeScript & CSS sources in `reference/`.
- [`scripts/visual-parity.mjs`](../scripts/visual-parity.mjs) drives Keel's built React UI via headless Edge/Chrome (`playwright-core`) across all Phase 1 states into `docs/ui-reference/` and verifies computed design tokens & geometry against Section 3 (`docs/parity-report.md`), while accepting an optional `--reference-url` / `--reference-dir` if an external upstream runtime is provided on another host.

---

## 2. Screen, Panel, Modal & State Inventory (Phase 1 Scope)

| Surface / State | Upstream Source Component | Phase 1 Behavior & States |
|---|---|---|
| **Global Welcome / Empty Workspace (`Landing`)** | `Landing.tsx` + `landing-layout.tsx` | Centered `max-w-lg` card: `80×80px` rounded-2xl `#12181e` Keel logo box + title, `Add project` & `Create workspace` secondary buttons, `max-w-xs` shortcut cheat sheet. Shown when zero active project/worktree is open. |
| **Left Sidebar (`WorktreeSidebar`)** | `sidebar/index.tsx` + `SidebarHeader` + `SidebarNav` + `WorktreeList` + `SidebarToolbar` | Default `240px` (`min 220px`, `max 500px`), `9px` edge resize handle. Lifted `#2a2a2a` (dark) / `#f5f5f5` (light). Top header (`36px`) with collapse toggle & back/forward history arrows (`Mod+Alt+Arrow`); quick Search trigger (`Search everything — Mod+K`); pinned `Projects` / `Worktrees` virtualized tree; sticky `28px` section headers (`16px` icon, `13px` semibold name, hover actions `+ Create`, `Settings`, `Delete`); nested dense worktree cards (`py-1.5`/`py-2`, leading status glyph/unread dot, title, branch meta, right-aligned relative age + status pill); bottom toolbar (`Settings`, `Help`/`About`, `Workspace Overview`, `Scroll to active`). |
| **Workspace Tab Strip & Splits** | `TabBar.tsx` + `TabGroupSplitLayout.tsx` + `PaneSplitResizeHandle.tsx` | Top `4px` drag strip + `32px` tab bar (`36px` total, aligning with sidebar top chrome). Tabs `min-w-[144px] max-w-[300px]` (`2px` active bottom indicator, `bg-amber-500/10` unread wash, close `×`, `+` button opening agent/terminal create dropdown). Recursive horizontal/vertical split tree with `4px` dividers (`#d4d4d8` light / `#3f3f46` dark) and seamless perpendicular joins; inactive split group at `95%` opacity; focused pane rim flash & attention glow. |
| **Empty Split Pane (`SplitPaneLanding`)** | `SplitPaneLanding.tsx` | Centered `max-w-[380px]` `rounded-[12px]` border command card (`h-10` search input, quick actions: Default agent + preset selector, New Terminal `Mod+T`, Quick-open files, Fan-Out Agents). |
| **Terminal Pane & Overlay Header** | `TerminalPane.tsx` + `TerminalPaneHeaderOverlay.tsx` + `terminal.css` | `24px` monospace header overlay (status dot/label, session title, branch chip) OR `[data-chromeless]` hover action cluster (split H, split V, zoom/expand, search `Mod+F`, close `×`) over `23px` radial gradient scrim. Active WebGL on visible panes only; background panes detach cleanly. |
| **Right Sidebar / Inspector** | `RightSidebar.tsx` + `source-control/` + `file-explorer/` | Configurable `min 220px` right drawer (`340px` default) on `bg-sidebar` (`#171717` dark / `#fafafa` light) with top segmented activity bar (`Source Control` `GitBranch` & `Files` `FolderTree`, plus close button). Zero polling (updated by Rust active-worktree watcher). |
| **Source Control Panel** | `SourceControlChangeScopeBar` + `UncommittedEntryRow` + `CommitArea` | Commit message composer (`Ctrl+Enter` or button commit), collapsible `Staged Changes` & `Changes` lists (`py-1 text-xs`), tree/flat view toggle, `M`/`A`/`D`/`U`/`!` status badges in git decoration hues, hover actions (`Stage +`, `Unstage -`, `Discard ↩` with confirmation modal), branch + `↑ahead ↓behind` header. |
| **File Explorer** | `FileExplorerToolbar` + `FileExplorerRow` | Lazy directory tree indented `depth * 16 + 8px`, file icons, refresh/collapse controls, single-click opens in editor tab, drag path drops cleanly into any active terminal pane. |
| **Code Editor & Diff Viewer** | `EditorPanelHeader.tsx` + `CombinedDiffToolbar.tsx` + `DiffViewer` + `CodeEditor` | `.editor-header` (`min-height: 32px; px-[14px]`) on `bg-editor-surface` (`#1e1e1e` dark / `#ffffff` light) with unified vs side-by-side toggle (`Rows2` / `Columns2`), hunk `Stage`/`Unstage`/`Discard` actions, binary/truncation banner for huge diffs/files, and lazy CodeMirror 6 (`Mod+S`). |
| **Command Palettes (`Mod+K` & `Mod+P`)** | `WorktreeJumpPaletteSurface.tsx` + `QuickOpen.tsx` | **`Mod+K` (Search Everything):** `w-[900px] max-w-[96vw]` centered-top (`min(10%, 4rem)`) searching commands, worktrees, terminals, agents, settings sections, and files via Rust/UI fuzzy match.<br>**`Mod+P` (Go to File):** Fast Rust-indexed quick file opener with `path:line:col` parsing. |
| **Worktree Create & Safe Delete Modals** | `NewWorkspaceComposerModal` + `DeleteWorktreeDialog` | `480px` form dialog for branch/base/label; `420px` alert confirmation when deleting dirty worktrees (`force = true`). |
| **Fan-Out & Agent Launch Modals** | `AgentLaunchPicker` / Fan-Out Modal | Clean Radix/floating form dialog matching upstream dialog elevation (`480px` / `520px`, crisp neutral inputs & buttons) launching 1 agent or N parallel agents across N isolated worktrees side by side. |
| **Settings Screen (Phase 1 Sections)** | `Settings.tsx` (`SettingsSidebar` + scrollable sections) | Two-column workspace view (`240px` left settings nav with search `Mod+F` + right scrollable card groups) containing Phase 1 sections: **Appearance** (Theme Dark/Light, Terminal Palette, Font Size/Family, Scrollback Cap), **Agents** (TOML presets viewer/editor & config path), **Shortcuts** (keybindings reference & customization), **Notifications** (mute toggle), and **About Keel** (version and upstream MIT attribution referencing [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) and the companion root MIT license file). Opens cleanly inside workspace without shifting omitted Phase 2 sections. |
| **Status Bar** | `StatusBarSurface.tsx` | `24px` (`min-h-[24px]`) `border-t border-border` bottom strip displaying Engine connection state, active terminal count, Rust engine RSS, full app tree RSS, CPU %, and clickable per-session ring buffer breakdown popover (`KiB / 4096 KiB`), plus Mute / Palette / Settings quick actions. |
| **Notifications & Errors** | `sonner` Toaster + `AlertDialog` | Bottom-right `sonner` toasts (`Needs Input` / `Done` with `Jump to Session` button + dismiss), native OS desktop notification once per transition, inline non-blocking error banner. |

*(Explicitly omitted per Phase 1 Section 4: embedded Chromium browser tab/controls, Design Mode annotator, GitHub/Linear/Jira connectors, SSH remote hosts/server bar, Mobile pairing, MCP Marketplace, Automations/Bots, and telemetry opt-ins — leaving navigation slots clean without empty placeholders.)*

---

## 3. Exact Design Tokens & CSS Variables

Stored centrally in `ui/src/styles/tokens.css` (imported into `ui/src/index.css` with `@import 'tailwindcss'`). No component hardcodes hex surfaces outside `tokens.css` and `xterm` palette definitions.

### Surfaces & Chrome Colors

| CSS Token | Light (`:root`) | Dark (`.dark`) | Role |
|---|---|---|---|
| `--background` | `#ffffff` | `#0a0a0a` | Root canvas background |
| `--editor-surface` | `#ffffff` | `#1e1e1e` | Code viewer & diff surface |
| `--foreground` | `#0a0a0a` | `#f0f0f0` | Primary ink |
| `--card` / `--popover` | `#ffffff` | `#171717` | Panel, card, menu surface |
| `--primary` / `--primary-foreground` | `#171717` / `#fafafa` | `#e5e5e5` / `#171717` | Primary button fill & text |
| `--secondary` / `--secondary-foreground` | `#f5f5f5` / `#171717` | `#262626` / `#f0f0f0` | Secondary surface & text |
| `--muted` / `--muted-foreground` | `#f5f5f5` / `#696969` | `#262626` / `#acacac` | Subdued surface & label text |
| `--accent` / `--accent-foreground` | `#f5f5f5` / `#171717` | `#404040` / `#f0f0f0` | Hover highlight |
| `--border` / `--input` | `#e5e5e5` / `#e5e5e5` | `rgb(255 255 255 / 0.07)` / `rgb(255 255 255 / 0.15)` | 1px hairlines & inputs |
| `--ring` | `#a1a1a1` | `#737373` | Focus outline & drag seam highlight |
| `--worktree-sidebar` | `#f5f5f5` | `#2a2a2a` | Lifted/recessed left sidebar |
| `--worktree-sidebar-accent` | `#eaeaea` | `#353535` | Sidebar row hover / active accent |
| `--worktree-sidebar-border` | `#e5e5e5` | `rgb(255 255 255 / 0.07)` | Sidebar internal border |
| `--worktree-sidebar-section-divider` | `#d4d4d8` | `rgb(255 255 255 / 0.14)` | Section seam |
| `--sidebar` | `#fafafa` | `#171717` | Right inspector surface |
| `--sidebar-border` | `#e5e5e5` | `rgb(255 255 255 / 0.07)` | Inspector edge hairline |
| `--floating-surface` | `rgba(255, 255, 255, 0.82)` | `rgba(0, 0, 0, 0.72)` | Translucent overlay menus |
| `--dialog-surface` | `rgba(255, 255, 255, 0.96)` | `rgba(23, 23, 23, 0.96)` | Modal card background |
| `--tab-bar` | `#ffffff` | `#171717` | Tab bar backdrop |
| `--tab-contrast-mix` | `8%` | `11%` | Tab active/inactive mix ratio |
| `--split-divider` / `--split-divider-hover` | `#868690` / `#71717a` | `#71717a` / `#a1a1aa` | Tab-group split divider |
| `--terminal-divider-color` | `#d4d4d8` | `#3f3f46` | Intra-tab pane divider (`4px`) |

### Semantic Status & Git Tokens

- **Agent States:** Working `--agent-working: #eab308` (`yellow-500`) / `--agent-working-text: #b45309` (light) / `#facc15` (dark); Needs Input `--agent-question: #ea580c` (light) / `#f97316` (dark), `--agent-question-text: #c2410c` (light) / `#fdba74` (dark); Done `--status-success: #147638` (light) / `#86efac` (dark); Unread dot `--unread: #3b82f6` (light) / `#60a5fa` (dark); Error/Destructive `--destructive: #e40014` (light) / `#ff6568` (dark).
- **Git File Decorations:** Added `#587c0c` / `#81b88b`, Modified `#895503` / `#e2c08d`, Deleted `#ad0707` / `#c74e39`, Renamed `#007acc` / `#73c991`, Untracked `#007100` / `#73c991`, Ignored `#737373` / `#808080`.
- **Git Diff Tints:** Added bg `13%` (light) / `16%` (dark), gutter `26%` / `30%`; Removed bg `11%` / `18%`, gutter `22%` / `32%`.

### Typography, Layout Dimensions, Radii & Shadows

- **Fonts:** `--font-sans: 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`; `--font-mono: 'SF Mono', SFMono-Regular, ui-monospace, 'Cascadia Code', Consolas, monospace`.
- **Scale:** `text-3xs` (`10px / 14px`), `text-2xs` (`11px / 16px`), `text-xs` (`12px / 16px`), `text-sm` (`14px` UI buttons / `13px` sidebar rows), `text-settings-detail` (`12.5px`), `text-settings-heading` (`15px`).
- **Heights & Widths:** `--app-header-height: 36px`, `--workspace-tab-row-height: 32px`, `4px` top tab drag strip, `--status-bar-height: 24px`, left sidebar default `240px` (`220–500px`), right inspector default `340px` (`>= 220px`), pane header overlay `24px`.
- **Radii:** `--radius: 0.625rem` (`10px` dialogs/cards), `12px` command & dropdown menus, `8px` worktree cards, `6px` buttons & inputs, `4px` tags/scrollbars.
- **Z-Index Layers:** Terminal canvas `0`, floating chromeless pane toolbar `10`, split divider grab zones `11`, sidebar resize handle `20`, floating popovers/dropdowns `40`, command palettes & modals `50`, sonner toasts `60`.
- **Transitions:** Standard hover/color transitions `100ms–150ms cubic-bezier(0.2, 0, 0, 1)`; `prefers-reduced-motion: reduce` disables animations; theme switches suppress mid-swap transitions briefly so palette updates cleanly without desync.

---

## 4. Layout Map, Interaction Spec & Keybindings

- **Window Layout Grid:** Flex column full viewport (`100vw × 100vh`) with expandable main workspace row (`flex-1 min-h-0 flex`):
  - Left column (`WorktreeSidebar`, collapsible via `Mod+B`, width persisted in `config` / UI state)
  - Center area (top `4px` drag strip + `32px` `TabBar` -> active pane/split tree OR `Settings` / `Landing` view)
  - Right column (`RightSidebar`, collapsible via `Mod+L`, width persisted)
  - Bottom `StatusBar` (`24px` fixed, shows Engine RSS / App Tree RSS / CPU / Session Buffers / Mute / Settings)
- **Keyboard Shortcuts (Windows/Linux & macOS):**
  - `Mod+K`: Search everything (`WorktreeJumpPalette`)
  - `Mod+P`: Go to File (`QuickOpen`)
  - `Mod+,` (and clickable gear in sidebar footer / status bar): Open Settings
  - `Mod+B` / `Mod+L`: Toggle Left / Right Sidebar
  - `Mod+Shift+E` / `Mod+Shift+G`: Open File Explorer / Source Control in Right Sidebar
  - `Mod+T`: New Terminal Tab
  - `Mod+W`: Close Active Pane / Tab
  - `Mod+Shift+D` (Win/Linux) / `Mod+D` (macOS): Split Pane Right
  - `Alt+Shift+D` (Win/Linux) / `Mod+Shift+D` (macOS): Split Pane Down
  - `Mod+Shift+Enter`: Expand / Collapse (Zoom) Focused Pane
  - `Mod+[` / `Mod+]` (plus `Mod+Alt+Arrow` spatial): Focus Previous / Next Pane
  - `Ctrl+Tab` / `Ctrl+Shift+Tab`: Cycle Tabs
  - `Mod+Shift+ArrowUp` / `Mod+Shift+ArrowDown`: Previous / Next Worktree
  - `Mod+N` / `Mod+Shift+N`: Create New Worktree
  - `Mod+F`: Find in active terminal scrollback / active editor / settings
  - `Mod+S`: Save active file in CodeMirror editor
- **Drag & Drop:**
  - Drag worktree sidebar border (`9px` handle) or right inspector left border (`6px` handle) to resize cleanly with minimum bounds.
  - Drag intra-tab split dividers (`4px` + `7px` grab reach) smoothly updating split ratio.
  - Drag files from File Explorer into any terminal pane to insert the shell-escaped path at the cursor.

---

## 5. Terminal Visual Specification

- **Library:** `@xterm/xterm` + `@xterm/addon-fit`, `@xterm/addon-search`, `@xterm/addon-unicode11`, `@xterm/addon-web-links`, lazy `@xterm/addon-webgl` (visible panes only).
- **Typography & Cursor:** `fontSize: 14` (user-configurable via `config.toml`), `fontWeight: '300'`, `fontWeightBold: '500'`, `cursorStyle: 'block'`, `cursorBlink: true`, `cursorInactiveStyle: 'outline'`, `scrollbar: { width: 7 }`.
- **Palettes (`defaults.ts`):**
  - **Dark (`Ghostty Default Style Dark`):** background `#282c34`, foreground `#ffffff`, cursor `#ffffff`, cursorAccent `#282c34`, selection `#5a7898`, ANSI 0–15 (`#1d1f21`, `#cc6666`, `#b5bd68`, `#f0c674`, `#81a2be`, `#b294bb`, `#8abeb7`, `#c5c8c6`, bright `#666666`, `#d54e53`, `#b9ca4a`, `#e7c547`, `#7aa6da`, `#c397d8`, `#70c0b1`, `#eaeaea`).
  - **Light (`Builtin Tango Light`):** background `#ffffff`, foreground `#2e3434`, cursor `#2e3434`, cursorAccent `#ffffff`, selection `#accef7`, ANSI 0–15 (`#2e3436`, `#cc0000`, `#4e9a06`, `#8e7700`, `#3465a4`, `#75507b`, `#05727e`, `#6a6a6a`, bright `#555753`, `#ef2929`, `#1b7a1b`, `#6d5a00`, `#204a87`, `#ad7fa8`, `#034b50`, `#3d3d3d`).
- **Dividers & Active Highlight:** `4px` dividers (`#3f3f46` dark / `#d4d4d8` light) extending cleanly at joins; focused split pane flashes `1.5px` `--terminal-pane-locate` rim (`blue-400`/`blue-600`) and dims inactive panes gently or displays clean focus highlight; terminal attention state applies orange/amber ring glow.
