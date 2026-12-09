# Stage 3 agent study

## Codex

Reviewed the official Rust source at `5e9ddf4`, including `codex-rs/app-server-protocol/src/protocol/v2/turn.rs` and the app-server documentation. `TurnStatus` distinguishes completion, interruption and failure. A turn belongs to a thread, carries typed input and can emit item deltas and approval requests before completion. The installed CLI exposes `app-server generate-json-schema` and `generate-ts`. At C5, pin the supported CLI protocol and generate fixtures from that version. Keep native Keel events independent of Codex request and notification types. [Repository](https://github.com/openai/codex) · [App Server documentation](https://learn.chatgpt.com/docs/app-server)

## OpenCode

Reviewed the MIT-licensed canonical repository at `2d50bddd`. Its `packages/core/src/permission/policy.ts` treats tool actions and path resources separately and handles case-insensitive Windows paths. `packages/core/src/session/compaction.ts` performs compaction as a distinct model operation backed by session history. `packages/core/src/vcs/patch.ts` caps patch bytes and accounts for individual files. Its server provider handlers sit above model transport and catalog logic. Keel should preserve those boundaries with typed Rust interfaces, bounded model and tool streams, and one session owner shared by the desktop and CLI. Reuse the existing Rust PTY and git crates. [Canonical documentation](https://opencode.ai/docs/) · [MIT license](https://github.com/anomalyco/opencode/blob/dev/LICENSE)

## Local desktop reference

Reviewed the read-only checkout at `da669f0d`. Its structured Codex renderer routes message, plan, execution, patch and reasoning deltas by item identity and limits pending patch bytes. Keel should keep item identity and bounded replay in Rust and let the view subscribe to those events. Evaluate exact TypeScript mappings with `rust-anything` when implementing C5. This study incorporates design observations only.

## Keel constraints

- The engine owns session lifetime and approvals. Providers and vendor processes supply events through adapters. External content never changes permission state.
- Store stable session and item identities with monotonic event ordering. Keep replay and output within explicit byte budgets and send large payloads to disk.
- Keep provider data, TLS, MCP, indexing and git discovery off the initial terminal and desktop startup paths.
