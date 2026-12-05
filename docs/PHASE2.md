# Keel Phase 2 Roadmap

Phase 1 proved the Rust core (`11.53 MiB` idle standalone engine RSS, `60 KiB` per hidden terminal, `0.90 ms` median ConPTY echo, `11.54 MiB` desktop executable, and zero memory leak across concurrent terminals). The items below capture out-of-scope features intentionally deferred from Phase 1 ([`docs/RECON.md`](RECON.md)) alongside architecture opportunities surfaced by Phase 1 profiling ([`docs/BENCHMARKS.md`](BENCHMARKS.md)).

---

## Priority 1 — Architecture & Footprint Wins (From Phase 1 Profiling)

1. **Optional Native GPU Renderer / Windows WebView2 Footprint Reduction**
   - **Motivation:** Phase 1 profiling showed Edge WebView2 contributes `~328 MiB` across 6 Chromium sandbox processes on Windows 11 even when Keel's own Rust core uses only `11.5–17.7 MiB`.
   - **Plan:** Evaluate Tauri/WebView2 memory-tuning flags (and WebGL context pooling optimizations) for near-term savings, plus benchmark an optional pure-Rust `wgpu` + `alacritty_terminal` native viewport behind a feature flag for sub-80 MB total system footprint.
2. **Rust-Side Virtual Terminal Screen Snapshots (`vte` / `alacritty_terminal`) for Cold Re-attach**
   - **Motivation:** Current UI reload replay streams the bounded raw byte ring (up to `4 MiB`). Adding an optional screen snapshot generator in Rust allows instant deterministic rehydration of complex TUI layouts (e.g., Vim, Claude TUI) with bounded kilobyte payloads and server-side scrollback search.
3. **Global Workspace Text Search (`ripgrep` / `ignore` crate)**
   - **Motivation:** Phase 1 ships in-terminal scrollback search (`SearchAddon`), Command Palette fuzzy file jump, and CodeMirror file search. Phase 2 should add multi-file project grep (`Cmd/Ctrl+Shift+F`) backed directly by the Rust `ignore` + `grep-searcher` crates.

---

## Priority 2 — Remote & OS Environment Extensions

4. **SSH Remote Worktrees & Headless `keel-daemon` Pairing**
   - Split `engine-core` cleanly over SSH/stdio or Noise-encrypted tunnels so local `Keel` UI/CLI seamlessly attaches to remote Linux devboxes and persists long-running agents across laptop sleeps.
5. **WSL Guest Mirroring & Distro-Aware Indexing**
   - Extend Phase 1's direct `wsl.exe` shell support with fast WSL guest-side filesystem watching and native UNC path translation in Git and File panels.
6. **Optional Loopback Hook Bridge for Deeper Agent Introspection**
   - Add opt-in structured hook endpoints (scoped strictly to loopback / local socket) for tool-call timelines alongside Phase 1's zero-config PTY/OSC/regex detection.

---

## Priority 3 — Developer Workflow & Integrations

7. **Diff Line Annotations ("Send Review Comment to Agent")**
   - Click any line/hunk in `DiffViewer.svelte` to compose review notes and inject structured feedback directly into the worktree's active agent terminal.
8. **Issue / Pull-Request Provider Plugins (GitHub / GitLab / Linear / Jira)**
   - Opt-in workspace connectors for creating worktrees directly from assigned issues, viewing CI check status, and opening PR drafts.
9. **Rich Specialized Viewers (PDF, CSV, Notebooks, Rendered Markdown Preview)**
   - Keep lazy-loaded CodeMirror 6 as the primary fast viewer/editor while dynamically loading dedicated viewers only when requested.
10. **Structured Multi-Agent Orchestration & Task DAGs**
    - Build an explicit task graph and artifact handoff layer on top of `keel`'s Phase 1 local JSON-RPC (`term send` / `term read` / `worktree create` / `agent launch`) and Fan-Out primitives.
