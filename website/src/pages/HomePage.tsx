import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import {
  blur as motionBlur,
  scale as motionScale,
  transition as motionTransition,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import { ChevronDown } from 'lucide-react'
import { FAQS, REPO_URL, WINDOWS_DOWNLOAD, WINDOWS_FILENAME } from '../data/site'
import { assetUrl } from '../lib/assets'
import { cn } from '../lib/utils'
import {
  AnimateIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  GaugeIcon,
} from '../components/animate-ui/icons'
import { ActionAnchor, ActionLink } from '../components/ui/ActionButton'
import { AgentLogo, RustEmblem } from '../components/ui/AgentLogos'
import { AGENT_BRANDS } from '../components/ui/AgentLogos'
import { CodeCopyButton } from '../components/ui/CodeCopyButton'
import { RailSection } from '../components/ui/RailSection'
import { HeroShowcase } from '../components/interactive/HeroShowcase'
import { BenchmarksSection } from '../components/sections/BenchmarksSection'
import { detectClientOs, type OsId } from '../components/interactive/PlatformDownloadPanel'

const CLI_INSTALL_QUICK = `cargo install --git ${REPO_URL} keel-cli`

const OS_LABEL: Record<OsId, string> = {
  windows: 'Windows',
  apple: 'macOS',
  linux: 'Linux',
}

const DESKTOP_BENTO = [
  {
    to: '/workbench',
    kicker: 'GIT WORKTREES',
    surfaceClass: 'tile-rust',
    kickerClass: 'text-rust-ink',
    title: 'Isolated branch per agent',
    detail: 'Each task opens in a separate git worktree with split panes and file diffs.',
    cta: 'Workbench',
  },
  {
    to: '/architecture',
    kicker: 'PARALLEL AGENTS',
    surfaceClass: 'tile-amber',
    kickerClass: 'text-amber',
    title: 'Live prompt detection',
    detail: 'Claude, Codex, and Antigravity report working, input-needed, and done states.',
    cta: 'Engine',
  },
  {
    to: '/cli',
    kicker: 'LOCAL CLI',
    surfaceClass: 'tile-jade',
    kickerClass: 'text-jade',
    title: 'Local pipe automation',
    detail: 'Script worktrees, spawns, and pane reads with keel --json.',
    cta: 'CLI',
  },
] as const

export function HomePage() {
  const [detectedOs, setDetectedOs] = useState<OsId>('windows')
  const [openFaq, setOpenFaq] = useState<number>(0)
  const disclosureTransition = useTempoTransition(motionTransition.disclosure)

  useEffect(() => {
    setDetectedOs(detectClientOs())
  }, [])

  return (
    <div>
      {/* 1. Minimal Hero: Headline + CTAs + Install Command only above the fold */}
      <RailSection
        surface="recessed"
        borderTop={false}
        innerClassName="flex min-h-[calc(100vh-4rem)] flex-col items-center justify-center py-20 text-center sm:py-24"
      >
        <h1 className="display-xl mx-auto max-w-[900px] text-balance text-[clamp(2.55rem,5.2vw,4.15rem)] text-bone">
          Every agent gets a branch. Chromium gets none.
        </h1>

        <div className="mx-auto mt-6 flex flex-wrap items-center justify-center gap-3">
          <RustEmblem size={30} />
          <p className="text-[18px] font-normal tracking-[-0.02em] text-bone-dim sm:text-[21px]">
            Agents at Rust speed.
          </p>
        </div>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {detectedOs === 'windows' ? (
            <ActionAnchor href={WINDOWS_DOWNLOAD} download={WINDOWS_FILENAME} variant="rust" className="h-11 px-5 text-[14.5px]">
              <AgentLogo kind="windows" size={15} />
              <span>Download for Windows x64</span>
            </ActionAnchor>
          ) : (
            <ActionLink to="/download" variant="rust" className="h-11 px-5 text-[14.5px]">
              <AgentLogo kind={detectedOs} size={15} />
              <span>Build for {OS_LABEL[detectedOs]}</span>
            </ActionLink>
          )}

          <ActionLink to="/benchmarks" variant="outline" className="h-11 px-5 text-[14.5px]">
            <GaugeIcon size={15} className="text-rust-ink" />
            <span>Benchmarks</span>
          </ActionLink>
        </div>

        {/* Ollama / Anthropic style clean hero command block + caption underneath */}
        <div className="mx-auto mt-6 w-fit max-w-full text-left">
          <div className="flex items-center gap-3 rounded-xl border border-line bg-surface py-2.5 pl-4 pr-2.5">
            <code className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-[13px] leading-[22px] tracking-normal text-bone [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:text-[13.5px]">
              {CLI_INSTALL_QUICK}
            </code>
            <CodeCopyButton content={CLI_INSTALL_QUICK} label="Copy CLI install command" />
          </div>
          <p className="mt-2.5 text-center text-[12.5px] text-slate">
            Install the Rust CLI with Cargo, or{' '}
            <Link
              to="/download"
              viewTransition
              className="text-ash underline-offset-4 hover:text-bone hover:underline"
            >
              get the Windows installer and checksum
            </Link>
            .
          </p>
        </div>
      </RailSection>

      {/* 2. Agent Beam Hub & Live Interactive Showcase */}
      <RailSection
        ariaLabel="Agent worktree hub and interactive preview"
        surface="void"
        innerClassName="py-12 lg:py-16"
      >
        <HeroShowcase />
      </RailSection>

      {/* 3. Bare Official Brand Logo Marquee (zero pill containers) */}
      <RailSection
        ariaLabel="Supported AI coding agents and core technologies"
        surface="recessed"
        innerClassName="py-9"
      >
        <div className="group overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)] motion-reduce:[mask-image:none]">
          <div className="flex w-max animate-keel-marquee group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused] motion-reduce:w-auto motion-reduce:flex-wrap motion-reduce:justify-center">
            {[0, 1].map((dup) => (
              <div
                key={dup}
                aria-hidden={dup === 1}
                className={cn(
                  'flex shrink-0 items-center gap-x-10 pr-10 motion-reduce:shrink motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-y-4',
                  dup === 1 && 'motion-reduce:hidden',
                )}
              >
                {AGENT_BRANDS.map((brand) => (
                  <Link
                    key={`${dup}-${brand.id}`}
                    to={brand.category === 'agent' ? '/workbench' : '/architecture'}
                    viewTransition
                    tabIndex={dup === 1 ? -1 : undefined}
                    className="inline-flex shrink-0 items-center gap-2.5 text-[14px] font-medium tracking-[-0.01em] text-bone-dim transition-colors duration-150 hover:text-bone"
                  >
                    <AgentLogo kind={brand.id} size={20} surface="bare" />
                    <span>{brand.label}</span>
                  </Link>
                ))}
              </div>
            ))}
          </div>
        </div>
      </RailSection>

      {/* 4. Boot Speed & Memory Benchmarks */}
      <BenchmarksSection />

      {/* 5. Desktop Workbench & Bento Highlights */}
      <RailSection id="shipped" surface="recessed" innerClassName="py-16 lg:py-24">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <h2 className="display-lg text-balance text-3xl text-bone sm:text-4xl">
            Desktop workbench
          </h2>
          <ActionLink to="/workbench" variant="outline" className="h-10 self-start px-4 text-[13.5px]">
            <span>Explore workbench</span>
            <ArrowRightIcon size={14} />
          </ActionLink>
        </div>

        <div className="mt-8 overflow-hidden rounded-[20px] border border-line-strong bg-void">
          <img
            src={assetUrl('screenshots/keel-live-workspace.webp')}
            alt="Keel native desktop workspace showing Claude Code, Codex, and OpenCode sessions"
            width={2874}
            height={1478}
            decoding="async"
            className="block h-auto w-full"
          />
        </div>

        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {DESKTOP_BENTO.map((tile) => (
            <article
              key={tile.to}
              className={cn('flex flex-col rounded-3xl p-7 sm:p-8', tile.surfaceClass)}
            >
              <span
                className={cn(
                  'text-[11.5px] font-medium uppercase tracking-[0.08em]',
                  tile.kickerClass,
                )}
              >
                {tile.kicker}
              </span>
              <h3 className="display-md mt-3 text-[24px] tracking-[-0.025em] text-bone">{tile.title}</h3>
              <p className="mt-2.5 mb-6 text-[14.5px] leading-relaxed text-ash">{tile.detail}</p>
              <AnimateIcon animateOnHover asChild>
                <Link
                  to={tile.to}
                  viewTransition
                  className="mt-auto inline-flex min-h-9 items-center gap-2 self-start rounded-lg border border-line-strong bg-surface px-3.5 py-1.5 text-[13px] font-medium text-bone transition-colors hover:border-bone-dim/35 hover:bg-surface-2"
                >
                  <span>{tile.cta}</span>
                  <ArrowRightIcon size={14} />
                </Link>
              </AnimateIcon>
            </article>
          ))}
        </div>
      </RailSection>

      {/* 6. FAQ & Bottom Action */}
      <RailSection id="faq" surface="void" innerClassName="py-16 lg:py-20">
        <h2 className="display-lg text-center text-3xl text-bone sm:text-4xl">FAQ</h2>

        <div className="mx-auto mt-10 max-w-3xl">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx
            return (
              <div key={item.question} className="border-t border-line last:border-b">
                <Button
                  type="button"
                  hoverScale={1}
                  tapScale={motionScale.press}
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  aria-expanded={isOpen}
                  aria-controls={`home-faq-panel-${idx}`}
                  className="flex w-full cursor-pointer items-center justify-between gap-4 px-2 py-5 text-left sm:px-4"
                >
                  <span className="text-[17px] font-[450] text-bone sm:text-[19px]">
                    {item.question}
                  </span>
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
                      id={`home-faq-panel-${idx}`}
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
                      <p className="px-2 pb-5 pr-8 text-[14.5px] leading-relaxed text-ash sm:px-4">
                        {item.answer}
                      </p>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            )
          })}
        </div>

        <div className="mt-14 flex flex-wrap items-center justify-center gap-3 border-t border-line pt-10">
          <ActionLink to="/cli" variant="rust" className="h-11 px-5 text-[14.5px]">
            <span>CLI &amp; Quickstart</span>
            <ArrowRightIcon size={15} />
          </ActionLink>
          <AnimateIcon animateOnHover asChild>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="btn-outline inline-flex h-11 items-center gap-2 px-5 text-[14.5px]"
            >
              <span>GitHub</span>
              <ArrowUpRightIcon size={14} />
            </a>
          </AnimateIcon>
        </div>
      </RailSection>
    </div>
  )
}
