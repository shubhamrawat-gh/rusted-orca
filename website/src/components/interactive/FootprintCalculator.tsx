import { useMemo, useState } from 'react'
import { motion } from 'motion/react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number'
import {
  scale as motionScale,
  spring,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import { BENCHMARK_NUMBERS } from '../../data/benchmarks'
import { cn } from '../../lib/utils'

type ProfileId = 'idle' | 'active-4' | 'active-8'

const PROFILES: Record<
  ProfileId,
  { label: string; liveTerms: number; baseEngineMib: number; hostMib: number; note: string }
> = {
  idle: {
    label: 'Idle engine',
    liveTerms: 0,
    baseEngineMib: BENCHMARK_NUMBERS.engineIdleMib,
    hostMib: BENCHMARK_NUMBERS.hostIdleMib,
    note: `Idle Rust engine · ${BENCHMARK_NUMBERS.engineIdleMib} MiB RSS with no open panes`,
  },
  'active-4': {
    label: '4 terminals',
    liveTerms: 4,
    baseEngineMib: BENCHMARK_NUMBERS.engine4TermsMib,
    hostMib: BENCHMARK_NUMBERS.host4TermsMib,
    note: '4 active PTYs with 4 MiB output rings each',
  },
  'active-8': {
    label: '8 terminals',
    liveTerms: 8,
    baseEngineMib: BENCHMARK_NUMBERS.engine8TermsMib,
    hostMib: BENCHMARK_NUMBERS.host8TermsMib,
    note: '8 active PTYs · +56 KiB drift over 10 s load soak',
  },
}

export function FootprintCalculator({ className }: { className?: string }) {
  const [profile, setProfile] = useState<ProfileId>('active-4')
  const [hiddenTerms, setHiddenTerms] = useState(8)
  const barTransition = useTempoTransition(spring.progress)
  const highlightSpring = useTempoTransition(spring.selection)

  const current = PROFILES[profile]

  const stats = useMemo(() => {
    const hiddenEngineMib = (hiddenTerms * 60) / 1024
    const hiddenHostMib = (hiddenTerms * 192) / 1024
    const keelEngineMib = Number((current.baseEngineMib + hiddenEngineMib).toFixed(2))
    const keelHostMib = Number((current.hostMib + hiddenHostMib).toFixed(2))
    const electronLow = 180 + (current.liveTerms + hiddenTerms) * 15
    const electronMid = 230 + (current.liveTerms + hiddenTerms) * 25
    const electronHigh = 280 + (current.liveTerms + hiddenTerms) * 40
    const maxVal = electronHigh

    return {
      keelEngineMib,
      keelHostMib,
      hiddenEngineMib: Number(hiddenEngineMib.toFixed(2)),
      rows: [
        {
          name: 'Keel Rust engine',
          sub: 'Measured LTO + mimalloc',
          value: keelEngineMib,
          highlight: true,
        },
        {
          name: 'Keel desktop host',
          sub: 'Tauri + system WebView',
          value: keelHostMib,
          highlight: false,
        },
        {
          name: 'Electron (light)',
          sub: '~180 MB + 15 MB/term',
          value: electronLow,
          highlight: false,
        },
        {
          name: 'Electron (typical)',
          sub: '~230 MB + 25 MB/term',
          value: electronMid,
          highlight: false,
        },
        {
          name: 'Electron (heavy)',
          sub: '~280 MB + 40 MB/term',
          value: electronHigh,
          highlight: false,
        },
      ],
      maxVal,
    }
  }, [current, hiddenTerms])

  return (
    <div
      className={cn(
        'mt-10 grid overflow-hidden rounded-[20px] border border-line-strong bg-surface min-[1000px]:grid-cols-[minmax(290px,0.85fr)_minmax(0,1.35fr)]',
        className,
      )}
    >
      {/* Left interactive configurator */}
      <div className="min-w-0 p-5 sm:p-7">
        <div role="group" aria-label="Engine workload preset">
          <Highlight
            controlledItems
            mode="children"
            value={profile}
            transition={highlightSpring}
            className="inset-0 rounded-lg border border-line-strong bg-surface-2 shadow-sm"
          >
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-recessed p-1">
              {(Object.keys(PROFILES) as ProfileId[]).map((id) => {
                const pressed = profile === id
                return (
                  <HighlightItem key={id} value={id}>
                    <Button
                      type="button"
                      hoverScale={1}
                      tapScale={motionScale.press}
                      aria-pressed={pressed}
                      onClick={() => setProfile(id)}
                      className={cn(
                        'min-h-10 w-full rounded-lg px-2 py-2 text-center text-[12.5px] font-medium leading-tight transition-colors duration-150 cursor-pointer',
                        pressed ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      {PROFILES[id].label}
                    </Button>
                  </HighlightItem>
                )
              })}
            </div>
          </Highlight>
        </div>

        <p className="mt-2.5 text-[12.5px] text-slate">{current.note}</p>

        <div className="mb-2 mt-6 flex flex-wrap items-baseline justify-between gap-2">
          <label htmlFor="hidden-terms-slider" className="text-sm font-medium text-bone">
            Hidden background terminals
          </label>
          <output
            htmlFor="hidden-terms-slider"
            className="text-xs font-medium text-rust-ink tabular-nums"
          >
            {hiddenTerms} hidden · 60 KiB each
          </output>
        </div>

        <input
          id="hidden-terms-slider"
          type="range"
          min={0}
          max={24}
          value={hiddenTerms}
          onChange={(e) => setHiddenTerms(Number(e.target.value))}
          aria-valuetext={`${hiddenTerms} hidden background terminals`}
          className="range-rust block h-7 w-full cursor-pointer"
        />

        <div className="mt-1 flex justify-between text-[11.5px] text-slate">
          <span>0 hidden</span>
          <span>24 hidden</span>
        </div>

        <div className="mt-6 flex items-baseline justify-between gap-4 border-t border-line pt-5">
          <span className="text-[13px] font-medium text-ash">
            Rust engine RSS
          </span>
          <output
            aria-label="Estimated Rust engine RSS"
            className="flex items-baseline gap-1.5 text-[42px] font-normal leading-none tracking-[-0.03em] text-bone tabular-nums"
          >
            <SlidingNumber number={stats.keelEngineMib} decimalPlaces={2} />
            <span className="text-[14px] text-ash">MiB</span>
          </output>
        </div>

        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-slate tabular-nums">
          <span>
            Engine <span className="font-medium text-bone-dim">{current.baseEngineMib.toFixed(2)} MiB</span>
          </span>
          <span>
            Hidden buffers{' '}
            <span className="font-medium text-jade">+{stats.hiddenEngineMib.toFixed(2)} MiB</span>
          </span>
        </p>
      </div>

      {/* Right comparison bars */}
      <div className="min-w-0 border-t border-line bg-recessed p-5 sm:p-7 min-[1000px]:border-l min-[1000px]:border-t-0">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h3 className="text-base font-medium tracking-tight text-bone sm:text-lg">
              Memory at {current.liveTerms + hiddenTerms} terminals
            </h3>
            <p className="mt-0.5 text-[12.5px] text-slate">
              Measured Rust core vs. Electron workspace shells
            </p>
          </div>
          <span className="whitespace-nowrap text-[12px] text-slate">vs Keel</span>
        </div>

        <ul className="mt-6 grid gap-3" aria-label="Memory footprint comparison">
          {stats.rows.map((row) => {
            const pct = Math.max(1.8, (row.value / stats.maxVal) * 100)
            const ratio = row.value / stats.keelEngineMib
            return (
              <li
                key={row.name}
                className="grid min-h-8 grid-cols-[minmax(0,1fr)_74px_48px] items-center gap-x-2.5 sm:grid-cols-[minmax(150px,1.25fr)_minmax(24px,1fr)_78px_52px] sm:gap-x-3"
              >
                <div className="min-w-0">
                  <div
                    className={cn(
                      'truncate text-xs leading-snug',
                      row.highlight ? 'font-semibold text-bone' : 'text-bone-dim',
                    )}
                  >
                    {row.name}
                  </div>
                  <div className="truncate font-mono text-[10px] text-slate">{row.sub}</div>
                </div>

                <div aria-hidden="true" className="hidden h-2 overflow-hidden rounded-sm bg-void sm:block">
                  <motion.div
                    initial={false}
                    animate={{ width: `${pct}%` }}
                    transition={barTransition}
                    className={cn(
                      'h-full rounded-sm',
                      row.highlight ? 'bg-rust' : 'bg-ash/35',
                    )}
                  />
                </div>

                <span
                  className={cn(
                    'text-right font-mono text-xs tabular-nums sm:text-[13px]',
                    row.highlight ? 'font-semibold text-rust-ink' : 'text-bone-dim',
                  )}
                >
                  {row.value.toFixed(row.value < 100 ? 2 : 0)} MiB
                </span>

                <span className="text-right font-mono text-xs tabular-nums text-slate">
                  {ratio < 1.05 ? '1x' : `${ratio.toFixed(1)}x`}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
