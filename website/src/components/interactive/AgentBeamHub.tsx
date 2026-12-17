import { useEffect, useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { cn } from '../../lib/utils'
import { AGENT_BRANDS, AgentLogo, type AgentLogoId } from '../ui/AgentLogos'

const HUB_AGENTS = AGENT_BRANDS.filter((b) => b.category === 'agent').slice(0, 9)

export function AgentBeamHub({
  activeAgent,
  onSelectAgent,
}: {
  activeAgent?: AgentLogoId
  onSelectAgent?: (agent: AgentLogoId) => void
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [autoIdx, setAutoIdx] = useState<number>(0)
  const reduce = useShouldReduceMotion()

  useEffect(() => {
    if (!activeAgent) return
    const idx = HUB_AGENTS.findIndex((a) => a.id === activeAgent)
    if (idx !== -1) setAutoIdx(idx)
  }, [activeAgent])

  useEffect(() => {
    if (reduce || hoveredIdx !== null) return
    const id = window.setInterval(() => {
      setAutoIdx((prev) => (prev + 1) % HUB_AGENTS.length)
    }, 2600)
    return () => window.clearInterval(id)
  }, [reduce, hoveredIdx])

  const currentIdx = hoveredIdx ?? autoIdx

  return (
    <div className="mx-auto mt-7 max-w-[820px] select-none">
      {/* Row of 9 official rounded-square agent tiles */}
      <div
        className="mx-auto grid grid-cols-5 justify-items-center gap-2 sm:grid-cols-9 sm:gap-0"
        role="group"
        aria-label="Supported CLI coding agents"
      >
        {HUB_AGENTS.map((brand, idx) => {
          const isActive = idx === currentIdx
          return (
            <Button
              key={brand.id}
              type="button"
              hoverScale={1}
              tapScale={1}
              onPointerEnter={() => setHoveredIdx(idx)}
              onPointerLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              onClick={() => {
                setAutoIdx(idx)
                onSelectAgent?.(brand.id)
              }}
              aria-label={brand.label}
              aria-pressed={isActive}
              title={brand.label}
              className={cn(
                'relative flex size-12 items-center justify-center rounded-[14px] border transition-colors duration-200 sm:size-[54px] cursor-pointer',
                isActive
                  ? 'border-rust bg-surface-2'
                  : 'border-line-strong bg-surface hover:border-bone-dim/30',
              )}
            >
              <AgentLogo
                kind={brand.id}
                size={22}
                surface="tile"
                className="size-8 rounded-[9px] border-0"
              />
            </Button>
          )
        })}
      </div>

      {/* Continuous low-overhead CSS stroke-dashoffset flow converging into workbench */}
      <div className="relative hidden sm:block">
        <svg
          viewBox="0 0 900 72"
          className="block h-[72px] w-full overflow-visible"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {HUB_AGENTS.map((brand, idx) => {
            const x = (idx + 0.5) * 100
            const d = `M ${x} 0 C ${x} 40, 450 36, 450 72`
            const isActive = idx === currentIdx
            return (
              <g key={brand.id}>
                <path
                  d={d}
                  fill="none"
                  stroke={isActive ? 'rgb(226 91 51 / 0.42)' : 'rgb(243 239 231 / 0.11)'}
                  strokeWidth={isActive ? '1.5' : '1.15'}
                  className="transition-colors duration-300"
                />
                {!reduce ? (
                  <path
                    d={d}
                    pathLength={100}
                    fill="none"
                    stroke={isActive ? '#f58d6b' : 'rgb(226 91 51 / 0.36)'}
                    strokeWidth={isActive ? '1.85' : '1.25'}
                    strokeLinecap="round"
                    strokeDasharray="22 78"
                    className="animate-keel-wire transition-colors duration-300"
                    style={{ animationDelay: `${(idx * -0.31).toFixed(2)}s` }}
                  />
                ) : null}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
