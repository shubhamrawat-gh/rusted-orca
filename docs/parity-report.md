# Keel Visual & Token Parity Report

- Browser: C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
- Viewport: 1280×800
- Runtime Console/Page Errors: 0
- Reference Screenshots: `docs/ui-reference/` (10 captures)

## Per-Screen Verification

| Screen / State | Status | Measured Tokens & Geometry |
|---|---|---|
| Global Landing (Dark) | **PASS** | KEEL mark, action buttons, shortcut cheat sheet rendered cleanly |
| Main Workbench (Dark) | **PASS** | bg=#0a0a0a, sidebar=#2a2a2a (240px), inspector=#171717 (340px), status=24px |
| Main Workbench (Light) | **PASS** | bg=#ffffff, sidebar=#f5f5f5, inspector=#fafafa |
| Empty Split Pane Landing | **PASS** | Centered 380px command card visible on tabless worktree |
| Diff Viewer (Inline + Split Toggle) | **PASS** | Editor header (32px) + hunk controls + diff tokens verified |
| CodeMirror 6 Editor | **PASS** | Lazy CodeMirror 6 mounted inside --editor-surface (#1e1e1e) |
| Worktree Jump Palette (Mod+K) | **PASS** | Dialog width=900px (spec: 900px) |
| Quick Open (Mod+P) | **PASS** | Parsed :12 target badge and fuzzy-matched App.tsx |
| Settings & About Keel (Mod+,) | **PASS** | 280px nav sidebar + Save clearance + MIT notice attribution verified |
| Settings AI Capabilities & Onboarding | **PASS** | Onboarding checklist + Agents + Accounts + Orchestration + Computer Use + Voice verified |

## Summary

All 10/10 Phase 1 states match the extracted upstream layout dimensions, typography, and surface color tokens with zero runtime errors.