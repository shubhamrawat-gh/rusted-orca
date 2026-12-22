# Third-Party Notices

This project (`Keel`) is a clean-room Rust-engine Application Development Environment whose UI layout, interaction design, design tokens, and ported UI components follow the MIT-licensed upstream `stablyai/orca` project.

- Upstream MIT copyright and permission notice: [`LICENSE-ORCA-MIT`](LICENSE-ORCA-MIT)

---

## Upstream Attribution (`stablyai/orca`)

Repository: https://github.com/stablyai/orca  
License: MIT (`LICENSE-ORCA-MIT`)

```text
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Google Antigravity

The full-color Antigravity icon is from [Google Antigravity press assets](https://antigravity.google/press/) and identifies the Google CLI. The mark belongs to Google.

## OpenCode

The provider icons come from [Models.dev](https://github.com/anomalyco/models.dev/tree/d516c2a3069bec6a888d433b9c13bb6191f957bc/providers) (MIT, see LICENSE-MODELS-DEV-MIT), [Cline](https://cline.bot), [GMI Cloud](https://www.gmicloud.ai), [Sakana](https://sakana.ai), and [OpenCode](https://github.com/anomalyco/opencode/tree/2d50bdddc21a9e106e06a875cad1ee729014276c/packages/ui/src/assets/icons/provider). Provider trademarks belong to their respective owners.

Keel uses [OpenCode’s model search](https://github.com/anomalyco/opencode/blob/2d50bdddc21a9e106e06a875cad1ee729014276c/packages/app/src/providers/models/search.ts) in `ui/src/lib/modelSearch.ts`. Copyright (c) 2025 opencode. Distributed under the [MIT license](LICENSE-OPENCODE-MIT).

## Bundled Fonts

- **Geist Font (`ui/src/assets/fonts/Geist-Variable.woff2`)** — Licensed under the SIL Open Font License 1.1 (`Copyright (c) Vercel, Inc.`).

## Models.dev provider metadata

- **Models.dev catalog** — Copyright (c) 2025 models.dev. Distributed under the [MIT license](LICENSE-MODELS-DEV-MIT). Keel distributes a compressed snapshot derived from the [Models.dev API](https://models.dev/api.json).


## Codex and Orca orchestration
OpenAI Codex, Copyright 2025 OpenAI.
The token estimator in crates/engine-core/src/hub.rs is adapted from OpenAI Codex
(codex-rs/utils/string/src/truncate.rs, revision 5e9ddf4a), Apache-2.0, see LICENSE-CODEX-APACHE.
Keel adds bounded conversation handling. Task summaries follow the Orca task list view
(src/cli/orchestration/tasks/task-agent-views.ts at da669f0d), with Keel-specific storage
and labels. See LICENSE-ORCA-MIT.
