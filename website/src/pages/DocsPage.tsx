import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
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
import {
  blur as motionBlur,
  scale as motionScale,
  spring,
  transition as motionTransition,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import { ChevronDown, ShieldCheck } from 'lucide-react'
import {
  AGENTS_TOML,
  CONFIG_TOML,
  FAQS,
  MIT_URL,
  REPO_URL,
  ROADMAP_PRIORITIES,
  UPSTREAM_ORCA_URL,
} from '../data/site'
import { cn } from '../lib/utils'
import { AnimateIcon, ArrowUpRightIcon } from '../components/animate-ui/icons'
import { SectionIntro } from '../components/ui/SectionIntro'
import { CodeCopyButton } from '../components/ui/CodeCopyButton'
import { RailSection } from '../components/ui/RailSection'

export function DocsPage() {
  const [configTab, setConfigTab] = useState<'config' | 'agents'>('config')
  const [openFaq, setOpenFaq] = useState<number>(0)
  const disclosureTransition = useTempoTransition(motionTransition.disclosure)

  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="Docs, Config & Roadmap"
          description="Hot-reloaded TOML configuration, Phase 2 engineering priorities, frequently asked questions, and clean-room MIT attribution."
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <Tabs value={configTab} onValueChange={(v) => setConfigTab(v as 'config' | 'agents')}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="display-md text-[22px] text-bone">Live TOML configuration</h2>
              <p className="mt-1 text-[14px] text-ash">
                Stored in <code className="font-mono text-bone-dim">%APPDATA%\keel\</code> on
                Windows, <code className="font-mono text-bone-dim">~/.config/keel/</code> on Linux,
                and <code className="font-mono text-bone-dim">~/Library/Application Support/keel/</code>{' '}
                on macOS. Edits hot-reload without restarting terminals.
              </p>
            </div>

            <TabsHighlight
              transition={spring.selection}
              className="inset-0 rounded-md border border-line-strong bg-surface-2 shadow-sm"
            >
              <TabsList className="inline-flex rounded-xl border border-line bg-surface p-1">
                {(
                  [
                    { id: 'config', label: 'config.toml' },
                    { id: 'agents', label: 'agents.toml' },
                  ] as const
                ).map((item) => (
                  <TabsHighlightItem key={item.id} value={item.id}>
                    <TabsTrigger
                      value={item.id}
                      className={cn(
                        'rounded-md px-3 py-1.5 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                        configTab === item.id ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      {item.label}
                    </TabsTrigger>
                  </TabsHighlightItem>
                ))}
              </TabsList>
            </TabsHighlight>
          </div>

          <TabsContents className="mt-5">
            <TabsContent value="config">
              <div className="overflow-hidden rounded-xl border border-line-strong bg-recessed">
                <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5">
                  <span className="font-mono text-[11.5px] text-bone-dim">config.toml</span>
                  <CodeCopyButton content={CONFIG_TOML} label="Copy config.toml" showText />
                </div>
                <pre className="overflow-x-auto p-5 font-mono text-[12px] leading-[1.7] text-bone-dim">
                  <code>{CONFIG_TOML}</code>
                </pre>
              </div>
            </TabsContent>

            <TabsContent value="agents">
              <div className="overflow-hidden rounded-xl border border-line-strong bg-recessed">
                <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5">
                  <span className="font-mono text-[11.5px] text-bone-dim">agents.toml</span>
                  <CodeCopyButton content={AGENTS_TOML} label="Copy agents.toml" showText />
                </div>
                <pre className="overflow-x-auto p-5 font-mono text-[12px] leading-[1.7] text-bone-dim">
                  <code>{AGENTS_TOML}</code>
                </pre>
              </div>
            </TabsContent>
          </TabsContents>
        </Tabs>
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">Phase 2 engineering roadmap</h2>
        <p className="mt-1 text-[14px] text-ash">
          Tracked directly from <code className="font-mono text-bone-dim">docs/PHASE2.md</code>.
        </p>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {ROADMAP_PRIORITIES.map((group) => (
            <div key={group.priority} className="rounded-xl border border-line-strong bg-surface p-6">
              <div className="font-mono text-[11.5px] text-rust-ink">{group.priority}</div>
              <div className="mt-4 space-y-5">
                {group.items.map((item) => (
                  <div key={item.title} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
                    <h3 className="text-[14.5px] font-medium text-bone">{item.title}</h3>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-ash">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="display-md text-[24px] text-bone">Frequently asked</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ash">
              Honest technical details on Rust boundaries, WebView2 memory attribution, and upstream
              MIT licensing.
            </p>
            <div className="mt-6 space-y-2.5 rounded-xl border border-line bg-surface p-4 text-[13px]">
              <div className="flex items-center gap-2 font-mono text-[11.5px] text-jade">
                <ShieldCheck className="size-4" />
                <span>MIT Licensed · Zero telemetry</span>
              </div>
              <div className="flex flex-col gap-1.5 pt-2 font-mono text-[12px]">
                <AnimateIcon animateOnHover asChild>
                  <a
                    href={REPO_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-bone-dim hover:text-rust-ink"
                  >
                    <span>shubhamrawat-gh/rusted-orca</span>
                    <ArrowUpRightIcon size={12} />
                  </a>
                </AnimateIcon>
                <AnimateIcon animateOnHover asChild>
                  <a
                    href={UPSTREAM_ORCA_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-ash hover:text-bone"
                  >
                    <span>stablyai/orca (upstream MIT)</span>
                    <ArrowUpRightIcon size={12} />
                  </a>
                </AnimateIcon>
                <AnimateIcon animateOnHover asChild>
                  <a
                    href={MIT_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 text-ash hover:text-bone"
                  >
                    <span>MIT License text</span>
                    <ArrowUpRightIcon size={12} />
                  </a>
                </AnimateIcon>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8">
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line-strong bg-surface">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx
                return (
                  <div key={item.question}>
                    <Button
                      type="button"
                      hoverScale={1}
                      tapScale={motionScale.press}
                      onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                      aria-expanded={isOpen}
                      aria-controls={`faq-panel-${idx}`}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors duration-150 hover:bg-surface-2/60 cursor-pointer"
                    >
                      <span className="text-[14.5px] font-medium text-bone">{item.question}</span>
                      <ChevronDown
                        className={cn(
                          'size-4 shrink-0 text-ash transition-transform duration-350 ease-[cubic-bezier(0.215,0.61,0.355,1)]',
                          isOpen && 'rotate-180 text-rust-ink',
                        )}
                      />
                    </Button>

                    <AnimatePresence initial={false}>
                      {isOpen ? (
                        <motion.div
                          id={`faq-panel-${idx}`}
                          initial={{ height: 0, opacity: 0, filter: motionBlur.disclosure }}
                          animate={{
                            height: 'auto',
                            opacity: 1,
                            filter: 'blur(0px)',
                            transitionEnd: { filter: 'none' },
                          }}
                          exit={{ height: 0, opacity: 0, filter: motionBlur.disclosure }}
                          transition={disclosureTransition}
                          style={{ overflow: 'hidden' }}
                        >
                          <p className="px-5 pb-5 pr-10 text-[13.5px] leading-[1.65] text-ash">
                            {item.answer}
                          </p>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </RailSection>
    </div>
  )
}
