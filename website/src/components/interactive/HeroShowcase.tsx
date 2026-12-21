import { useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import {
  Tabs,
  TabsContent,
  TabsContents,
  TabsHighlight,
  TabsHighlightItem,
  TabsList,
  TabsTrigger,
} from '@animate-ui/react/primitives/tabs'
import { TypingText, TypingTextCursor } from '@animate-ui/react/primitives/texts/typing'
import { scale as motionScale, spring } from '@animate-ui/react/utils/motion'
import { Check, Moon, Sun } from 'lucide-react'
import { BENCHMARK_NUMBERS } from '../../data/benchmarks'
import { assetUrl } from '../../lib/assets'
import { cn } from '../../lib/utils'
import { AnimateIcon, ArrowRightIcon } from '../animate-ui/icons'
import { AgentLogo, type AgentLogoId } from '../ui/AgentLogos'
import { AgentBeamHub } from './AgentBeamHub'

type ShowcaseTab = 'workbench' | 'fanout' | 'desktop' | 'rpc'

const HERO_TABS: { id: ShowcaseTab; label: string }[] = [
  { id: 'workbench', label: 'Live workbench' },
  { id: 'fanout', label: 'Parallel agents' },
  { id: 'desktop', label: 'Desktop app' },
  { id: 'rpc', label: 'CLI control' },
]

export function HeroShowcase() {
  const [activeTab, setActiveTab] = useState<ShowcaseTab>('workbench')
  const [selectedAgent, setSelectedAgent] = useState<AgentLogoId>('claude')
  const [approvedAntigravity, setApprovedAntigravity] = useState(false)
  const [shellTheme, setShellTheme] = useState<'dark' | 'light'>('dark')

  return (
    <div className="mx-auto max-w-[1060px] text-left">
      <AgentBeamHub activeAgent={selectedAgent} onSelectAgent={setSelectedAgent} />

      <div
        className="overflow-hidden rounded-[20px] border border-line-strong bg-surface"
        data-hero-use-cases="true"
      >
      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as ShowcaseTab)}>
        <TabsHighlight
          transition={spring.selection}
          className="inset-0 rounded-[12px] border border-line-strong bg-surface-2 shadow-sm"
        >
          <TabsList
            aria-label="Keel capabilities"
            className="grid grid-cols-2 gap-1.5 border-b border-line bg-recessed p-2 md:grid-cols-4"
          >
            {HERO_TABS.map((item) => {
              const selected = activeTab === item.id
              return (
                <TabsHighlightItem key={item.id} value={item.id}>
                  <TabsTrigger
                    value={item.id}
                    className={cn(
                      'w-full min-h-10 min-w-0 cursor-pointer whitespace-nowrap rounded-[12px] px-2.5 py-2 text-center text-[11px] font-medium uppercase leading-[1.4] tracking-[0.045em] transition-colors duration-150 sm:text-[12.5px]',
                      selected ? 'text-bone' : 'text-ash hover:text-bone-dim',
                    )}
                  >
                    {item.label}
                  </TabsTrigger>
                </TabsHighlightItem>
              )
            })}
          </TabsList>
        </TabsHighlight>

        <TabsContents>
          {/* Tab 1: Live Workbench (real latest release build screenshot, concentric 12px inside 20px w/ 8px p-2) */}
          <TabsContent value="workbench" className="p-2">
            <div className="overflow-hidden rounded-[12px] border border-line-strong bg-void">
              <img
                src={assetUrl('screenshots/keel-live-workspace.webp')}
                alt="Keel native desktop workspace showing Claude Code, Codex, and OpenCode sessions"
                width={2874}
                height={1478}
                decoding="async"
                fetchPriority="high"
                className="block h-auto w-full"
              />
            </div>
          </TabsContent>

          {/* Tab 2: Parallel Agents */}
          <TabsContent value="fanout" className="p-5 sm:p-8">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[0.78fr_1.22fr]">
              <div>
                <h2 className="display-md text-[22px] text-bone sm:text-[26px]">
                  Run agents side by side.
                </h2>
                <p className="mt-3 text-[14.5px] leading-[1.6] text-ash">
                  Each CLI agent gets a separate git worktree so parallel edits, builds, and test
                  runs never conflict on disk.
                </p>
                <div className="mt-5">
                  <AnimateIcon animateOnHover asChild>
                    <Link
                      to="/workbench"
                      viewTransition
                      className="inline-flex items-center gap-2 text-sm font-medium text-rust-ink transition-colors duration-150 hover:text-rust-hover"
                    >
                      <span>Explore workbench</span>
                      <ArrowRightIcon size={15} />
                    </Link>
                  </AnimateIcon>
                </div>
              </div>

              <div className="overflow-hidden rounded-[16px] border border-line-strong bg-recessed p-4">
                <div className="mb-3 flex items-center justify-between text-[12px]">
                  <span className="font-medium text-bone-dim">4 active worktrees</span>
                  <span className="font-mono text-[11px] text-slate">main · 4 isolated branches</span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[
                    {
                      id: 'claude' as AgentLogoId,
                      name: 'Claude Code',
                      branch: 'feat/git-panel',
                      state: 'working',
                      tone: 'rust' as const,
                      output: 'Editing crates/engine-git/src/lib.rs (+42 -9)',
                    },
                    {
                      id: 'codex' as AgentLogoId,
                      name: 'OpenAI Codex',
                      branch: 'fix/pty-echo',
                      state: 'done',
                      tone: 'jade' as const,
                      output: 'cargo test -p engine-pty · 14 passed, 0 failed',
                    },
                    {
                      id: 'antigravity' as AgentLogoId,
                      name: 'Antigravity CLI',
                      branch: 'fix/settings',
                      state: approvedAntigravity ? 'done' : 'needs you',
                      tone: approvedAntigravity ? ('jade' as const) : ('amber' as const),
                      output: approvedAntigravity
                        ? 'Applied shortcut bindings to SettingsModal.tsx'
                        : 'Allow edit to SettingsModal.tsx? [y/n]',
                      interactive: true,
                    },
                    {
                      id: 'cursor' as AgentLogoId,
                      name: 'Cursor',
                      branch: 'refactor/diffs',
                      state: 'working',
                      tone: 'rust' as const,
                      output: 'Streaming split diff hunks (250 ms notify watch)',
                    },
                  ].map((worker) => {
                    const isSelected = selectedAgent === worker.id
                    return (
                      <div
                        key={worker.id}
                        onClick={() => setSelectedAgent(worker.id)}
                        className={cn(
                          'flex cursor-pointer flex-col justify-between rounded-xl border bg-surface p-3.5 transition-colors',
                          isSelected
                            ? 'border-rust-border bg-surface-2'
                            : 'border-line hover:border-line-strong',
                        )}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-[13.5px] font-medium text-bone">
                              <AgentLogo kind={worker.id} size={15} surface="bare" />
                              <span>{worker.name}</span>
                            </span>
                            <span
                              className={cn(
                                'text-[11.5px] font-medium',
                                worker.tone === 'rust' && 'text-rust-ink',
                                worker.tone === 'amber' && 'text-amber',
                                worker.tone === 'jade' && 'text-jade',
                              )}
                            >
                              {worker.state}
                            </span>
                          </div>

                          <p className="mt-2.5 font-mono text-[11px] leading-[1.5] text-ash">
                            {worker.output}
                          </p>
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-line pt-2 font-mono text-[11px] text-slate">
                          <span>{worker.branch}</span>
                          {worker.interactive ? (
                            <Button
                              type="button"
                              hoverScale={1}
                              tapScale={motionScale.press}
                              onClick={(e) => {
                                e.stopPropagation()
                                setApprovedAntigravity((v) => !v)
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] font-medium cursor-pointer',
                                approvedAntigravity
                                  ? 'text-jade'
                                  : 'bg-rust text-[#090807] hover:bg-rust-hover',
                              )}
                            >
                              {approvedAntigravity ? (
                                <>
                                  <Check className="size-3" />
                                  <span>Approved</span>
                                </>
                              ) : (
                                <span>Approve [y]</span>
                              )}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Tab 3: Desktop App */}
          <TabsContent value="desktop" className="p-5 sm:p-8">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[0.82fr_1.18fr]">
              <div>
                <h2 className="display-md text-[22px] text-bone sm:text-[26px]">
                  {BENCHMARK_NUMBERS.installerMib} MiB native desktop app.
                </h2>
                <p className="mt-3 text-[14px] leading-[1.65] text-ash">
                  Split terminals, stage file hunks, and switch branches inside a compact Tauri v2
                  app backed by a {BENCHMARK_NUMBERS.engineIdleMib} MiB idle Rust core.
                </p>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <div className="inline-flex rounded-lg border border-line bg-recessed p-1">
                    {(['dark', 'light'] as const).map((t) => (
                      <Button
                        key={t}
                        type="button"
                        hoverScale={1}
                        tapScale={motionScale.press}
                        onClick={() => setShellTheme(t)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer',
                          shellTheme === t ? 'bg-surface-2 text-bone' : 'text-ash hover:text-bone-dim',
                        )}
                      >
                        {t === 'dark' ? <Moon className="size-3" /> : <Sun className="size-3" />}
                        {t}
                      </Button>
                    ))}
                  </div>

                  <AnimateIcon animateOnHover asChild>
                    <Link
                      to="/workbench"
                      viewTransition
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-rust-ink transition-colors hover:text-rust-hover"
                    >
                      <span>Explore workbench</span>
                      <ArrowRightIcon size={15} />
                    </Link>
                  </AnimateIcon>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-line-strong bg-recessed">
                <div className="flex h-8 items-center justify-between border-b border-line bg-surface px-3 font-mono text-[10.5px] text-slate">
                  <span>keel-app.exe · {shellTheme} theme</span>
                  <span>native release</span>
                </div>
                <img
                  src={assetUrl(
                    shellTheme === 'dark'
                      ? 'screenshots/keel-live-workspace.webp'
                      : 'workspace-light.png',
                  )}
                  alt={`Keel desktop app in ${shellTheme} theme`}
                  width={shellTheme === 'dark' ? 2874 : 1280}
                  height={shellTheme === 'dark' ? 1478 : 800}
                  decoding="async"
                  className="block h-auto w-full"
                  loading="lazy"
                />
              </div>
            </div>
          </TabsContent>

          {/* Tab 4: CLI Control */}
          <TabsContent value="rpc" className="p-5 sm:p-8">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[0.82fr_1.18fr]">
              <div>
                <h2 className="display-md text-[22px] text-bone sm:text-[26px]">
                  Control everything from the CLI.
                </h2>
                <p className="mt-3 text-[14px] leading-[1.65] text-ash">
                  Create worktrees, launch agents, send commands, and read terminal screens from any
                  shell or script using <code className="font-mono text-bone-dim">keel</code>.
                </p>
                <div className="mt-5">
                  <AnimateIcon animateOnHover asChild>
                    <Link
                      to="/cli"
                      viewTransition
                      className="inline-flex items-center gap-2 text-sm font-medium text-rust-ink transition-colors duration-150 hover:text-rust-hover"
                    >
                      <span>See CLI reference</span>
                      <ArrowRightIcon size={15} />
                    </Link>
                  </AnimateIcon>
                </div>
              </div>

              <div className="grid overflow-hidden rounded-xl border border-line-strong bg-void font-mono text-[11.5px] sm:grid-cols-2">
                <div className="border-b border-line p-4 sm:border-b-0 sm:border-r">
                  <div className="mb-3 flex items-center justify-between text-[10.5px] text-slate">
                    <span>agents.toml</span>
                    <span>config</span>
                  </div>
                  <pre className="space-y-1 text-[11px] leading-[1.65] text-bone-dim">
                    <code>
                      <span className="text-slate">1</span>{'  '}[[presets]]{'\n'}
                      <span className="text-slate">2</span>{'  '}id ={' '}
                      <span className="text-rust-ink">&quot;claude&quot;</span>{'\n'}
                      <span className="text-slate">3</span>{'  '}command ={' '}
                      <span className="text-rust-ink">&quot;claude&quot;</span>{'\n'}
                      <span className="text-slate">4</span>{'  '}prompt_mode ={' '}
                      <span className="text-jade">&quot;positional&quot;</span>{'\n'}
                      <span className="text-slate">5</span>{'  '}needs_input_patterns = [
                      <span className="text-bone">&quot;(y/n)&quot;</span>]
                    </code>
                  </pre>
                </div>

                <div className="bg-recessed p-4">
                  <div className="mb-3 flex items-center justify-between text-[10.5px] text-slate">
                    <span>powershell</span>
                    <span>keel cli</span>
                  </div>
                  <div className="space-y-1.5 text-[11px] leading-[1.65]">
                    <div className="overflow-x-auto whitespace-nowrap text-bone-dim">
                      <span className="text-rust-ink">$ </span>
                      <TypingText
                        text="keel worktree create feat/auth --base main"
                        duration={34}
                        holdDelay={1200}
                      >
                        <TypingTextCursor className="ml-0.5 inline-block h-3 w-px bg-rust-ink" />
                      </TypingText>
                    </div>
                    <div className="text-jade">Created worktree wt_04 (feat/auth)</div>
                    <div className="text-bone-dim">$ keel agent launch wt_04 claude</div>
                    <div className="text-ash">Launched agent session s_07 in wt_04</div>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>
        </TabsContents>
      </Tabs>
      </div>
    </div>
  )
}
