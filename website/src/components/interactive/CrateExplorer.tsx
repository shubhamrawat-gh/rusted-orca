import { useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import { scale as motionScale, spring, useTempoTransition } from '@animate-ui/react/utils/motion'
import { Boxes, Check, Layers, Shield } from 'lucide-react'
import { CRATES, type CrateSpec } from '../../data/site'
import { cn } from '../../lib/utils'

const LAYERS: { id: CrateSpec['layer']; label: string }[] = [
  { id: 'host', label: 'Desktop & CLI hosts' },
  { id: 'engine', label: 'Rust engine crates' },
  { id: 'stage3', label: 'Stage 3 provider & chat crates' },
  { id: 'ui', label: 'Frontend view layer' },
]

export function CrateExplorer() {
  const [selectedName, setSelectedName] = useState(CRATES[0].name)
  const selected = CRATES.find((c) => c.name === selectedName) ?? CRATES[0]
  const highlightSpring = useTempoTransition(spring.highlight)

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-[16px] border border-line-strong bg-surface lg:grid-cols-12">
      {/* Left crate selector */}
      <div className="divide-y divide-line border-b border-line bg-recessed lg:col-span-5 lg:border-b-0 lg:border-r">
        <Highlight
          controlledItems
          mode="children"
          value={selectedName}
          transition={highlightSpring}
          className="inset-0 rounded-lg border border-rust-border bg-surface-2 shadow-sm"
        >
          <div>
            {LAYERS.map((layer) => {
              const items = CRATES.filter((c) => c.layer === layer.id)
              return (
                <div key={layer.id} className="border-t border-line p-4 first:border-t-0">
                  <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] text-slate">
                    <Layers className="size-3.5 text-rust-ink" />
                    {layer.label}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {items.map((crate) => {
                      const active = crate.name === selectedName
                      return (
                        <HighlightItem key={crate.name} value={crate.name}>
                          <Button
                            type="button"
                            hoverScale={1}
                            tapScale={motionScale.press}
                            onClick={() => setSelectedName(crate.name)}
                            aria-pressed={active}
                            className={cn(
                              'rounded-lg border px-2.5 py-1.5 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                              active
                                ? 'border-transparent text-bone'
                                : 'border-line bg-void text-ash hover:border-line-strong hover:text-bone-dim',
                            )}
                          >
                            {crate.name}
                          </Button>
                        </HighlightItem>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </Highlight>
      </div>

      {/* Right crate detail inspector */}
      <div className="flex flex-col justify-between p-6 lg:col-span-7 sm:p-8">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-md border border-line-strong bg-recessed text-rust-ink">
                <Boxes className="size-4" />
              </span>
              <div>
                <h3 className="font-mono text-[16px] font-medium text-bone">{selected.name}</h3>
                <p className="font-mono text-[11px] text-slate">{selected.path}</p>
              </div>
            </div>
            <span className="font-mono text-[11.5px] uppercase tracking-wider text-slate">
              {selected.layer}
            </span>
          </div>

          <p className="mt-5 text-[15px] font-medium leading-snug text-bone-dim">{selected.role}</p>
          <p className="mt-3 text-[14px] leading-relaxed text-ash">{selected.details}</p>

          <div className="mt-6 grid grid-cols-1 gap-6 border-t border-line pt-6 sm:grid-cols-2">
            <div>
              <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate">
                <Shield className="size-3.5 text-jade" />
                Enforced invariants
              </div>
              <ul className="mt-3 space-y-2">
                {selected.invariants.map((inv) => (
                  <li key={inv} className="flex items-start gap-2 font-mono text-[11.5px] text-bone-dim">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-jade" />
                    <span>{inv}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="font-mono text-[11px] text-slate">Direct links / dependencies</div>
              {selected.deps.length === 0 ? (
                <p className="mt-3 font-mono text-[11.5px] text-ash">
                  Leaf contract crate with zero internal workspace dependencies.
                </p>
              ) : (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {selected.deps.map((dep) => (
                    <span
                      key={dep}
                      className="rounded-md border border-line bg-recessed px-2 py-1 font-mono text-[11px] text-ash"
                    >
                      {dep}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 font-mono text-[11px] text-slate">
          <span>workspace.lints.rust: unsafe_code = &quot;deny&quot;</span>
          <span>global allocator: mimalloc</span>
        </div>
      </div>
    </div>
  )
}
