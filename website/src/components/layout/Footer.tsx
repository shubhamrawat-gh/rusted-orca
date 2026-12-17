import { Link } from 'react-router'
import { MIT_URL, REPO_URL, UPSTREAM_ORCA_URL } from '../../data/site'
import { AnimateIcon, ArrowUpRightIcon } from '../animate-ui/icons'
import { BrandMark } from '../ui/BrandMark'

const FOOTER_COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'Overview', to: '/' },
      { label: 'Download', to: '/download' },
      { label: 'Workbench', to: '/workbench' },
      { label: 'CLI & Quickstart', to: '/cli' },
    ],
  },
  {
    title: 'Engineering',
    links: [
      { label: 'Benchmarks', to: '/benchmarks' },
      { label: 'Architecture', to: '/architecture' },
      { label: 'Configuration & Roadmap', to: '/docs' },
    ],
  },
  {
    title: 'Project',
    links: [
      { label: 'Keel on GitHub', href: REPO_URL },
      { label: 'Upstream Orca (MIT)', href: UPSTREAM_ORCA_URL },
      { label: 'MIT License', href: MIT_URL },
    ],
  },
] as const

export function Footer() {
  return (
    <footer className="border-t border-line bg-void">
      <div className="rail-outer">
        <div className="rail-inner py-14">
          <div className="grid grid-cols-2 gap-10 md:grid-cols-4 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
            <div className="col-span-2 md:col-span-4 lg:col-span-1">
              <Link to="/" viewTransition aria-label="Keel overview">
                <BrandMark />
              </Link>
              <p className="mt-4 max-w-xs text-[13px] leading-relaxed text-ash">
                A Rust engine and desktop workbench for running parallel CLI coding agents across
                isolated git worktrees.
              </p>
            </div>

            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <h3 className="font-mono text-[11px] font-medium uppercase tracking-wider text-slate">
                  {col.title}
                </h3>
                <ul className="mt-3.5 space-y-2.5">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      {'to' in link ? (
                        <Link
                          to={link.to}
                          viewTransition
                          className="text-[13px] text-ash transition-colors duration-150 hover:text-bone"
                        >
                          {link.label}
                        </Link>
                      ) : (
                        <AnimateIcon animateOnHover asChild>
                          <a
                            href={link.href}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-[13px] text-ash transition-colors duration-150 hover:text-bone"
                          >
                            <span>{link.label}</span>
                            <ArrowUpRightIcon size={12} className="text-slate" />
                          </a>
                        </AnimateIcon>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-12 flex flex-col gap-3 border-t border-line pt-6 text-[12px] text-slate sm:flex-row sm:items-center sm:justify-between">
            <p>Keel Contributors · MIT licensed · Built with Rust, Tauri, and React.</p>
            <p className="max-w-lg">
              Orca is MIT licensed by Stably. Keel is an independent clean-room Rust port, not
              affiliated with Stably.
            </p>
          </div>
        </div>
      </div>
    </footer>
  )
}
