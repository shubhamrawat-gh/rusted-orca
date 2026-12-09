# Provider catalog and verification

The C0 embedded snapshot contains **329 provider metadata entries and 10,056 model entries**. Catalog visibility is independent of adapter availability and authentication.

| Verification | Providers |
|---|---|
| Live requests verified | None in C0 |
| Adapter conformance verified | None in C0 |
| Catalog entries awaiting adapter verification | All 329 |

C1 adds the OpenAI-compatible adapter and records its mock and live evidence here. C4 adds the other native adapters and documents each protocol's conformance status. Copilot and other services with restricted or unclear authentication remain policy-gated.

## Snapshot provenance

- Source retrieved on 2026-12-10. [Models.dev API](https://models.dev/api.json)
- Source SHA-256 is `7fc6018ee7e22fd6299a82f33446ea00f022f9bfe08002b5a362534f13d17036`.
- The packed snapshot is 913,262 bytes and its SHA-256 is `04a5455383fbdf6882b0175c232d8b9610c8c4b461f64e5039cf1ce5fb57de27`. The provider index is compressed separately from the per-provider model blocks.
- To rebuild, run `bash scripts/update-registry`. On Windows, the Rust packer also accepts a previously downloaded file using `cargo run -p keel-registry --no-default-features --example pack -- <path>`.
- Database copyright © 2025 models.dev, distributed under MIT. [Upstream license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE)
