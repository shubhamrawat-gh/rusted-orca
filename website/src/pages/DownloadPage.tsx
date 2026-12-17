import { ArrowRightIcon, TerminalIcon } from '../components/animate-ui/icons'
import { ActionLink } from '../components/ui/ActionButton'
import { AgentLogo, type AgentLogoId } from '../components/ui/AgentLogos'
import { RailSection } from '../components/ui/RailSection'
import { SectionIntro } from '../components/ui/SectionIntro'
import { PlatformDownloadPanel } from '../components/interactive/PlatformDownloadPanel'

const PLATFORM_REQS: {
  logo: AgentLogoId
  name: string
  target: string
  reqs: string
}[] = [
  {
    logo: 'windows',
    name: 'Windows 10 & 11',
    target: 'Primary tested desktop target',
    reqs: 'The x64 installer includes the Keel CLI. Git is required for worktrees. The desktop app uses Microsoft Edge WebView2.',
  },
  {
    logo: 'apple',
    name: 'macOS',
    target: 'Apple Silicon & Intel',
    reqs: 'Xcode Command Line Tools, WebKit, and POSIX PTYs',
  },
  {
    logo: 'linux',
    name: 'Linux',
    target: 'x86_64 & ARM64',
    reqs: 'libwebkit2gtk-4.1-dev, libappindicator3-dev, librsvg2-dev, patchelf, libssl-dev',
  },
]

export function DownloadPage() {
  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="Download Keel"
          description="Get the Windows x64 installer or build Keel from source for other platforms."
          right={
            <ActionLink to="/cli" variant="outline" className="h-10 px-4 text-[13.5px]">
              <TerminalIcon size={14} />
              <span>CLI reference</span>
              <ArrowRightIcon size={14} />
            </ActionLink>
          }
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <PlatformDownloadPanel id="download" />
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <h2 className="display-md text-[22px] text-bone">System requirements</h2>
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {PLATFORM_REQS.map((platform) => (
            <div key={platform.name} className="rounded-[16px] border border-line bg-surface p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2.5 text-[15px] font-medium text-bone">
                  <AgentLogo kind={platform.logo} size={16} />
                  {platform.name}
                </span>
                <span className="text-[12px] text-slate">{platform.target}</span>
              </div>
              <p className="mt-3 text-[13.5px] leading-relaxed text-ash">{platform.reqs}</p>
            </div>
          ))}
        </div>
      </RailSection>
    </div>
  )
}
