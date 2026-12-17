import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { motion, useInView } from 'motion/react'
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import { ArrowRight } from 'lucide-react'
import {
  BENCHMARK_NUMBERS,
  MEMORY_PROFILE_ORDER,
  MEMORY_PROFILES,
  type MemoryProfileId,
} from '../../data/benchmarks'
import { assetUrl } from '../../lib/assets'
import { cn } from '../../lib/utils'
import { MonochromeStackIcon } from '../ui/AgentLogos'
import { RailSection } from '../ui/RailSection'

const BOOT_TICKS = ['0', '2s', '4s', '6s'] as const

const KEEL_STACK = [
  { label: 'Rust engine', icon: 'rust' as const },
  { label: 'Tauri host', icon: 'tauri' as const },
  { label: 'OS WebView', icon: null },
] as const

const ORCA_STACK = [
  { label: 'Node', icon: null },
  { label: 'Electron', icon: 'electron' as const },
  { label: 'Chromium', icon: 'chromium' as const },
] as const

const BAR_EASE = [0.23, 1, 0.32, 1] as const

export function BenchmarksSection() {
  const [profileId, setProfileId] = useState<MemoryProfileId>('t12')
  const reduce = useShouldReduceMotion()
  const bootBarsRef = useRef<HTMLDivElement>(null)
  const memBarsRef = useRef<HTMLDivElement>(null)
  const bootInView = useInView(bootBarsRef, { once: true, amount: 0.35 })
  const memInView = useInView(memBarsRef, { once: true, amount: 0.35 })

  const activeProfile = MEMORY_PROFILES[profileId]
  const bootKeelPct = (BENCHMARK_NUMBERS.coldBootMs / BENCHMARK_NUMBERS.orcaBootMs) * 100
  const maxMemMib = activeProfile.electronMaxMib
  const enginePct = (activeProfile.engineMib / maxMemMib) * 100
  const hostPct = (activeProfile.hostMib / maxMemMib) * 100
  const electronMinPct = (activeProfile.electronMinMib / maxMemMib) * 100
  const electronTypPct = (activeProfile.electronTypicalMib / maxMemMib) * 100

  const barTransition = reduce
    ? { duration: 0 }
    : { duration: 0.25, ease: BAR_EASE }

  const showBootBars = reduce || bootInView
  const showMemBars = reduce || memInView

  return (
    <RailSection id="benchmarks-preview" surface="void" innerClassName="py-24">
      <div className="space-y-6">
        {/* Card 1: Cold boot */}
        <div className="rounded-[20px] border border-line-strong bg-surface p-8 sm:p-10">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-[0.72fr_1.28fr] md:items-start">
            <div>
              <h2 className="text-[20px] font-medium leading-[1.2] tracking-[-0.02em] text-bone sm:text-[24px]">
                Cold boot
              </h2>
              <div className="mt-4 flex items-baseline font-mono text-[64px] font-medium leading-none tracking-[-0.03em] text-bone tabular-nums sm:text-[72px] lg:text-[80px]">
                <span>{BENCHMARK_NUMBERS.coldBootMs}</span>
                <span className="ml-2 text-[22px] font-normal tracking-normal text-slate sm:text-[26px] lg:text-[28px]">
                  ms
                </span>
              </div>
              <p className="mt-4 text-[15px] leading-[1.5] text-ash sm:text-[16px]">
                <span className="font-medium text-rust-ink">
                  {BENCHMARK_NUMBERS.bootSpeedup}x faster
                </span>{' '}
                than Orca.
              </p>
            </div>

            <div ref={bootBarsRef} className="space-y-5 md:pt-1">
              {/* Row 1: Keel */}
              <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 md:grid-cols-[200px_1fr_84px]">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 md:whitespace-nowrap">
                  <img
                    src={assetUrl('keel-logo.png')}
                    alt=""
                    width={20}
                    height={20}
                    className="size-5 shrink-0 rounded-[4px] object-cover"
                  />
                  <span className="text-[14px] font-medium text-bone">Keel</span>
                  <span className="text-[12px] text-slate">measured</span>
                </div>

                <div className="col-span-2 order-3 h-2.5 w-full overflow-hidden rounded-[4px] bg-void md:col-span-1 md:order-none">
                  <motion.div
                    initial={false}
                    animate={{ width: showBootBars ? `${bootKeelPct}%` : '4px' }}
                    transition={barTransition}
                    style={{ minWidth: 4 }}
                    className="h-full rounded-[4px] bg-rust"
                  />
                </div>

                <span className="whitespace-nowrap text-right font-mono text-[14px] font-medium tabular-nums text-rust-ink">
                  {BENCHMARK_NUMBERS.coldBootMs} ms
                </span>
              </div>

              {/* Row 2: Orca */}
              <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 md:grid-cols-[200px_1fr_84px]">
                <div className="flex items-center gap-2.5 whitespace-nowrap">
                  <span className="text-[14px] font-medium tracking-[-0.01em] text-bone">Orca</span>
                  <span className="text-[12px] text-slate">estimated</span>
                </div>

                <div className="col-span-2 order-3 h-2.5 w-full overflow-hidden rounded-[4px] bg-void md:col-span-1 md:order-none">
                  <motion.div
                    initial={false}
                    animate={{ width: showBootBars ? '100%' : '0%' }}
                    transition={barTransition}
                    className="h-full rounded-[4px] bg-ash/35"
                  />
                </div>

                <span className="whitespace-nowrap text-right font-mono text-[14px] tabular-nums text-ash">
                  {BENCHMARK_NUMBERS.orcaBootMs.toLocaleString('en-US')} ms
                </span>
              </div>

              {/* Thin axis 0 / 2s / 4s / 6s */}
              <div className="md:grid md:grid-cols-[200px_1fr_84px] md:gap-x-4">
                <div className="border-t border-line pt-2 md:col-start-2">
                  <div className="flex justify-between font-mono text-[12px] tabular-nums text-slate">
                    {BOOT_TICKS.map((tick) => (
                      <span key={tick}>{tick}</span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Memory */}
        <div className="rounded-[20px] border border-line-strong bg-surface p-8 sm:p-10">
          <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <h2 className="text-[20px] font-medium leading-[1.2] tracking-[-0.02em] text-bone sm:text-[24px]">
              Memory
            </h2>

            <div
              role="group"
              aria-label="Terminal count"
              className="max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <div className="inline-flex w-max rounded-[8px] border border-line bg-recessed p-1">
                {MEMORY_PROFILE_ORDER.map((id) => {
                  const item = MEMORY_PROFILES[id]
                  const active = profileId === id
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setProfileId(id)}
                      className={cn(
                        'cursor-pointer whitespace-nowrap rounded-[6px] px-3 py-1.5 text-[14px] font-medium transition-colors',
                        active
                          ? 'bg-surface-2 text-bone'
                          : 'text-ash hover:text-bone',
                      )}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 md:grid-cols-[0.72fr_1.28fr] md:items-start">
            <div>
              <div className="flex items-baseline font-mono text-[64px] font-medium leading-none tracking-[-0.03em] text-bone tabular-nums sm:text-[72px] lg:text-[80px]">
                <span>{activeProfile.engineMib.toFixed(2)}</span>
                <span className="ml-2 text-[22px] font-normal tracking-normal text-slate sm:text-[26px] lg:text-[28px]">
                  MiB
                </span>
              </div>
              <p className="mt-4 text-[15px] leading-[1.5] text-ash sm:text-[16px]">
                {profileId === 't12' ? (
                  <>
                    Keel uses{' '}
                    <span className="font-medium text-rust-ink">
                      up to {activeProfile.maxMultiplier}x less
                    </span>{' '}
                    than Electron.
                  </>
                ) : (
                  activeProfile.note
                )}
              </p>
            </div>

            <div ref={memBarsRef} className="space-y-5 md:pt-1">
              {/* Row 1: Keel engine */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 md:grid-cols-[200px_1fr_98px_42px] md:gap-x-4">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 md:flex-nowrap md:whitespace-nowrap">
                  <MonochromeStackIcon kind="rust" size={18} className="text-bone" />
                  <span className="text-[14px] font-medium text-bone">Keel engine</span>
                  <span className="text-[12px] text-slate">measured</span>
                </div>

                <div className="col-span-2 order-3 h-2.5 w-full overflow-hidden rounded-[4px] bg-void md:col-span-1 md:order-none">
                  <motion.div
                    initial={false}
                    animate={{ width: showMemBars ? `${enginePct}%` : '4px' }}
                    transition={barTransition}
                    style={{ minWidth: 4 }}
                    className="h-full rounded-[4px] bg-rust"
                  />
                </div>

                <span className="whitespace-nowrap text-right font-mono text-[14px] font-medium tabular-nums text-rust-ink">
                  {activeProfile.engineMib.toFixed(2)} MiB
                </span>

                <span className="hidden text-right font-mono text-[14px] tabular-nums text-slate md:block" />
              </div>

              {/* Row 2: Keel desktop host */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 md:grid-cols-[200px_1fr_98px_42px] md:gap-x-4">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 md:flex-nowrap md:whitespace-nowrap">
                  <MonochromeStackIcon kind="tauri" size={18} className="text-bone" />
                  <span className="text-[14px] font-medium text-bone">Keel desktop host</span>
                  <span className="text-[12px] text-slate">measured</span>
                </div>

                <div className="col-span-2 order-3 h-2.5 w-full overflow-hidden rounded-[4px] bg-void md:col-span-1 md:order-none">
                  <motion.div
                    initial={false}
                    animate={{ width: showMemBars ? `${hostPct}%` : '4px' }}
                    transition={barTransition}
                    style={{ minWidth: 4 }}
                    className="h-full rounded-[4px] bg-ash/55"
                  />
                </div>

                <span className="whitespace-nowrap text-right font-mono text-[14px] tabular-nums text-bone">
                  {activeProfile.hostMib.toFixed(2)} MiB
                </span>

                <span className="hidden text-right font-mono text-[14px] tabular-nums text-slate md:block" />
              </div>

              {/* Row 3: Electron (collapsed range band + typical marker) */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 md:grid-cols-[200px_1fr_98px_42px] md:gap-x-4">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 md:flex-nowrap md:whitespace-nowrap">
                  <MonochromeStackIcon kind="electron" size={18} className="text-ash" />
                  <span className="text-[14px] font-medium text-bone">Electron</span>
                  <span className="text-[12px] text-slate">estimated</span>
                </div>

                <div
                  className="relative col-span-2 order-3 h-2.5 w-full rounded-[4px] bg-void md:col-span-1 md:order-none"
                  title={`Estimated range ${activeProfile.electronMinMib}–${activeProfile.electronMaxMib} MiB (typical ${activeProfile.electronTypicalMib} MiB)`}
                >
                  <motion.div
                    initial={false}
                    animate={{ width: showMemBars ? `${electronMinPct}%` : '0%' }}
                    transition={barTransition}
                    className="h-full rounded-l-[4px] bg-ash/35"
                  />
                  <motion.div
                    initial={false}
                    animate={{
                      width: showMemBars ? `${100 - electronMinPct}%` : '0%',
                      left: `${electronMinPct}%`,
                    }}
                    transition={barTransition}
                    className="absolute inset-y-0 rounded-r-[4px] bg-ash/18"
                  />
                  <span
                    aria-hidden="true"
                    style={{ left: `${electronTypPct}%` }}
                    className="absolute -top-0.5 h-3.5 w-[2px] -translate-x-1/2 rounded-full bg-bone-dim"
                  />
                </div>

                <div className="flex items-baseline justify-end gap-2 md:contents">
                  <span className="whitespace-nowrap text-right font-mono text-[14px] tabular-nums text-ash">
                    {activeProfile.electronMinMib}–{activeProfile.electronMaxMib} MiB
                  </span>
                  <span className="whitespace-nowrap text-right font-mono text-[14px] tabular-nums text-slate">
                    {activeProfile.maxMultiplier}x
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Architecture explainer strip */}
        <div className="rounded-[20px] border border-line-strong bg-surface p-8 sm:p-10">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2 xl:gap-8">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 inline-flex shrink-0 items-center gap-2 text-[14px] font-medium text-bone">
                <img
                  src={assetUrl('keel-logo.png')}
                  alt=""
                  width={18}
                  height={18}
                  className="size-[18px] rounded-[4px] object-cover"
                />
                <span>Keel</span>
              </span>
              {KEEL_STACK.map((node, idx) => (
                <span key={node.label} className="inline-flex items-center gap-2">
                  {idx > 0 ? <ArrowRight className="size-3.5 shrink-0 text-slate" aria-hidden="true" /> : null}
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-recessed px-3 py-1.5 text-[14px] font-medium text-bone">
                    {node.icon ? (
                      <MonochromeStackIcon kind={node.icon} size={16} className="text-ash" />
                    ) : null}
                    <span>{node.label}</span>
                  </span>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 shrink-0 text-[14px] font-medium text-ash">Orca</span>
              {ORCA_STACK.map((node, idx) => (
                <span key={node.label} className="inline-flex items-center gap-2">
                  {idx > 0 ? <ArrowRight className="size-3.5 shrink-0 text-slate" aria-hidden="true" /> : null}
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-recessed px-3 py-1.5 text-[14px] font-medium text-ash">
                    {node.icon ? (
                      <MonochromeStackIcon kind={node.icon} size={16} className="text-slate" />
                    ) : null}
                    <span>{node.label}</span>
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="mt-6 flex flex-col justify-between gap-3 border-t border-line pt-5 sm:flex-row sm:items-center">
            <div className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap text-[13px] text-slate">
              <span>Built with</span>
              <span className="inline-flex items-center gap-1.5 text-ash">
                <MonochromeStackIcon kind="rust" size={16} />
                <span>Rust</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-ash">
                <MonochromeStackIcon kind="tauri" size={16} />
                <span>Tauri</span>
              </span>
            </div>

            <p className="text-[13px] leading-[1.4] text-slate">
              Measured on Windows 11 Release LTO (idle {BENCHMARK_NUMBERS.engineIdleMib} MiB; 12
              terminals adds 8 hidden panes); Electron and Orca are estimated.{' '}
              <Link
                to="/benchmarks"
                viewTransition
                className="whitespace-nowrap text-ash underline underline-offset-4 transition-colors hover:text-bone"
              >
                How we measured
              </Link>
            </p>
          </div>
        </div>
      </div>
    </RailSection>
  )
}
