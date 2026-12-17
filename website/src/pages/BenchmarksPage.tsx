import { useState } from 'react'
import { CountingNumber } from '@animate-ui/react/primitives/texts/counting-number'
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
import { Check, Terminal } from 'lucide-react'
import {
  BENCHMARK_ROWS,
  CLI_STARTUP_ROWS,
  HEADLINE_METRICS,
  M7_OPTIMIZATIONS,
} from '../data/site'
import { BENCHMARK_NUMBERS } from '../data/benchmarks'
import { cn } from '../lib/utils'
import { ArrowRightIcon } from '../components/animate-ui/icons'
import { SectionIntro } from '../components/ui/SectionIntro'
import { ActionLink } from '../components/ui/ActionButton'
import { CodeCopyButton } from '../components/ui/CodeCopyButton'
import { RailSection } from '../components/ui/RailSection'
import { BootComparisonCard } from '../components/interactive/BootComparisonCard'

const REPRO_SCRIPTS = {
  windows: 'powershell -ExecutionPolicy Bypass -File scripts/bench.ps1 -SoakSecs 10',
  unix: 'bash scripts/bench.sh --soak-secs 10',
  hyperfine:
    "cargo build --locked -p keel-cli --release && hyperfine --shell=none --warmup 10 --runs 30 'target/release/keel --bench-startup' 'target/release/keel --version'",
} as const

export function BenchmarksPage() {
  const [reproTab, setReproTab] = useState<'windows' | 'unix' | 'hyperfine'>('windows')

  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="Measured Benchmarks"
          description="Release LTO measurements on Windows 11 x86_64 and Linux WSL2. Rust engine RSS and OS WebView2 host RSS are measured separately."
          right={
            <ActionLink to="/architecture" variant="outline" className="h-10 px-4 text-[13.5px]">
              <span>See architecture</span>
              <ArrowRightIcon size={14} />
            </ActionLink>
          }
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        {/* Top 4 Counters */}
        <div className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-xl border border-line-strong bg-surface sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
          {HEADLINE_METRICS.map((item) => (
            <div key={item.id} className="p-6">
              <div className="font-mono text-[11.5px] text-ash">{item.label}</div>
              <div className="mt-3 flex items-baseline gap-1 font-sans text-[32px] font-medium tracking-[-0.03em] text-bone tabular">
                <CountingNumber
                  number={item.value}
                  decimalPlaces={item.decimals}
                  inView
                  inViewOnce
                  className="tabular"
                />
                <span className="font-mono text-[12.5px] text-ash">{item.suffix}</span>
              </div>
              <div className="mt-3 border-t border-line pt-2.5 font-mono text-[11px] text-slate">
                Budget {item.budget} · <span className="text-rust-ink">{item.delta}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Boot Speed Comparison: Keel (< 80 ms) vs. Orca (> 6 s) */}
        <BootComparisonCard className="mt-10" />

        {/* M7 Optimization Breakdown */}
        <div className="mt-14">
          <h2 className="display-md text-[22px] text-bone">
            M7 profiling optimizations (before vs. after)
          </h2>
          <p className="mt-1 text-[14px] text-ash">
            Three targeted hot-path fixes in Rust cut ConPTY echo latency 17.6x and plain-shell 100
            MiB ingestion 11.1x.
          </p>

          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {M7_OPTIMIZATIONS.map((opt) => (
              <div
                key={opt.id}
                className="flex flex-col justify-between rounded-xl border border-line-strong bg-surface p-6"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="font-mono text-[11px] text-rust-ink">{opt.speedup}</span>
                    <span className="truncate font-mono text-[10.5px] text-slate">{opt.file}</span>
                  </div>
                  <h3 className="mt-3 text-[16px] font-medium text-bone">{opt.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-ash">{opt.detail}</p>
                </div>

                <div className="mt-6 space-y-2 border-t border-line pt-4 font-mono text-[11.5px]">
                  <div className="flex items-center justify-between text-slate">
                    <span>before</span>
                    <span>{opt.before}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-void">
                    <div className="h-full w-full bg-ash/25" />
                  </div>
                  <div className="flex items-center justify-between text-jade">
                    <span>after</span>
                    <span>{opt.after}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-void">
                    <div className="h-full w-[8%] bg-jade" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">Phase 1 benchmark ledger</h2>
        <div className="mt-5 overflow-x-auto rounded-xl border border-line-strong bg-surface">
          <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-recessed font-mono text-[11px] text-slate">
                <th className="px-4 py-3 font-medium">Metric</th>
                <th className="px-4 py-3 font-medium">Reference baseline</th>
                <th className="px-4 py-3 font-medium">Budget</th>
                <th className="px-4 py-3 font-medium">Measured</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {BENCHMARK_ROWS.map((row) => (
                <tr key={row.metric}>
                  <td className="px-4 py-3 font-medium text-bone-dim">{row.metric}</td>
                  <td className="px-4 py-3 font-mono text-[11.5px] text-slate">{row.reference}</td>
                  <td className="px-4 py-3 font-mono text-[11.5px] text-ash">{row.budget}</td>
                  <td className="px-4 py-3 font-mono text-[12px] text-bone tabular">
                    {row.measured}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px]">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 font-medium',
                        row.status === 'PASS' ? 'text-jade' : 'text-amber',
                      )}
                    >
                      {row.status === 'PASS' ? <Check className="size-3.5" /> : null}
                      {row.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="rounded-xl border border-line-strong bg-surface p-6 lg:col-span-5">
            <h2 className="display-md text-[20px] text-bone">Process-tree RSS attribution</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ash">
              On Windows 11, <code className="font-mono text-bone-dim">msedgewebview2.exe</code>{' '}
              accounts for ~328 MiB across six sandbox processes and each PowerShell 5.1 shell adds
              ~83.4 MiB. Keel&apos;s Rust core stays at {BENCHMARK_NUMBERS.engineIdleMib} MiB idle and{' '}
              {BENCHMARK_NUMBERS.engine4TermsMib} MiB with 4 live terminals.
            </p>
            <div className="mt-5 space-y-2.5 border-t border-line pt-4 font-mono text-[12px]">
              <div className="flex justify-between">
                <span className="text-ash">Rust engine (idle)</span>
                <span className="text-jade tabular">{BENCHMARK_NUMBERS.engineIdleMib} MiB</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ash">Rust engine (4 terms)</span>
                <span className="text-jade tabular">{BENCHMARK_NUMBERS.engine4TermsMib} MiB</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ash">keel-app.exe host (4 terms)</span>
                <span className="text-bone-dim tabular">{BENCHMARK_NUMBERS.host4TermsMib} MiB</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ash">Edge WebView2 runtime</span>
                <span className="text-slate tabular">~328.0 MiB</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line-strong bg-surface p-6 lg:col-span-7">
            <h2 className="display-md text-[20px] text-bone">Stage 3 keel CLI startup (Hyperfine)</h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ash">
              Mean of 30 direct process launches on Intel Core i5-1235U (Windows 11 GNU toolchain vs.
              Alpine 3.23 Linux under WSL2). Release binary size: 2.52 MB Windows / 2.63 MB Linux.
            </p>
            <div className="mt-5 overflow-x-auto rounded-lg border border-line bg-recessed">
              <table className="w-full min-w-[460px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-line font-mono text-[11px] text-slate">
                    <th className="px-3.5 py-2.5 font-medium">Measurement</th>
                    <th className="px-3.5 py-2.5 font-medium">Budget</th>
                    <th className="px-3.5 py-2.5 font-medium">Windows 11</th>
                    <th className="px-3.5 py-2.5 font-medium">Linux (WSL2)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono text-[11.5px]">
                  {CLI_STARTUP_ROWS.map((row) => (
                    <tr key={row.measurement}>
                      <td className="px-3.5 py-2.5 font-sans text-[13px] text-bone-dim">
                        {row.measurement}
                      </td>
                      <td className="px-3.5 py-2.5 text-slate">{row.budget}</td>
                      <td className="px-3.5 py-2.5 text-ash">{row.win11}</td>
                      <td className="px-3.5 py-2.5 text-jade">{row.linux}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <Tabs
          value={reproTab}
          onValueChange={(v) => setReproTab(v as 'windows' | 'unix' | 'hyperfine')}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Terminal className="size-4 text-rust-ink" />
              <h2 className="display-md text-[22px] text-bone">Reproduce locally</h2>
            </div>

            <TabsHighlight
              transition={spring.selection}
              className="inset-0 rounded-md border border-line-strong bg-surface-2 shadow-sm"
            >
              <TabsList className="inline-flex rounded-xl border border-line bg-surface p-1">
                {(
                  [
                    { id: 'windows', label: 'Windows 11' },
                    { id: 'unix', label: 'macOS / Linux' },
                    { id: 'hyperfine', label: 'CLI hyperfine' },
                  ] as const
                ).map((item) => (
                  <TabsHighlightItem key={item.id} value={item.id}>
                    <TabsTrigger
                      value={item.id}
                      className={cn(
                        'rounded-md px-3 py-1.5 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                        reproTab === item.id ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      {item.label}
                    </TabsTrigger>
                  </TabsHighlightItem>
                ))}
              </TabsList>
            </TabsHighlight>
          </div>

          <TabsContents className="mt-4">
            {(['windows', 'unix', 'hyperfine'] as const).map((key) => (
              <TabsContent key={key} value={key}>
                <div className="flex items-center gap-2 rounded-xl border border-line-strong bg-recessed py-2.5 pl-4 pr-2.5">
                  <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[13px] leading-[22px] tracking-normal text-bone [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:text-[13.5px]">
                    {REPRO_SCRIPTS[key]}
                  </code>
                  <CodeCopyButton content={REPRO_SCRIPTS[key]} label="Copy benchmark command" />
                </div>
              </TabsContent>
            ))}
          </TabsContents>
        </Tabs>
      </RailSection>
    </div>
  )
}
