import { useEffect, useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { scale as motionScale } from '@animate-ui/react/utils/motion'
import { REPO_URL, RELEASE_URL, WINDOWS_DOWNLOAD, WINDOWS_FILENAME, WINDOWS_VERSION, WINDOWS_RELEASE } from '../../data/site'
import { cn } from '../../lib/utils'
import { ArrowUpRightIcon } from '../animate-ui/icons'
import { AgentLogo, type AgentLogoId } from '../ui/AgentLogos'
import { CodeCopyButton } from '../ui/CodeCopyButton'

export type OsId = 'windows' | 'apple' | 'linux'

type ArchBuild = {
  id: string
  label: string
  shortLabel: string
  ctaSubtitle: string
  cliCommand: string
  desktopCommand: string
}

type OsSpec = {
  id: OsId
  name: string
  arches: ArchBuild[]
}

const PLATFORM_CARDS: OsSpec[] = [
  {
    id: 'windows',
    name: 'Windows',
    arches: [
      {
        id: 'win-x64',
        label: 'x64',
        shortLabel: 'x64',
        ctaSubtitle: `x64 · v${WINDOWS_VERSION} · Setup.exe`,
        cliCommand: `cargo install --git ${REPO_URL} keel-cli`,
        desktopCommand: 'pwsh -File scripts/package-windows.ps1',
      },
      {
        id: 'win-arm64',
        label: 'Arm64',
        shortLabel: 'Arm64',
        ctaSubtitle: 'Windows Arm64',
        cliCommand: `cargo install --git ${REPO_URL} --target aarch64-pc-windows-msvc keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --target aarch64-pc-windows-msvc',
      },
    ],
  },
  {
    id: 'apple',
    name: 'macOS',
    arches: [
      {
        id: 'mac-arm64',
        label: 'Apple silicon',
        shortLabel: 'Apple silicon',
        ctaSubtitle: 'Apple Silicon · .dmg',
        cliCommand: `cargo install --git ${REPO_URL} keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --target aarch64-apple-darwin',
      },
      {
        id: 'mac-x64',
        label: 'Intel',
        shortLabel: 'Intel',
        ctaSubtitle: 'x64 Intel · .dmg',
        cliCommand: `cargo install --git ${REPO_URL} --target x86_64-apple-darwin keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --target x86_64-apple-darwin',
      },
    ],
  },
  {
    id: 'linux',
    name: 'Linux',
    arches: [
      {
        id: 'linux-deb',
        label: '.deb',
        shortLabel: '.deb',
        ctaSubtitle: 'x64 · .deb · Debian, Ubuntu',
        cliCommand: `cargo install --git ${REPO_URL} keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --target x86_64-unknown-linux-gnu',
      },
      {
        id: 'linux-rpm',
        label: '.rpm',
        shortLabel: '.rpm',
        ctaSubtitle: 'x64 · .rpm · Fedora, RHEL',
        cliCommand: `cargo install --git ${REPO_URL} keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --bundles rpm',
      },
      {
        id: 'linux-appimage',
        label: '.AppImage',
        shortLabel: '.AppImage',
        ctaSubtitle: 'x64 · Portable .AppImage',
        cliCommand: `cargo install --git ${REPO_URL} --target aarch64-unknown-linux-gnu keel-cli`,
        desktopCommand: 'pnpm --dir ui build && cargo tauri build --bundles appimage',
      },
    ],
  },
]

export function detectClientOs(): OsId {
  if (typeof navigator === 'undefined') return 'windows'
  const ua = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (ua.includes('mac') || ua.includes('darwin')) return 'apple'
  if (ua.includes('linux')) return 'linux'
  return 'windows'
}

export function PlatformDownloadPanel({
  compact = false,
  id = 'download',
}: {
  compact?: boolean
  id?: string
}) {
  const [activeOs, setActiveOs] = useState<OsId>('windows')
  const [archByOs, setArchByOs] = useState<Record<OsId, number>>({
    windows: 0,
    apple: 0,
    linux: 0,
  })
  const [cmdMode, setCmdMode] = useState<'cli' | 'desktop'>('cli')

  useEffect(() => {
    setActiveOs(detectClientOs())
  }, [])

  const activeCard = PLATFORM_CARDS.find((c) => c.id === activeOs) ?? PLATFORM_CARDS[0]
  const activeArch = activeCard.arches[archByOs[activeOs]] ?? activeCard.arches[0]
  const activeCommand = cmdMode === 'cli' ? activeArch.cliCommand : activeArch.desktopCommand

  return (
    <div
      id={id}
      className={cn(
        'mx-auto text-left',
        compact ? 'max-w-[780px]' : 'max-w-[1060px]',
      )}
    >
      {/* 3-column VS Code-style OS card grid adapted cleanly to Rust theme */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {PLATFORM_CARDS.map((card) => {
          const isPrimary = activeOs === card.id
          const currentIdx = archByOs[card.id] ?? 0
          const selectedArch = card.arches[currentIdx] ?? card.arches[0]
          const installer = selectedArch.id === 'win-x64'

          return (
            <div
              key={card.id}
              className={cn(
                'flex flex-col justify-between rounded-[20px] border bg-surface p-6 transition-colors sm:p-7',
                isPrimary ? 'border-line-strong' : 'border-line hover:border-line-strong',
              )}
            >
              <div>
                <div className="flex items-center gap-3">
                  <AgentLogo kind={card.id as AgentLogoId} size={22} surface="bare" />
                  <h2 className="text-[22px] font-medium tracking-[-0.02em] text-bone">
                    {card.name}
                  </h2>
                </div>

                <a
                  href={installer ? WINDOWS_DOWNLOAD : '#build-command'}
                  download={installer ? WINDOWS_FILENAME : undefined}
                  onClick={() => {
                    setActiveOs(card.id)
                    if (!installer) setCmdMode('desktop')
                  }}
                  className={cn(
                    'mt-6 flex w-full flex-col items-center justify-center rounded-[10px] border px-4 py-3 text-center transition-colors',
                    isPrimary
                      ? 'border-rust-border bg-rust text-[#090807] hover:bg-rust-hover'
                      : 'border-line-strong bg-recessed text-bone hover:border-bone-dim/30 hover:bg-surface-2',
                  )}
                >
                  <span className="text-[15px] font-semibold leading-tight">{installer ? 'Download for Windows' : 'Build from source'}</span>
                  <span
                    className={cn(
                      'mt-0.5 text-[12px] leading-tight',
                      isPrimary ? 'text-[#090807]/85' : 'text-ash',
                    )}
                  >
                    {selectedArch.ctaSubtitle}
                  </span>
                </a>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                <span className="text-ash">Target</span>
                <div className="inline-flex flex-wrap items-center gap-x-1.5">
                  {card.arches.map((arch, idx) => {
                    const chosen = currentIdx === idx && isPrimary
                    return (
                      <span key={arch.id} className="inline-flex items-center gap-1.5">
                        {idx > 0 ? <span className="text-slate">·</span> : null}
                        <button
                          type="button"
                          onClick={() => {
                            setActiveOs(card.id)
                            setArchByOs((prev) => ({ ...prev, [card.id]: idx }))
                          }}
                          className={cn(
                            'cursor-pointer text-rust-ink transition-colors hover:text-rust-hover hover:underline',
                            chosen && 'underline underline-offset-4',
                          )}
                        >
                          {arch.shortLabel}
                        </button>
                      </span>
                    )
                  })}
                  <span className="text-slate">·</span>
                  <a
                    href={RELEASE_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-0.5 text-rust-ink transition-colors hover:text-rust-hover hover:underline"
                  >
                    <span>Release</span>
                    <ArrowUpRightIcon size={12} />
                  </a>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-ash">
        <span>Keel {WINDOWS_VERSION} for Windows x64 includes the desktop app and CLI. The installer is unsigned.</span>
        <a className="text-rust-ink hover:underline" href={WINDOWS_RELEASE}>GitHub download</a>
        <a className="text-rust-ink hover:underline" href={WINDOWS_DOWNLOAD + '.sha256'}>SHA-256 checksum</a>
      </div>

      <div id="build-command" className="mt-5 scroll-mt-24 rounded-[20px] border border-line-strong bg-surface p-2">
        <div className="rounded-[12px] bg-recessed p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-bone-dim">
              {cmdMode === 'cli'
                ? `Install CLI · ${activeCard.name} (${activeArch.label})`
                : `Build from source · ${activeCard.name} (${activeArch.label})`}
            </span>

            <div className="inline-flex rounded-[10px] border border-line bg-void p-1">
              {(
                [
                  { id: 'cli', label: 'CLI' },
                  { id: 'desktop', label: 'Desktop' },
                ] as const
              ).map((mode) => (
                <Button
                  key={mode.id}
                  type="button"
                  hoverScale={1}
                  tapScale={motionScale.press}
                  onClick={() => setCmdMode(mode.id)}
                  className={cn(
                    'cursor-pointer rounded-[6px] px-3 py-1 text-[12px] font-medium transition-colors',
                    cmdMode === mode.id ? 'bg-surface-2 text-bone' : 'text-ash hover:text-bone-dim',
                  )}
                >
                  {mode.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-[10px] border border-line bg-void py-2.5 pl-4 pr-2.5">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[13px] leading-[22px] tracking-normal text-bone [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:text-[13.5px]">
              {activeCommand}
            </code>
            <CodeCopyButton content={activeCommand} label="Copy install command" />
          </div>

          <p className="mt-2.5 text-[12.5px] leading-relaxed text-slate">
            {cmdMode === 'cli'
              ? 'Installs keel to ~/.cargo/bin via Cargo. Requires Rust 1.80+ and Git.'
              : 'Compiles the desktop shell and UI bundle locally. Requires Rust, Node.js 24+, and pnpm 11+.'}
          </p>
        </div>
      </div>
    </div>
  )
}
