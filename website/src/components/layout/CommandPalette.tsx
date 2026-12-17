import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import {
  scale as motionScale,
  transition as motionTransition,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import {
  ArrowDownToLine,
  ArrowUpRight,
  Boxes,
  Check,
  Copy,
  FileCode2,
  Gauge,
  Home,
  LayoutPanelLeft,
  Search,
  SquareTerminal,
} from 'lucide-react'
import { BENCHMARK_NUMBERS } from '../../data/benchmarks'
import { REPO_URL, UPSTREAM_ORCA_URL } from '../../data/site'
import { useScrollLock } from '../../hooks/useScrollLock'
import { cn } from '../../lib/utils'

type Action = {
  id: string
  label: string
  hint: string
  group: 'Pages' | 'Actions'
  icon: typeof Home
  run: () => void
}

const INSTALL_CMD = 'pnpm --dir ui install && cargo tauri dev'

/**
 * Keyboard-triggered Command Palette adhering strictly to Animate UI's palette recipe:
 * scale.menu (0.9) on transition.menu (220ms soft), zero list item stagger.
 */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const menuTransition = useTempoTransition(motionTransition.menu)
  useScrollLock(open)

  const actions = useMemo<Action[]>(() => {
    const go = (to: string) => {
      onOpenChange(false)
      navigate(to, { viewTransition: true })
    }

    const copyInstall = async () => {
      try {
        await navigator.clipboard.writeText(INSTALL_CMD)
      } catch {
        /* ignore clipboard restrictions */
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    }

    return [
      { id: 'home', label: 'Overview', hint: '/', group: 'Pages', icon: Home, run: () => go('/') },
      {
        id: 'workbench',
        label: 'Workbench',
        hint: '/workbench: split panes, shortcuts, git review',
        group: 'Pages',
        icon: LayoutPanelLeft,
        run: () => go('/workbench'),
      },
      {
        id: 'benchmarks',
        label: 'Benchmarks',
        hint: `/benchmarks: ${BENCHMARK_NUMBERS.echoP50Ms.toFixed(2)} ms echo · ${BENCHMARK_NUMBERS.engineIdleMib} MiB idle RSS`,
        group: 'Pages',
        icon: Gauge,
        run: () => go('/benchmarks'),
      },
      {
        id: 'architecture',
        label: 'Architecture',
        hint: '/architecture: Rust crates, IPC, security',
        group: 'Pages',
        icon: Boxes,
        run: () => go('/architecture'),
      },
      {
        id: 'download',
        label: 'Download',
        hint: '/download: Windows installer and source builds',
        group: 'Pages',
        icon: ArrowDownToLine,
        run: () => go('/download'),
      },
      {
        id: 'cli',
        label: 'CLI & Quickstart',
        hint: '/cli: keel commands & source build',
        group: 'Pages',
        icon: SquareTerminal,
        run: () => go('/cli'),
      },
      {
        id: 'docs',
        label: 'Docs, Config & Roadmap',
        hint: '/docs: config.toml, Phase 2, FAQ',
        group: 'Pages',
        icon: FileCode2,
        run: () => go('/docs'),
      },
      {
        id: 'copy-install',
        label: copied ? 'Copied source launch command' : 'Copy source launch command',
        hint: INSTALL_CMD,
        group: 'Actions',
        icon: copied ? Check : Copy,
        run: () => void copyInstall(),
      },
      {
        id: 'repo',
        label: 'Keel repository on GitHub',
        hint: 'github.com/shubhamrawat-gh/rusted-orca',
        group: 'Actions',
        icon: ArrowUpRight,
        run: () => {
          onOpenChange(false)
          window.open(REPO_URL, '_blank', 'noopener')
        },
      },
      {
        id: 'upstream',
        label: 'Upstream Orca (MIT)',
        hint: 'github.com/stablyai/orca',
        group: 'Actions',
        icon: ArrowUpRight,
        run: () => {
          onOpenChange(false)
          window.open(UPSTREAM_ORCA_URL, '_blank', 'noopener')
        },
      },
    ]
  }, [copied, navigate, onOpenChange])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return actions
    const score = (action: Action) => {
      const lbl = action.label.toLowerCase()
      if (lbl.startsWith(q)) return 0
      if (action.id.toLowerCase().startsWith(q)) return 1
      if (lbl.includes(q)) return 2
      return 3
    }
    return actions
      .filter(
        (action) =>
          action.label.toLowerCase().includes(q) ||
          action.hint.toLowerCase().includes(q) ||
          action.group.toLowerCase().includes(q),
      )
      .sort((a, b) => score(a) - score(b))
  }, [actions, query])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onOpenChange(!open)
      }
      if (event.key === 'Escape' && open) {
        event.preventDefault()
        onOpenChange(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(0)
      return
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(id)
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (filtered.length ? (index + 1) % filtered.length : 0))
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (filtered.length ? (index - 1 + filtered.length) % filtered.length : 0))
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const selected = filtered[activeIndex]
      if (selected) selected.run()
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="keel-palette"
          className="fixed inset-0 z-[100] flex items-start justify-center bg-black/65 px-4 pt-[12vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: menuTransition }}
          exit={{ opacity: 0, transition: menuTransition }}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onOpenChange(false)
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            className="w-full max-w-xl overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_24px_64px_-24px_rgba(0,0,0,0.85)]"
            initial={{ opacity: 0, scale: motionScale.menu }}
            animate={{ opacity: 1, scale: 1, transition: menuTransition }}
            exit={{ opacity: 0, scale: motionScale.menu, transition: menuTransition }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="size-4 shrink-0 text-slate" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Navigate pages or run a command..."
                className="h-13 w-full bg-transparent font-mono text-[13px] text-bone outline-none placeholder:text-slate"
                aria-label="Search pages and commands"
                autoComplete="off"
                spellCheck={false}
              />
              <kbd className="keycap shrink-0">esc</kbd>
            </div>

            <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <p className="px-3 py-8 text-center font-mono text-[12px] text-slate">
                  No matching pages or commands.
                </p>
              ) : (
                filtered.map((action, index) => {
                  const Icon = action.icon
                  const showGroup = index === 0 || filtered[index - 1]?.group !== action.group
                  const selected = index === activeIndex
                  return (
                    <div key={action.id}>
                      {showGroup ? (
                        <div className="px-3 pb-1 pt-2.5 font-mono text-[10px] tracking-wide text-slate">
                          {action.group}
                        </div>
                      ) : null}
                      <button
                        type="button"
                        data-index={index}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => action.run()}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors duration-100 cursor-pointer',
                          selected ? 'bg-surface-2 text-bone' : 'text-bone-dim hover:bg-surface-2/60',
                        )}
                      >
                        <span
                          className={cn(
                            'flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-recessed',
                            selected ? 'text-rust-ink border-rust-border/60' : 'text-ash',
                          )}
                        >
                          <Icon className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{action.label}</span>
                          <span className="block truncate font-mono text-[11px] text-slate">
                            {action.hint}
                          </span>
                        </span>
                        {selected ? <kbd className="keycap shrink-0">Enter</kbd> : null}
                      </button>
                    </div>
                  )
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line bg-recessed px-4 py-2 font-mono text-[11px] text-slate">
              <span className="flex items-center gap-1.5">
                <kbd className="keycap">↑</kbd>
                <kbd className="keycap">↓</kbd>
                <span>navigate</span>
              </span>
              <span>keel command palette</span>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
