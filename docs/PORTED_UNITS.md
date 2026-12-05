# Ported Units Ledger (`rust-anything`)

Tracks pure-logic units evaluated or ported from the reference repository with `rust-anything`. Recorded regression fixtures are preserved under `tests/fixtures/recorded/`.

| Unit | Reference Source | Target Crate | Recorded Cases | Gate Result | Notes |
|---|---|---|---:|---|---|
| `shell-args.ts` | `src/shared/shell-args.ts` | `engine-agents` (`parse_shell_args`) | 222 | Passed (`--kind wasm`, 222/222 exact, 100% coverage, 0 warnings, 0 unsafe) | Bridged cleanly via `--kind wasm` + GNU host toolchain (MSVC `link.exe` absent locally for `napi`; documented in [DECISIONS.md](DECISIONS.md)). Fixtures replayed in [tests/fixtures/recorded/shell_args/cases.jsonl](../tests/fixtures/recorded/shell_args/cases.jsonl). |
