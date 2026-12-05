# Reference Baseline Measurements and Estimates

## 1. Environment Feasibility for Running the Reference App

The reference Electron/TypeScript application in `reference/` **cannot be built or launched locally** in this environment without modifying host toolchains and installing multi-gigabyte dependencies:

- `reference/node_modules` and `reference/out` are not present.
- `package.json` pins `pnpm@12.18.0` and `bun` (`1.4.4`) alongside native Electron addons (`node-pty`, `@parcel/watcher`, `@vscode/windows-process-tree`, custom Windows N-API addons) and standalone MSVC Rust binaries.
- On this workstation, Visual Studio Build Tools 2026 (`VC.Tools`) lacks the Windows 10/11 SDK (`Lib`/`Include`), blocking MSVC / `node-gyp` native rebuilds of the Electron reference.

Accordingly, Section 2 records **actual measured numbers extracted from the reference repository's own committed Windows 11 benchmark logs**, and Section 3 provides **clearly labeled estimates** for process memory where upstream JSON fixtures did not record full multi-process working sets.

---

## 2. Documented Reference Benchmarks (Windows 11, Upstream Artifacts)

Measured on Windows 11 (`win32 10.0.26200`, `x64`, Intel Core Ultra 9 185H) in `reference/tests/tools/benchmarks/results/`:

| Scenario | Source Artifact | Metric | Measured Value |
|---|---|---|---|
| Cold startup (pre-ACL fix) | `startup-baseline-2026-06-10T19-36-01-305Z.json` | `spawnToAppReady` | 7,672.5 ms |
| Cold startup (pre-ACL fix) | `startup-baseline-2026-06-10T19-36-01-305Z.json` | `aclGrantMs` | 15,647 ms |
| Cold startup (pre-ACL fix) | `startup-baseline-2026-06-10T19-36-01-305Z.json` | `did-finish-load` | **26,054 ms** |
| Cold startup (post-ACL fix, steady) | `startup-acl-fix-steady-2026-06-10T19-41-40-683Z.json` | `spawnToAppReady` (median) | 638.3 ms |
| Cold startup (post-ACL fix, steady) | `startup-acl-fix-steady-2026-06-10T19-41-40-683Z.json` | `windowCreatedToLoaded` (median) | 982 ms |
| Cold startup (post-ACL fix, steady) | `startup-acl-fix-steady-2026-06-10T19-41-40-683Z.json` | `totalToDidFinishLoad` (median) | **1,795.3 ms** |
| Terminal tab create (`n=8`) | `terminal-perf-baseline-2026-07-02T07-23-46-933Z.json` | `ptyBindMs` median / p95 | 484 ms / 5,854 ms |
| Terminal tab create (`n=8`) | `terminal-perf-baseline-2026-07-02T07-23-46-933Z.json` | `paintSettleMs` median / p95 | 501 ms / 5,878 ms |
| Terminal tab create (post-fix `abdf`) | `terminal-perf-fix-abdf-2026-07-02T07-59-11-820Z.json` | `paintSettleMs` median / p95 | 516 ms / 4,864 ms |
| Terminal tab create (post-fix `abdf`) | `terminal-perf-fix-abdf-2026-07-02T07-59-11-820Z.json` | Long tasks / max duration | 26 tasks / 397 ms |
| Tab switch (`n=24`, post-fix `abdf`) | `terminal-perf-fix-abdf-2026-07-02T07-59-11-820Z.json` | `paintSettleMs` median / p95 | 76 ms / 136 ms |
| Workspace switch (`n=12`, post-fix `abdf`) | `terminal-perf-fix-abdf-2026-07-02T07-59-11-820Z.json` | `paintSettleMs` median / p95 | 192 ms / 573 ms |

Upstream resource/memory thresholds documented in `reference/config/scripts/performance/`:
- Main-process heap baseline per live idle chat (`fleet-gate-chat-memory.mjs`): `0.25–0.40 MB` per chat (growth guard `0.75 MB/chat`); whole-app soak drift guard `max(10%, 100 MB)` over 10-chat baseline (`fleet-gate-app-memory-soak.mjs`).
- Renderer queued character ceiling under load (`terminal-perf-report-budgets.mjs`): `2 MiB` steady / `3.5 MiB` transient peak; `25 ms` median / `300 ms` worst typing latency budget.

---

## 3. Estimated Reference Memory & Footprint (Clearly Labeled Estimates)

Because upstream JSON result files in `reference/tests/tools/benchmarks/results/` did not capture Windows working-set snapshots for the full Electron process tree (`main` + Chromium `renderer` + `gpu` + `utilityProcess` + `node` PTY daemon), the figures below are **engineering estimates** based on Electron 45 + Chromium + Node 24 + Monaco + `xterm.js` architecture:

| Metric | Reference (Estimate) | Keel Phase 1 Target Budget |
|---|---|---|
| Cold start to interactive window | ~1,800 ms (observed post-fix median `1,795.3 ms`) | **< 700 ms** |
| Total working set, idle, 4 terminals open | **~550–800 MB** *(estimate)* | **< 200 MB** |
| Idle engine/main process alone | **~180–280 MB** *(estimate: Electron main + Node daemon + V8)* | **< 40 MB** |
| Extra RAM per additional hidden terminal | **~15–40 MB** *(estimate without cold-parking; lower with cold-park)* | **< 3 MB** (excl. scrollback) |
| Keystroke-to-echo latency (p95) | **~25–80 ms** *(estimate; upstream typing budget allows 25 ms median / 300 ms worst)* | **< 16 ms** |
| 100 MB flood (`cat` / `yes`) | Buffered via multi-tier JS batcher (`256 KB` pause); longtasks observed | UI responsive, zero unbounded growth |
| Packaged desktop footprint | **~350–500 MB** *(estimate: Electron + Chromium + Node + Monaco + native deps)* | **< 30 MB** binary |
