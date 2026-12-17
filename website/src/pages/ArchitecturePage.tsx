import { Lock, Radio, ShieldCheck, Zap } from 'lucide-react'
import { ArrowRightIcon } from '../components/animate-ui/icons'
import { SectionIntro } from '../components/ui/SectionIntro'
import { ActionLink } from '../components/ui/ActionButton'
import { RailSection } from '../components/ui/RailSection'
import { CrateExplorer } from '../components/interactive/CrateExplorer'

const PRINCIPLES = [
  {
    title: 'Engine owns all state',
    copy: 'PTYs, 4 MiB scrollback ring buffers, git caches, agent status machines, and layout trees live inside Engine (engine-core). Any view layer can reload or detach without losing running sessions.',
  },
  {
    title: 'Zero JSON or base64 on the PTY hot path',
    copy: 'Dedicated OS blocking reader threads stream raw Vec<u8> bytes through bounded ring buffers directly into Tauri raw binary ipc::Channel payloads.',
  },
  {
    title: 'Bounded memory & event-driven watching',
    copy: 'Fixed-capacity ring buffers, bounded Tokio channels, 1.5 MiB / 8,000-line git diff limits, and debounced notify watchers replace polling loops everywhere.',
  },
  {
    title: 'UI-agnostic typed contracts',
    copy: 'Every command between desktop UI, CLI, and core passes through versioned engine-protocol envelopes with explicit PROTOCOL_VERSION.',
  },
] as const

const SECURITY_BOUNDARIES = [
  {
    icon: ShieldCheck,
    name: 'Memory & concurrency lints',
    detail: 'unsafe_code = "deny", await_holding_lock = "deny", and mimalloc global allocator across the Cargo workspace.',
  },
  {
    icon: Lock,
    name: 'Path canonicalization & CSP',
    detail: 'All UI/CLI paths are canonicalized against registered worktree roots; strict Tauri CSP (default-src self) with minimal command ACLs.',
  },
  {
    icon: Zap,
    name: 'Argument-array subprocesses',
    detail: 'Git commands, shells, and agent CLIs spawn via explicit Command::new().args() arrays.',
  },
  {
    icon: Radio,
    name: 'Zero TCP listeners or telemetry',
    detail: 'Local IPC runs exclusively over user-scoped Windows named pipes or Unix domain sockets; provider secrets seal via DPAPI / OS keyring.',
  },
] as const

export function ArchitecturePage() {
  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="Pure-Rust Engine Architecture"
          description="Terminal ownership, git execution, agent telemetry, and persistence are strictly isolated inside UI-agnostic Rust crates. The Tauri shell and keel CLI are thin clients."
          right={
            <ActionLink to="/docs" variant="outline" className="h-10 px-4 text-[13.5px]">
              <span>Config &amp; Roadmap</span>
              <ArrowRightIcon size={14} />
            </ActionLink>
          }
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <div className="mb-5">
          <h2 className="display-md text-[22px] text-bone">Workspace crate topology</h2>
          <p className="mt-1 text-[14px] text-ash">
            Select any crate across host, engine, Stage 3, and UI layers to inspect its invariants
            and dependencies.
          </p>
        </div>
        <CrateExplorer />
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">Core design invariants</h2>
        <div className="mt-5 grid gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-2">
          {PRINCIPLES.map((item) => (
            <div key={item.title} className="bg-surface p-6">
              <h3 className="text-[16px] font-medium text-bone">{item.title}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-ash">{item.copy}</p>
            </div>
          ))}
        </div>
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">Security &amp; process boundaries</h2>
        <div className="mt-5 divide-y divide-line overflow-hidden rounded-xl border border-line-strong bg-surface">
          {SECURITY_BOUNDARIES.map((item) => {
            const Icon = item.icon
            return (
              <div
                key={item.name}
                className="grid grid-cols-1 items-start gap-4 p-5 md:grid-cols-12"
              >
                <div className="flex items-center gap-2.5 md:col-span-4">
                  <Icon className="size-4 shrink-0 text-rust-ink" />
                  <span className="text-[14.5px] font-medium text-bone">{item.name}</span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-ash md:col-span-8">{item.detail}</p>
              </div>
            )
          })}
        </div>
      </RailSection>
    </div>
  )
}
