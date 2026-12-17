import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { BENCHMARK_NUMBERS } from './src/data/benchmarks'

const STATIC_ROUTES = [
  {
    path: 'workbench',
    title: 'Workbench — Keel',
    description:
      'Isolated git worktrees, infinite binary split terminals, lazy CodeMirror 6, and event-driven diff review.',
  },
  {
    path: 'benchmarks',
    title: 'Benchmarks — Keel',
    description: `Release LTO measurements: ${BENCHMARK_NUMBERS.coldBootMs} ms cold boot, ${BENCHMARK_NUMBERS.echoP50Ms.toFixed(2)} ms p50 echo, ${BENCHMARK_NUMBERS.engineIdleMib} MiB idle engine RSS, and process-tree attribution.`,
  },
  {
    path: 'architecture',
    title: 'Architecture — Keel',
    description:
      'Pure-Rust workspace topology, blocking PTY threads, zero JSON/base64 hot paths, and strict security boundaries.',
  },
  {
    path: 'cli',
    title: 'CLI & Quickstart — Keel',
    description:
      'Local JSON-RPC control over Windows named pipes and Unix domain sockets, plus source build instructions.',
  },
  {
    path: 'download',
    title: 'Download — Keel',
    description:
      'Download the Windows x64 installer with the Keel CLI, or build from source.',
  },
  {
    path: 'docs',
    title: 'Docs, Config & Roadmap — Keel',
    description:
      'Hot-reloaded config.toml reference, Phase 2 engineering roadmap, FAQ, and MIT attribution.',
  },
] as const

function escapeHtmlAttr(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function ghPagesRoutesPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'keel-gh-pages-routes',
    configResolved(config) {
      outDir = config.build.outDir
    },
    closeBundle() {
      const resolvedOutDir = path.resolve(outDir)
      const templatePath = path.join(resolvedOutDir, 'index.html')
      if (!fs.existsSync(templatePath)) return
      const homeDesc = escapeHtmlAttr(
        `Keel is a pure-Rust engine and workbench booting in ${BENCHMARK_NUMBERS.coldBootMs} ms with ${BENCHMARK_NUMBERS.engineIdleMib} MiB idle engine RSS and ${BENCHMARK_NUMBERS.echoP50Ms.toFixed(2)} ms p50 keystroke echo.`,
      )
      const homeTwitterDesc = escapeHtmlAttr(
        `${BENCHMARK_NUMBERS.coldBootMs} ms cold boot, ${BENCHMARK_NUMBERS.engineIdleMib} MiB idle engine RSS, ${BENCHMARK_NUMBERS.hiddenEngineKib} KiB per hidden terminal, and a ${BENCHMARK_NUMBERS.installerMib} MiB installer.`,
      )
      const template = fs
        .readFileSync(templatePath, 'utf8')
        .replace(
          /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
          `<meta name="description" content="${homeDesc}" />`,
        )
        .replace(
          /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
          `<meta name="twitter:description" content="${homeTwitterDesc}" />`,
        )
      fs.writeFileSync(templatePath, template)

      fs.writeFileSync(path.join(resolvedOutDir, '.nojekyll'), '')

      for (const route of STATIC_ROUTES) {
        const title = escapeHtmlAttr(route.title)
        const desc = escapeHtmlAttr(route.description)
        const html = template
          .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
          .replace(
            /<meta\s+name="description"\s+content="[^"]*"\s*\/>/,
            `<meta name="description" content="${desc}" />`,
          )
          .replace(
            /<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/,
            `<meta property="og:title" content="${title}" />`,
          )
          .replace(
            /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/,
            `<meta property="og:description" content="${desc}" />`,
          )
          .replace(
            /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/,
            `<meta name="twitter:title" content="${title}" />`,
          )
          .replace(
            /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/>/,
            `<meta name="twitter:description" content="${desc}" />`,
          )

        const routeDir = path.join(resolvedOutDir, route.path)
        fs.mkdirSync(routeDir, { recursive: true })
        fs.writeFileSync(path.join(routeDir, 'index.html'), html)
      }

      const notFoundHtml = template.replace(
        /<title>[\s\S]*?<\/title>/,
        '<title>Page not found — Keel</title>',
      )
      fs.writeFileSync(path.join(resolvedOutDir, '404.html'), notFoundHtml)
    },
  }
}

export default defineConfig(({ mode }) => {
  const base = process.env.VITE_BASE ?? (mode === 'production' ? '/rusted-orca/' : '/')

  return {
    base,
    plugins: [react(), tailwindcss(), ghPagesRoutesPlugin()],
    build: {
      target: 'es2020',
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return
            if (/[\\/](lucide-react)[\\/]/.test(id)) return 'icons'
            if (/[\\/](motion|framer-motion|motion-dom|motion-utils|@animate-ui|react|react-dom|react-router|scheduler)[\\/]/.test(id)) {
              return 'framework'
            }
          },
        },
      },
    },
  }
})
