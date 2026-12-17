import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import {
  scale as motionScale,
  spring,
  transition as motionTransition,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import {
  Activity,
  FileDiff,
  FolderGit2,
  GitBranch,
  Terminal,
} from 'lucide-react'
import { BENCHMARK_NUMBERS } from '../../data/benchmarks'
import { useTypewriter } from '../../hooks/useTypewriter'
import { cn } from '../../lib/utils'
import { AgentLogo } from '../ui/AgentLogos'

type WorktreeId = 'main' | 'ui-parity' | 'pty-latency' | 'runtime-bench'

type WorktreeSession = {
  id: WorktreeId
  name: string
  branch: string
  status: 'idle' | 'working' | 'needs-input' | 'done'
  statusLabel: string
  diffSummary: string
  agent: string
  command: string
  lines: { tone: 'bone' | 'ash' | 'jade' | 'rust'; text: string }[]
  files: { name: string; path: string; state: 'A' | 'M'; delta: string }[]
}

const SESSIONS: WorktreeSession[] = [
  {
    id: 'main',
    name: 'main',
    branch: 'main',
    status: 'done',
    statusLabel: 'clean',
    diffSummary: '+3 -2',
    agent: 'pwsh',
    command: 'cargo test -p engine-core',
    lines: [
      { tone: 'ash', text: '   Compiling engine-core v0.1.0 (C:\\Repos\\keel\\crates\\engine-core)' },
      { tone: 'jade', text: 'test tests::quick_open_ranks_exact_match_first ... ok' },
      { tone: 'jade', text: 'test tests::path_cannot_escape_worktree_root ... ok' },
      { tone: 'bone', text: 'test result: ok. 28 passed; 0 failed; 0 ignored' },
    ],
    files: [
      { name: 'quick_open.rs', path: 'crates/engine-core/src', state: 'A', delta: '+48' },
      { name: 'lib.rs', path: 'crates/engine-core/src', state: 'M', delta: '+14 -5' },
    ],
  },
  {
    id: 'ui-parity',
    name: 'feat/ui-parity',
    branch: 'feat/ui-parity-shell',
    status: 'needs-input',
    statusLabel: 'needs you',
    diffSummary: '+24 -4',
    agent: 'claude',
    command: 'claude "verify shortcut parity against settings"',
    lines: [
      { tone: 'ash', text: 'Read(ui/src/components/settings/SettingsView.tsx)' },
      { tone: 'bone', text: 'Checked Mod+K, Mod+P, Mod+Shift+D, Mod+Shift+Z bindings.' },
      { tone: 'rust', text: 'Allow edit to ui/src/components/SettingsModal.tsx? [y/n]' },
    ],
    files: [
      { name: 'fuzzy.ts', path: 'ui/src/lib', state: 'M', delta: '+24 -4' },
      { name: 'SettingsModal.tsx', path: 'ui/src/components', state: 'M', delta: '+62 -18' },
    ],
  },
  {
    id: 'pty-latency',
    name: 'fix/pty-latency',
    branch: 'fix/pty-latency',
    status: 'working',
    statusLabel: 'working',
    diffSummary: '+14 -21',
    agent: 'codex',
    command: 'cargo run --example perf_bench --release',
    lines: [
      { tone: 'ash', text: '{' },
      { tone: 'jade', text: '  "echo_p50_ms": 0.90,' },
      { tone: 'bone', text: '  "echo_p95_ms": 16.42,' },
      { tone: 'bone', text: '  "idle_engine_rss_bytes": 12087296,' },
      { tone: 'bone', text: '  "with_4_engine_rss_bytes": 18259968' },
      { tone: 'ash', text: '}' },
    ],
    files: [
      { name: 'session.rs', path: 'crates/engine-pty/src', state: 'M', delta: '+14 -21' },
      { name: 'perf_bench.rs', path: 'crates/engine-core/examples', state: 'M', delta: '+11 -2' },
    ],
  },
  {
    id: 'runtime-bench',
    name: 'runtime-bench',
    branch: 'main',
    status: 'idle',
    statusLabel: 'idle',
    diffSummary: '+6',
    agent: 'pwsh',
    command: 'keel status',
    lines: [
      { tone: 'jade', text: 'Keel engine online (protocol v1)' },
      { tone: 'bone', text: 'engine RSS: 17.4 MiB | app tree RSS: 184.2 MiB | CPU: 1.4%' },
      { tone: 'ash', text: 'sessions: 4 | buffers: 0.42 MiB' },
    ],
    files: [{ name: 'BENCHMARKS.md', path: 'docs', state: 'M', delta: '+6' }],
  },
]

const STATUS_DOT: Record<WorktreeSession['status'], string> = {
  done: 'bg-jade',
  'needs-input': 'bg-rust',
  working: 'bg-amber',
  idle: 'bg-slate',
}

export function HeroWorkbench() {
  const [selectedId, setSelectedId] = useState<WorktreeId>('main')
  const [inspectorTab, setInspectorTab] = useState<'git' | 'hud'>('git')
  const fadeTransition = useTempoTransition(motionTransition.fade)
  const highlightSpring = useTempoTransition(spring.highlight)
  const selectionSpring = useTempoTransition(spring.selection)

  const typed = useTypewriter(['cargo test -p engine-core'], {
    loop: false,
    startDelay: 400,
    typeSpeed: 38,
  })

  const session = SESSIONS.find((item) => item.id === selectedId) ?? SESSIONS[0]

  return (
    <div className="overflow-hidden rounded-lg border border-line-strong bg-recessed">
      {/* Titlebar */}
      <div className="flex h-9 items-center justify-between gap-3 border-b border-line bg-surface px-3.5">
        <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-ash">
          <Terminal className="size-3.5 shrink-0 text-rust-ink" />
          <span>keel</span>
          <span className="text-slate">/</span>
          <span className="truncate text-bone-dim">{session.name}</span>
        </div>
        <span className="hidden shrink-0 font-mono text-[10.5px] text-slate sm:inline">
          Rust Engine · {session.agent}
        </span>
      </div>

      <div className="grid min-h-[325px] grid-cols-1 sm:grid-cols-[180px_1fr] xl:grid-cols-[185px_1fr_205px]">
        {/* Worktree list */}
        <aside
          aria-label="Worktree selector"
          className="border-b border-line bg-void p-2.5 sm:border-b-0 sm:border-r"
        >
          <div className="flex items-center justify-between px-2 pb-2 pt-0.5 font-mono text-[10px] uppercase tracking-wider text-slate">
            <span className="flex items-center gap-1.5">
              <FolderGit2 className="size-3" />
              Branches
            </span>
            <span>4</span>
          </div>
          <Highlight
            controlledItems
            mode="children"
            value={selectedId}
            transition={highlightSpring}
            className="inset-0 rounded-md border border-rust-border/75 bg-surface-2 shadow-sm"
          >
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-1">
              {SESSIONS.map((item) => {
                const active = item.id === selectedId
                return (
                  <HighlightItem key={item.id} value={item.id}>
                    <Button
                      type="button"
                      hoverScale={1}
                      tapScale={motionScale.press}
                      onClick={() => setSelectedId(item.id)}
                      aria-pressed={active}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors duration-150 cursor-pointer',
                        active ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      <span className={cn('size-1.5 shrink-0 rounded-[2px]', STATUS_DOT[item.status])} />
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{item.name}</span>
                    </Button>
                  </HighlightItem>
                )
              })}
            </div>
          </Highlight>
        </aside>

        {/* Active terminal session */}
        <div className="flex flex-col bg-recessed">
          <div className="flex h-9 items-center justify-between border-b border-line px-3.5">
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <GitBranch className="size-3 text-rust-ink" />
              <span className="text-bone-dim">{session.branch}</span>
              <span className="inline-flex items-center gap-1.5 rounded border border-line bg-surface px-1.5 py-px text-[10px] text-bone-dim">
                {session.agent === 'claude' || session.agent === 'codex' ? (
                  <AgentLogo kind={session.agent} size={11} active />
                ) : (
                  <AgentLogo kind="rust" size={11} />
                )}
                {session.agent}
              </span>
            </div>
            <span
              className={cn(
                'font-mono text-[10.5px]',
                session.status === 'needs-input'
                  ? 'text-rust-ink'
                  : session.status === 'done'
                    ? 'text-jade'
                    : 'text-ash',
              )}
            >
              {session.statusLabel}
            </span>
          </div>

          <div className="flex-1 p-4 font-mono text-[11.5px] leading-[1.7]">
            <div className="terminal-line">
              <span className="select-none text-rust-ink">$</span>
              <span className="text-bone">
                {session.id === 'main' ? typed || session.command : session.command}
                <span className="ml-0.5 inline-block h-3.5 w-px translate-y-0.5 bg-bone-dim cursor-blink" />
              </span>
            </div>

            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={session.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: fadeTransition }}
                exit={{ opacity: 0, transition: fadeTransition }}
                className="mt-3 space-y-1"
              >
                {session.lines.map((line, idx) => (
                  <div
                    key={`${session.id}-${idx}`}
                    className={cn(
                      'break-words',
                      line.tone === 'jade' && 'text-jade',
                      line.tone === 'rust' && 'text-rust-ink',
                      line.tone === 'bone' && 'text-bone-dim',
                      line.tone === 'ash' && 'text-ash',
                    )}
                  >
                    {line.text}
                  </div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="flex items-center justify-between border-t border-line bg-surface px-3.5 py-1.5 font-mono text-[10.5px] text-slate">
            <span className="flex items-center gap-1.5">
              Rust Engine · 4 terms
            </span>
            <span>{session.diffSummary}</span>
          </div>
        </div>

        {/* Right inspector panel */}
        <aside className="hidden flex-col border-l border-line bg-void xl:flex">
          <div className="border-b border-line p-1.5">
            <Highlight
              controlledItems
              mode="children"
              value={inspectorTab}
              transition={selectionSpring}
              className="inset-0 rounded border border-line-strong bg-surface-2"
            >
              <div className="flex items-center gap-1">
                {(['git', 'hud'] as const).map((tab) => (
                  <HighlightItem key={tab} value={tab} className="flex-1">
                    <Button
                      type="button"
                      hoverScale={1}
                      tapScale={motionScale.press}
                      onClick={() => setInspectorTab(tab)}
                      className={cn(
                        'flex w-full items-center justify-center gap-1.5 rounded px-2 py-1 font-mono text-[10.5px] transition-colors duration-150 cursor-pointer',
                        inspectorTab === tab ? 'text-bone' : 'text-slate hover:text-bone-dim',
                      )}
                    >
                      {tab === 'git' ? <FileDiff className="size-3" /> : <Activity className="size-3" />}
                      {tab === 'git' ? 'Changes' : 'Memory'}
                    </Button>
                  </HighlightItem>
                ))}
              </div>
            </Highlight>
          </div>

          {inspectorTab === 'git' ? (
            <div className="flex-1 p-2.5">
              <div className="mb-2 font-mono text-[10px] text-slate">
                Changed files ({session.files.length})
              </div>
              <ul className="space-y-1.5">
                {session.files.map((file) => (
                  <li
                    key={`${session.id}-${file.name}`}
                    className="rounded-md border border-line bg-surface px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="truncate text-bone-dim">{file.name}</span>
                      <span
                        className={cn(
                          'shrink-0 text-[10px]',
                          file.state === 'A' ? 'text-jade' : 'text-amber',
                        )}
                      >
                        {file.state} {file.delta}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[9.5px] text-slate">{file.path}</div>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex-1 space-y-2 p-2.5 font-mono text-[11px]">
              <div className="rounded-md border border-line bg-surface p-2">
                <div className="text-[10px] text-slate">Engine RSS (idle)</div>
                <div className="mt-0.5 text-[14px] font-medium text-bone tabular">
                  {BENCHMARK_NUMBERS.engineIdleMib} MiB
                </div>
              </div>
              <div className="rounded-md border border-line bg-surface p-2">
                <div className="text-[10px] text-slate">Engine RSS (4 terms)</div>
                <div className="mt-0.5 text-[14px] font-medium text-bone tabular">
                  {BENCHMARK_NUMBERS.engine4TermsMib} MiB
                </div>
              </div>
              <div className="rounded-md border border-line bg-surface p-2">
                <div className="text-[10px] text-slate">Extra hidden term</div>
                <div className="mt-0.5 text-[14px] font-medium text-jade tabular">
                  {BENCHMARK_NUMBERS.hiddenEngineKib.toFixed(1)} KiB
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-line px-3 py-1.5 font-mono text-[10px] text-slate">
            <span>{session.branch}</span>
            <span>{session.files.length} files</span>
          </div>
        </aside>
      </div>
    </div>
  )
}
