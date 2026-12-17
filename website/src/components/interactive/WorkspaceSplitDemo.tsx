import { useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import { scale as motionScale, spring, useTempoTransition } from '@animate-ui/react/utils/motion'
import { Columns2, LayoutPanelLeft, Maximize2 } from 'lucide-react'
import { cn } from '../../lib/utils'
import { AgentLogo, type AgentLogoId } from '../ui/AgentLogos'

type LayoutMode = 'single' | 'split-h' | 'grid-3'

const PANE_DEMO: { agent: AgentLogoId; label: string; cmd: string; cwd: string }[] = [
  {
    agent: 'rust',
    label: 'pwsh',
    cmd: 'cargo test --workspace',
    cwd: 'C:\\Repos\\keel',
  },
  {
    agent: 'claude',
    label: 'claude',
    cmd: 'claude "refactor split tree"',
    cwd: 'C:\\Repos\\keel\\.worktrees\\ui-parity',
  },
  {
    agent: 'codex',
    label: 'codex',
    cmd: 'keel status',
    cwd: 'C:\\Repos\\keel',
  },
]

export function WorkspaceSplitDemo() {
  const [layout, setLayout] = useState<LayoutMode>('grid-3')
  const [showSidebar, setShowSidebar] = useState(true)
  const [showGit, setShowGit] = useState(true)
  const [focusedPane, setFocusedPane] = useState(1)
  const selectionSpring = useTempoTransition(spring.selection)

  const paneCount = layout === 'single' ? 1 : layout === 'split-h' ? 2 : 3

  return (
    <div className="overflow-hidden rounded-[16px] border border-line-strong bg-recessed">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
        <Highlight
          controlledItems
          mode="children"
          value={layout}
          transition={selectionSpring}
          className="inset-0 rounded-lg border border-rust-border/75 bg-surface-2 shadow-sm"
        >
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-void p-1">
            {(
              [
                { id: 'single', label: '1 pane (zoom)', icon: Maximize2 },
                { id: 'split-h', label: '2-way split', icon: Columns2 },
                { id: 'grid-3', label: '3-way split', icon: LayoutPanelLeft },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon
              const active = layout === mode.id
              return (
                <HighlightItem key={mode.id} value={mode.id}>
                  <Button
                    type="button"
                    hoverScale={1}
                    tapScale={motionScale.press}
                    onClick={() => {
                      setLayout(mode.id)
                      setFocusedPane(1)
                    }}
                    aria-pressed={active}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[11px] transition-colors duration-150 cursor-pointer',
                      active ? 'text-bone' : 'text-ash hover:text-bone-dim',
                    )}
                  >
                    <Icon className="size-3" />
                    {mode.label}
                  </Button>
                </HighlightItem>
              )
            })}
          </div>
        </Highlight>

        <div className="flex items-center gap-2 font-mono text-[11px]">
          <Button
            type="button"
            hoverScale={1}
            tapScale={motionScale.press}
            onClick={() => setShowSidebar((v) => !v)}
            aria-pressed={showSidebar}
            className={cn(
              'rounded-lg border px-2.5 py-1.5 transition-[border-color,background-color,color] duration-150 cursor-pointer',
              showSidebar
                ? 'border-line-strong bg-surface-2 text-bone shadow-sm'
                : 'border-line bg-void text-slate hover:text-bone-dim',
            )}
          >
            Mod+B sidebar
          </Button>
          <Button
            type="button"
            hoverScale={1}
            tapScale={motionScale.press}
            onClick={() => setShowGit((v) => !v)}
            aria-pressed={showGit}
            className={cn(
              'rounded-lg border px-2.5 py-1.5 transition-[border-color,background-color,color] duration-150 cursor-pointer',
              showGit
                ? 'border-line-strong bg-surface-2 text-bone shadow-sm'
                : 'border-line bg-void text-slate hover:text-bone-dim',
            )}
          >
            Mod+L git
          </Button>
        </div>
      </div>

      {/* Interactive split layout canvas */}
      <div className="grid min-h-[290px] grid-cols-1 md:grid-cols-[auto_1fr_auto]">
        {showSidebar ? (
          <div className="w-full border-b border-line bg-void p-3 font-mono text-[11px] md:w-44 md:border-b-0 md:border-r">
            <div className="text-[10px] text-slate">Worktrees</div>
            <ul className="mt-2 space-y-1">
              <li className="rounded bg-surface-2 px-2 py-1 text-bone">main</li>
              <li className="rounded px-2 py-1 text-ash">feat/ui-parity</li>
              <li className="rounded px-2 py-1 text-ash">fix/pty-latency</li>
            </ul>
          </div>
        ) : null}

        <div
          className={cn(
            'grid gap-px bg-line p-px',
            layout === 'single' && 'grid-cols-1',
            layout === 'split-h' && 'grid-cols-1 sm:grid-cols-2',
            layout === 'grid-3' && 'grid-cols-1 sm:grid-cols-2',
          )}
        >
          {Array.from({ length: paneCount }).map((_, idx) => {
            const id = idx + 1
            const active = focusedPane === id
            const spanTwoRows = layout === 'grid-3' && id === 1
            const demo = PANE_DEMO[idx]
            return (
              <button
                key={id}
                type="button"
                onClick={() => setFocusedPane(id)}
                className={cn(
                  'flex flex-col justify-between bg-recessed p-3.5 text-left transition-colors duration-150 cursor-pointer',
                  spanTwoRows && 'sm:row-span-2',
                  active ? 'ring-1 ring-inset ring-rust-border bg-surface/60' : 'hover:bg-surface',
                )}
              >
                <div className="flex w-full items-center justify-between font-mono text-[11px]">
                  <span className="flex items-center gap-1.5 text-bone-dim">
                    <AgentLogo kind={demo.agent} size={13} active={active} />
                    {demo.label}
                  </span>
                  <span className={cn(active ? 'text-rust-ink' : 'text-slate')}>
                    {active ? 'focused' : 'pane ' + id}
                  </span>
                </div>
                <div className="my-4 font-mono text-[11.5px] text-bone-dim">
                  $ {demo.cmd}
                </div>
                <div className="truncate font-mono text-[10px] text-slate">
                  {demo.cwd}
                </div>
              </button>
            )
          })}
        </div>

        {showGit ? (
          <div className="w-full border-t border-line bg-void p-3 font-mono text-[11px] md:w-48 md:border-t-0 md:border-l">
            <div className="text-[10px] text-slate">Changes</div>
            <ul className="mt-2 space-y-1.5">
              <li className="flex justify-between text-bone-dim">
                <span>quick_open.rs</span>
                <span className="text-jade">A</span>
              </li>
              <li className="flex justify-between text-bone-dim">
                <span>App.tsx</span>
                <span className="text-amber">M</span>
              </li>
              <li className="flex justify-between text-bone-dim">
                <span>lib.rs</span>
                <span className="text-amber">M</span>
              </li>
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  )
}
