# `rust-anything` Analysis & Porting Plan

## 1. Analysis Summary

Ran `rust-anything analyze` against the reference repository's TypeScript source packages (full repo scan was split by workspace package because the reference contains 41,675 files across tests, docs, mobile, and cloud):

### `reference/src/shared` (`analyze-shared.md`)
- **Scale:** 1 package, **4,349 source files** (`364,114` lines), **446 test files**, **616 units** across dependency waves `0–7`.
- **Readiness breakdown:** `369` ready, `240` caution, `0` blocked, `7` keep in source language.
- **Top `start_here` units:**
  1. `hashing/` (93 lines, priority 84, readiness 92, 1 test)
  2. `agent-status/activity-marks/` (195 lines, priority 81, readiness 91, 1 test)
  3. `styles/` (93 lines, priority 79, readiness 94, 1 test)
  4. `file-watch/` (99 lines, priority 77, readiness 100, 1 test)
  5. `shell-args.ts` (34 lines, priority 75, readiness 100, 1 test)
  6. `agent-hook-listener/providers/hermes/` (189 lines, priority 75, readiness 100, 1 test)
  7. `shell/launch/agents/` (373 lines, priority 74, readiness 98, 2 tests)
  8. `rpc-contract/session-tabs/` (357 lines, priority 74, readiness 97, 2 tests)
  9. `browser/screencast/` (271 lines, priority 74, readiness 96, 1 test)
  10. `speech/` (142 lines, priority 73, readiness 92, 1 test)
- **Key detected npm dependencies & Rust equivalents:** `zod` (`serde`/`garde`), `jsonc-parser` (`jsonc-parser`), `ws` (`tokio-tungstenite`), `smol-toml` (`toml`), `semver` (`node-semver`).

### `reference/src/cli` (`analyze-cli.md`)
- **Scale:** 1 package, **562 source files** (`68,200` lines), **97 test files**, **64 units** across waves `0–4`.
- **Readiness breakdown:** `16` ready, `47` caution, `1` blocked (`plugins/authoring/` using dynamic code/eval), `0` keep.
- **Note:** Most CLI units are async IPC dispatchers talking to the Electron/daemon runtime rather than pure functions, so the `keel` CLI (`crates/cli`) is written natively in Rust using `clap` + `engine-protocol`.

### `reference/src/main` (`analyze-main.md`)
- **Scale:** 1 package, **12,922 source files** (`1,494,799` lines), **2,227 test files**, **1,342 units**.
- **Readiness breakdown:** `367` ready, `969` caution, `6` blocked, `0` keep.
- **Note:** Virtually all of `src/main` consists of Electron main-process I/O, `node-pty`, SQLite persistence, and IPC lifecycle glue; pure parsing sub-units (`status-porcelain-stream.ts`, `worktree-name-sanitization.ts`, `worktree-branch-name.ts`) live alongside shared helpers and are selected below.

---

## 2. Where NOT to Use `rust-anything`

Per Section 3, we intentionally write these subsystems natively in idiomatic Rust/Svelte without `rust-anything`:
- Electron main-process I/O, lifecycle, and `UtilityWorkerHost`
- PTY spawning, `node-pty` plumbing, ring buffers, and ConPTY handling (`engine-pty`)
- Window management and Tauri v2 IPC / raw binary channels (`crates/app`)
- Svelte 5 UI (`ui/`), `xterm.js`, and CodeMirror 6 integration
- Async local socket / named pipe server (`engine-ipc`) and thin CLI (`crates/cli`)
- Embedded browser, mobile, bots, cloud relay, and remote hosts (out of Phase 1 scope)

---

## 3. Chosen Pure-Logic Porting Order

We select self-contained, recordable pure-logic units from `reference/` that map directly into Phase 1 `engine-*` crates, porting and gating them as their milestones arrive:

| Order | Target Milestone | Reference Unit / Source File | Target Crate | Why Selected |
|---:|---|---|---|--|
| 1 | **M1 / M2** | `src/shared/shell-args.ts` (`parseShellArgs`, 34L, readiness 100) | `engine-agents` | Leaf unit, zero external imports, used for preset command/arg parsing |
| 2 | **M2** | `src/shared/worktree/paths/` + `src/main/ipc/worktrees/paths/worktree-name-sanitization.ts` | `engine-git` | Sanitization rules, Windows reserved device-name escaping, branch segment cleanup |
| 3 | **M2** | `src/main/git/source-control/status/status-porcelain-stream.ts` + `src/shared/git/status/` | `engine-git` | `git status --porcelain=v2 -z` record parsing and branch ahead/behind decoding |
| 4 | **M4** | `src/shared/agent-status/title/` (`agent-title-core.ts`, `agent-title-status.ts`, `osc-title-extraction.ts`) + `agent-status/activity-marks/` | `engine-agents` | Terminal title glyphs, Braille/quarter spinners, permission/working/idle keyword heuristics |
| 5 | **M5** | `src/shared/git/diff/` (`git-change-list.ts`) + `src/shared/source-control/diff/` (`diff-whitespace.ts`) | `engine-git` | Diff change classification and whitespace/render budget helpers |
| 6 | **M6** | `src/shared/text-search/text-match-ranges.ts` (readiness 87) + fuzzy ranking logic (`quick-open` / `palette-match` core) | `engine-core` | Command palette (`Ctrl/Cmd+K`) fuzzy matching and match-highlight indices |

---

## 4. Verification & Fallback Policy

For each unit above:
1. Run `rust-anything bridge` -> `record` (against Node 24 / curated edge-case `--inputs` fixtures) -> port `src/port.rs` -> `build` -> `diff` -> `gate`.
2. Copy the validated Rust logic into the target `crates/engine-*` module and preserve the recorded `cases.jsonl` fixtures under `tests/fixtures/recorded/<unit>/` as regression tests executed by `cargo test --workspace`.
3. If any unit cannot run directly under standalone Node (e.g., workspace/alias imports across dozens of TS files without `node_modules`) or cannot reach `gate` in a reasonable number of rounds, implement it idiomatically by hand with `proptest` property tests and record the exact reason in `docs/DECISIONS.md` and `docs/PORTED_UNITS.md`.
