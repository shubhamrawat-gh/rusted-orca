import { useState } from 'react'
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
import { CLI_COMMANDS } from '../data/site'
import { cn } from '../lib/utils'
import { ArrowRightIcon } from '../components/animate-ui/icons'
import { ActionLink } from '../components/ui/ActionButton'
import { SectionIntro } from '../components/ui/SectionIntro'
import { AgentLogo, type AgentLogoId } from '../components/ui/AgentLogos'
import { CodeCopyButton } from '../components/ui/CodeCopyButton'
import { RailSection } from '../components/ui/RailSection'
import { CliEmulator } from '../components/interactive/CliEmulator'

const BUILD_COMMANDS = {
  dev: {
    label: 'Development',
    cmd: 'pnpm --dir ui install && cargo tauri dev',
    note: 'Installs desktop UI dependencies and launches keel-app in live development mode.',
  },
  release: {
    label: 'Release binaries',
    cmd: 'pnpm --dir ui build && cargo build --workspace --release',
    note: 'Compiles release LTO binaries for keel-app and keel CLI with mimalloc and symbol stripping.',
  },
  installer: {
    label: 'Platform bundle',
    cmd: 'pnpm --dir ui build && cargo tauri build',
    note: 'Produces NSIS/WiX setup on Windows, AppImage/deb on Linux, or DMG/app on macOS.',
  },
} as const

const PLATFORMS = [
  {
    logo: 'windows' as AgentLogoId,
    name: 'Windows 11 (x64 / ARM64)',
    status: 'Primary target',
    detail: 'WebView2 Runtime + MSVC Build Tools or stable-x86_64-pc-windows-gnu',
  },
  {
    logo: 'apple' as AgentLogoId,
    name: 'macOS (Silicon / Intel)',
    status: 'From source',
    detail: 'Xcode Command Line Tools + WebKit + POSIX PTYs',
  },
  {
    logo: 'linux' as AgentLogoId,
    name: 'Linux (x86_64 / ARM64)',
    status: 'From source',
    detail: 'libwebkit2gtk-4.1-dev, libappindicator3-dev, librsvg2-dev, patchelf, libssl-dev',
  },
] as const

export function CliPage() {
  const [buildMode, setBuildMode] = useState<'dev' | 'release' | 'installer'>('dev')

  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="CLI & Quickstart"
          description="Control workspaces, worktrees, and agent terminals from any shell or build Keel from source."
          right={
            <ActionLink to="/download" variant="outline" className="h-10 px-4 text-[13.5px]">
              <span>Download Keel</span>
              <ArrowRightIcon size={14} />
            </ActionLink>
          }
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <h2 className="display-md mb-4 text-[22px] text-bone">Interactive CLI sessions</h2>
        <CliEmulator />
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">Command reference</h2>
        <p className="mt-1 text-[14px] text-ash">
          Every subcommand accepts <code className="font-mono text-bone-dim">--json</code> for
          scriptable machine output.
        </p>

        <div className="mt-5 divide-y divide-line overflow-hidden rounded-xl border border-line-strong bg-surface">
          {CLI_COMMANDS.map((item) => (
            <div
              key={item.cmd}
              className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <code className="font-mono text-[12.5px] text-bone">{item.cmd}</code>
                <p className="mt-1 text-[13px] text-ash">{item.desc}</p>
              </div>
              <CodeCopyButton
                content={item.cmd.replace(/\s+\[.*?\]/g, '')}
                label={`Copy ${item.cmd}`}
                className="shrink-0"
              />
            </div>
          ))}
        </div>
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <Tabs
          value={buildMode}
          onValueChange={(v) => setBuildMode(v as 'dev' | 'release' | 'installer')}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="display-md text-[22px] text-bone">Build &amp; run from source</h2>
              <p className="mt-1 text-[14px] text-ash">
                Requires stable Rust, Node.js 24+, pnpm 11+, Git 2.25+, and ripgrep (rg).
              </p>
            </div>

            <TabsHighlight
              transition={spring.selection}
              className="inset-0 rounded-md border border-line-strong bg-surface-2 shadow-sm"
            >
              <TabsList className="inline-flex rounded-xl border border-line bg-surface p-1">
                {(['dev', 'release', 'installer'] as const).map((mode) => (
                  <TabsHighlightItem key={mode} value={mode}>
                    <TabsTrigger
                      value={mode}
                      className={cn(
                        'rounded-md px-3 py-1.5 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                        buildMode === mode ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      {BUILD_COMMANDS[mode].label}
                    </TabsTrigger>
                  </TabsHighlightItem>
                ))}
              </TabsList>
            </TabsHighlight>
          </div>

          <TabsContents className="mt-5">
            {(['dev', 'release', 'installer'] as const).map((mode) => (
              <TabsContent key={mode} value={mode}>
                <div className="rounded-[16px] border border-line-strong bg-recessed p-5">
                  <div className="flex items-center gap-2 rounded-xl border border-line bg-void py-2.5 pl-4 pr-2.5">
                    <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[13px] leading-[22px] tracking-normal text-bone [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:text-[13.5px]">
                      {BUILD_COMMANDS[mode].cmd}
                    </code>
                    <CodeCopyButton content={BUILD_COMMANDS[mode].cmd} label="Copy build command" />
                  </div>
                  <p className="mt-2.5 text-[13px] leading-relaxed text-ash">{BUILD_COMMANDS[mode].note}</p>
                </div>
              </TabsContent>
            ))}
          </TabsContents>
        </Tabs>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {PLATFORMS.map((platform) => (
            <div key={platform.name} className="rounded-[16px] border border-line bg-surface p-5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 text-[14px] font-medium text-bone">
                  <AgentLogo kind={platform.logo} size={15} animateOnHover />
                  {platform.name}
                </span>
                <span className="font-mono text-[10.5px] text-slate">{platform.status}</span>
              </div>
              <p className="mt-2.5 font-mono text-[11.5px] leading-relaxed text-ash">
                {platform.detail}
              </p>
            </div>
          ))}
        </div>
      </RailSection>
    </div>
  )
}
