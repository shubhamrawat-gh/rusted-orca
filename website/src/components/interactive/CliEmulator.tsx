import { useState } from 'react'
import {
  Tabs,
  TabsContent,
  TabsContents,
  TabsHighlight,
  TabsHighlightItem,
  TabsList,
  TabsTrigger,
} from '@animate-ui/react/primitives/tabs'
import { spring } from '@animate-ui/react/utils/motion'
import { CLI_DEMOS } from '../../data/site'
import { cn } from '../../lib/utils'
import { TerminalIcon } from '../animate-ui/icons'
import { CodeCopyButton } from '../ui/CodeCopyButton'

export function CliEmulator() {
  const [activeId, setActiveId] = useState(CLI_DEMOS[0].id)
  const current = CLI_DEMOS.find((item) => item.id === activeId) ?? CLI_DEMOS[0]

  return (
    <Tabs value={activeId} onValueChange={setActiveId}>
      <div className="overflow-hidden rounded-xl border border-line-strong bg-recessed shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
          <div className="flex items-center gap-2 font-mono text-[12px] text-bone-dim">
            <TerminalIcon size={15} animateOnHover className="text-rust-ink" />
            <span>keel cli</span>
            <span className="text-slate">·</span>
            <span className="text-[11px] text-slate">local JSON-RPC</span>
          </div>

          <TabsHighlight
            transition={spring.selection}
            className="inset-0 rounded-md border border-rust-border/75 bg-surface-2 shadow-sm"
          >
            <TabsList className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-void p-1">
              {CLI_DEMOS.map((demo) => (
                <TabsHighlightItem key={demo.id} value={demo.id}>
                  <TabsTrigger
                    value={demo.id}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                      activeId === demo.id ? 'text-bone' : 'text-ash hover:text-bone-dim',
                    )}
                  >
                    {demo.label}
                  </TabsTrigger>
                </TabsHighlightItem>
              ))}
            </TabsList>
          </TabsHighlight>
        </div>

        <TabsContents>
          {CLI_DEMOS.map((demo) => (
            <TabsContent key={demo.id} value={demo.id} className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-void px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2 font-mono text-[12px]">
                  <span className="select-none text-rust-ink">$</span>
                  <code className="truncate text-bone">{demo.cmd}</code>
                </div>
                <CodeCopyButton content={demo.cmd} label={`Copy ${demo.label} command`} />
              </div>

              <p className="mt-3 text-[13px] text-ash">{demo.summary}</p>

              <div className="mt-4 min-h-[190px] rounded-lg border border-line bg-void p-4 font-mono text-[12px] leading-[1.75]">
                {demo.lines.map((line, index) => (
                  <div
                    key={`${demo.id}-${index}`}
                    className={cn(
                      'whitespace-pre-wrap break-words',
                      line.tone === 'jade' && 'text-jade',
                      line.tone === 'rust' && 'text-rust-ink',
                      line.tone === 'bone' && 'text-bone-dim',
                      line.tone === 'muted' && 'text-ash',
                      line.tone === 'slate' && 'text-slate',
                    )}
                  >
                    {line.text}
                  </div>
                ))}
              </div>
            </TabsContent>
          ))}
        </TabsContents>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-4 py-2 font-mono text-[11px] text-slate">
          <span className="text-jade">{current.footer}</span>
          <span>endpoint: \\.\pipe\keel · $XDG_RUNTIME_DIR/keel.sock</span>
        </div>
      </div>
    </Tabs>
  )
}
