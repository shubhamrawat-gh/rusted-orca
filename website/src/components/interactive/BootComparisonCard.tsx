import { motion } from 'motion/react'
import { spring, useTempoTransition } from '@animate-ui/react/utils/motion'
import { BENCHMARK_NUMBERS } from '../../data/benchmarks'
import { cn } from '../../lib/utils'

const BOOT_ROWS = [
  {
    name: 'Keel (Rust + Tauri)',
    sub: 'Native Rust binary & OS WebView',
    label: `${BENCHMARK_NUMBERS.coldBootMs} ms`,
    pct: (BENCHMARK_NUMBERS.coldBootMs / BENCHMARK_NUMBERS.orcaBootMs) * 100,
    ratio: 'measured',
    highlight: true,
  },
  {
    name: 'Orca (Electron / Chromium)',
    sub: 'Upstream Electron workspace shell',
    label: `> ${BENCHMARK_NUMBERS.orcaBootMs.toLocaleString('en-US')} ms (6+ s)`,
    pct: 100,
    ratio: 'estimated',
    highlight: false,
  },
] as const

export function BootComparisonCard({ className }: { className?: string }) {
  const barTransition = useTempoTransition(spring.progress)

  return (
    <div
      className={cn(
        'mt-10 grid overflow-hidden rounded-[20px] border border-line-strong bg-surface min-[1000px]:grid-cols-[minmax(290px,0.85fr)_minmax(0,1.35fr)]',
        className,
      )}
    >
      <div className="flex flex-col justify-between p-5 sm:p-7">
        <div>
          <span className="text-[13px] font-medium text-ash">Cold boot time</span>
          <div className="mt-3 flex flex-wrap items-baseline gap-2.5">
            <span className="text-[40px] font-normal leading-none tracking-[-0.03em] text-bone tabular-nums sm:text-[44px]">
              &lt; 80 ms
            </span>
            <span className="text-[14px] text-rust-ink">vs. &gt; 6 s Orca</span>
          </div>
          <p className="mt-3 text-[13.5px] leading-relaxed text-ash">
            Keel launches natively under 80 ms instead of waiting over 6 seconds for Electron and
            Chromium processes to start.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-4 text-[12.5px] text-slate tabular-nums">
          <span>
            Keel <span className="font-medium text-rust-ink">&lt; 80 ms</span>
          </span>
          <span>
            Orca <span className="font-medium text-bone-dim">&gt; 6,000 ms</span>
          </span>
        </div>
      </div>

      <div className="flex flex-col justify-center border-t border-line bg-recessed p-5 sm:p-7 min-[1000px]:border-l min-[1000px]:border-t-0">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h3 className="text-base font-medium tracking-tight text-bone sm:text-lg">
              Cold boot speed: Keel vs. Orca
            </h3>
            <p className="mt-0.5 text-[12.5px] text-slate">
              Launch to interactive window (lower is faster)
            </p>
          </div>
          <span className="whitespace-nowrap text-[12px] text-rust-ink">&gt; 75x faster</span>
        </div>

        <ul className="mt-6 grid gap-4" aria-label="Cold boot time comparison">
          {BOOT_ROWS.map((row) => (
            <li
              key={row.name}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(160px,1.05fr)_minmax(40px,1fr)_148px_88px]"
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

              <div
                aria-hidden="true"
                className="hidden h-2.5 overflow-hidden rounded-sm bg-void sm:block"
              >
                <motion.div
                  initial={{ width: row.highlight ? '1.8%' : '0%' }}
                  whileInView={{ width: `${row.pct}%` }}
                  viewport={{ once: true, amount: 0.4 }}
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
                {row.label}
              </span>

              <span className="hidden text-right font-mono text-xs tabular-nums text-slate sm:block">
                {row.ratio}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
