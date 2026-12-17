# Keel — website

A single-page product site for **Keel**, the Orca workbench rebuilt as a pure-Rust
engine. Built as a standalone Vite app so it can be deployed anywhere without
touching the Tauri desktop bundle.

## Stack

- **React 19** + **TypeScript**
- **Vite 6**
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **Motion** (`motion/react`) for scroll reveals, layout transitions, and counters
- **Lenis** for inertial smooth scrolling
- **Lucide** for icons
- **Geist / Geist Mono** variable fonts via Fontsource

Motion primitives are hand-built in the spirit of [Animate UI](https://animate-ui.com)
(spotlight cards, magnetic CTAs, animated counters, marquees) so there is no shadcn
registry dependency at build time.

## Run

```bash
pnpm install
pnpm dev        # http://localhost:4180
pnpm build      # typecheck + production build to dist/
pnpm preview    # http://localhost:4181
```

If pnpm blocks esbuild's postinstall, run `pnpm approve-builds` and allow `esbuild`.

## Structure

```text
website/
├─ public/                  logo, real workspace screenshots, robots, manifest
├─ src/
│  ├─ components/
│  │  ├─ sections/          Nav, Hero, Metrics, Bento, Orchestrate, Cli,
│  │  │                     Architecture, Showcase, Faq, Cta, Footer
│  │  └─ ui/                Workbench, CommandPalette, Reveal, Counter,
│  │                        SpotlightCard, Magnetic, Marquee, Logo, ...
│  ├─ hooks/                smooth scroll, scroll lock, typewriter, copy
│  ├─ lib/                  cn(), section scrolling
│  ├─ App.tsx
│  └─ index.css             design tokens, utilities, keyframes
└─ scripts/                 Playwright screenshot helpers (local only)
```

## Windows downloads

By default both Windows buttons link to the tagged installer on GitHub Releases. Set `WINDOWS_VERSION` in `src/data/site.ts` when publishing a new version. To also host the binary on Pages, set `VITE_WINDOWS_MIRROR=true` during the site build, then put the matching `Keel_<version>_x64-setup.exe` and its `.sha256` file in `dist/downloads/` before deploying. Keep those generated files off the source branch. Verify that the published downloads match the release hash.

## Content

All benchmark numbers and product claims come from the repository itself:

- `README.md` — overview, benchmarks table, CLI, shortcuts
- `docs/BENCHMARKS.md` — methodology and measured release-LTO numbers
- `docs/ARCHITECTURE.md` — crate graph and threading model
- `docs/DESIGN.md` / `ui/src/styles/tokens.css` — identity and tokens

The site intentionally states that Orca is MIT licensed by Stably and that Keel is an
independent clean-room port. It links to the upstream project rather than implying
affiliation.

## Interactions

- `⌘K` / `Ctrl+K` command palette with fuzzy filter and keyboard navigation
- Animated fan-out simulation (select agents, edit the prompt, run/reset)
- Animated benchmark counters and before/after latency bars
- Dark/light real-screenshot toggle
- Interactive FAQ accordion
- Magnetic CTAs, pointer spotlight cards, cursor glow, grain, scroll progress
- Reduced-motion support throughout (`prefers-reduced-motion`)

## Deploy

`pnpm build` emits a fully static `dist/` directory. Serve it from any static host
(Cloudflare Pages, Vercel, Netlify, S3, nginx). The site has no server-side code and
no runtime telemetry.
