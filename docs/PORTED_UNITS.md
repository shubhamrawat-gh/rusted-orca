# Ported Units Ledger (`rust-anything`)

Tracks pure-logic units evaluated or ported from the reference repository with `rust-anything`. Recorded regression fixtures are preserved under `tests/fixtures/recorded/`.

| Unit | Reference Source | Target Crate | Recorded Cases | Gate Result | Notes |
|---|---|---|---:|---|---|
| `shell-args.ts` | `src/shared/shell-args.ts` | `engine-agents` (`parse_shell_args`) | 222 | Passed (`--kind wasm`, 222/222 exact, 100% coverage, 0 warnings, 0 unsafe) | Bridged cleanly via `--kind wasm` + GNU host toolchain (MSVC `link.exe` absent locally for `napi`; documented in [DECISIONS.md](DECISIONS.md)). Fixtures replayed in [tests/fixtures/recorded/shell_args/cases.jsonl](../tests/fixtures/recorded/shell_args/cases.jsonl). |
| `git-worktree-porcelain-parser.ts` (+ `git-cquoted-path.ts`) | `src/shared/git/worktrees/git-worktree-porcelain-parser.ts` | `engine-git` (`parse_worktree_list`, `decode_git_cquoted_path`) | 231 | Passed (`--kind wasm`, 231/231 exact, 98% line coverage, 0 warnings, 0 unsafe) | NUL & newline porcelain splitting plus multi-byte UTF-8 octal C-quote decoding. Fixtures archived & replayed in [tests/fixtures/recorded/worktree_parser/cases.jsonl](../tests/fixtures/recorded/worktree_parser/cases.jsonl). |
| `branch-ref-label.ts` | `src/shared/git/refs/branch-ref-label.ts` | `engine-git` (`branch_ref_label`) | 444 | Passed (`--kind wasm`, 444/444 exact, 0 warnings, 0 unsafe) | `--keep branchRefLabels` (JS `Map` marker escaped under `wire.rs` `Schema::Dyn`). Fixtures archived & replayed in [tests/fixtures/recorded/branch_label/cases.jsonl](../tests/fixtures/recorded/branch_label/cases.jsonl). |
