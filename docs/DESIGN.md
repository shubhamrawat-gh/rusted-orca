# Keel Design System

## 1. Visual Identity

Keel is a **dark-first, dense, calm, high-contrast** workbench engineered for parallel CLI coding agents. The chrome recedes behind monospace terminal surfaces, diffs, and code panes.

- **Accent discipline:** One primary brand accent (`--accent`: `#2dd4bf` dark / `#0f766e` light) used strictly for active indicators, primary confirmations, and focus rings.
- **Typography:** Monospace-forward (`--font-mono`) for terminal panes, paths, branch names, git diffs, numeric HUD metrics, and keyboard shortcut badges; clean system UI sans (`--font-sans`) for navigation labels and settings forms.
- **Density:** Compact workbench rows (`26px` status bar, `32px` tab bar, `248px` worktree sidebar) maximizing terminal area.

## 2. Token Architecture

All visual values are defined in [`ui/src/styles/tokens.css`](../ui/src/styles/tokens.css) using CSS custom properties and shared seamlessly between dark (default) and light (`data-theme="light"`) themes:

| Role | Tokens | Purpose |
|---|---|---|
| Surfaces | `--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-elevated`, `--bg-hover`, `--bg-active`, `--bg-terminal` | Layered neutral slate hierarchy without harsh borders |
| Text | `--text-primary`, `--text-secondary`, `--text-muted`, `--text-inverse` | AA/AAA contrast across dark and light modes |
| Borders & Focus | `--border-subtle`, `--border-default`, `--border-strong`, `--focus-ring` | 1px hairlines and visible keyboard focus outlines |
| Accent | `--accent`, `--accent-hover`, `--accent-muted` | Active pane highlight, primary actions, badges |
| Status | `--status-idle`, `--status-working`, `--status-needs-input`, `--status-done`, `--status-error` | Agent lifecycle badges and notifications |
| Git | `--git-added`, `--git-modified`, `--git-deleted`, `--git-renamed` | Diff gutters and changed-file indicators |
| Scale | `--space-1..6`, `--radius-sm..pill`, `--text-2xs..lg`, `--font-size-base` | Consistent spacing, radii, and user-scalable font sizing |

## 3. Workspace Layout

```text
+-----------------------------------------------------------------------+
| Sidebar (Projects > Worktrees) | Center Tabs + Split Panes | Git Panel |
|  - Repo list & add button      |  - Terminal / File / Diff | - Changed |
|  - Worktrees + status badges   |  - Infinite H/V splits    | - Hunks   |
|  - Agent launch / Fan-out      |  - Zoom pane & search     | - Commit  |
+-----------------------------------------------------------------------+
| Bottom Status Bar: Worktree branch | Agent summary | Resource HUD     |
+-----------------------------------------------------------------------+
```

## 4. Accessibility & Motion

- Every interactive control carries explicit `aria-label` / `role` attributes and `:focus-visible` outlines (`2px solid var(--focus-ring)`).
- Contrast targets WCAG AA minimum (`>= 4.5:1` body text, `>= 3:1` UI graphics).
- Font sizes scale via `--font-size-base` and terminal zoom settings.
- Transitions are kept minimal (`<= 100ms` or instant) and disabled automatically under `@media (prefers-reduced-motion: reduce)`.
