import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import {
  scale as motionScale,
  transition as motionTransition,
} from '@animate-ui/react/utils/motion'
import { Menu, X } from 'lucide-react'
import { NAV_ROUTES, REPO_URL } from '../../data/site'
import { useScrollLock } from '../../hooks/useScrollLock'
import { cn } from '../../lib/utils'
import { ArrowUpRightIcon, TerminalIcon } from '../animate-ui/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '../animate-ui/tooltip'
import { ActionLink } from '../ui/ActionButton'
import { AgentLogo } from '../ui/AgentLogos'
import { BrandMark } from '../ui/BrandMark'
import { detectClientOs, type OsId } from '../interactive/PlatformDownloadPanel'

const DESKTOP_LINKS = [
  { path: '/workbench', label: 'Workbench' },
  { path: '/benchmarks', label: 'Benchmarks' },
  { path: '/architecture', label: 'Engine' },
  { path: '/docs', label: 'Docs' },
] as const

function normalizePath(pathname: string) {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1)
  return pathname || '/'
}

export function Navbar() {
  const { pathname } = useLocation()
  const activePath = normalizePath(pathname)
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const [clientOs, setClientOs] = useState<OsId>('windows')
  useScrollLock(open)

  useEffect(() => {
    setClientOs(detectClientOs())
  }, [])

  useEffect(() => {
    setOpen(false)
  }, [activePath])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-50 border-b transition-[background-color,border-color] duration-200',
        scrolled ? 'border-line bg-void/95 backdrop-blur-md' : 'border-line bg-void/90 backdrop-blur-sm',
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-8 lg:px-10">
        <div className="flex items-center gap-7">
          <Link to="/" viewTransition aria-label="Keel overview" className="shrink-0">
            <BrandMark />
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-5 lg:flex">
            {DESKTOP_LINKS.map((item) => {
              const isActive = activePath === item.path
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  viewTransition
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'text-[13.5px] transition-colors duration-150',
                    isActive ? 'font-medium text-bone' : 'text-ash hover:text-bone',
                  )}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer noopener"
                aria-label="Keel GitHub repository"
                className="hidden size-8 items-center justify-center rounded-lg text-ash transition-colors hover:bg-surface hover:text-bone sm:inline-flex"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                </svg>
              </a>
            </TooltipTrigger>
            <TooltipContent>Source on GitHub</TooltipContent>
          </Tooltip>

          <ActionLink to="/cli" variant="outline" className="hidden h-8 px-3 text-[13px] sm:inline-flex">
            <TerminalIcon size={14} className="text-ash" />
            <span>CLI</span>
          </ActionLink>

          <ActionLink to="/download" variant="rust" className="h-8 px-3.5 text-[13px]">
            <AgentLogo kind={clientOs} size={13} />
            <span>Download</span>
          </ActionLink>

          <Button
            type="button"
            hoverScale={1}
            tapScale={motionScale.press}
            onClick={() => setOpen((prev) => !prev)}
            className="inline-flex size-8 items-center justify-center rounded-lg border border-line-strong bg-surface text-bone lg:hidden cursor-pointer"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </Button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            id="mobile-nav"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={motionTransition.disclosure}
            className="overflow-hidden border-t border-line bg-void lg:hidden"
          >
            <nav aria-label="Mobile" className="mx-auto grid max-w-7xl gap-1 px-4 py-4 sm:px-8">
              {NAV_ROUTES.map((route) => {
                const isActive = activePath === route.path
                return (
                  <Link
                    key={route.path}
                    to={route.path}
                    viewTransition
                    onClick={() => setOpen(false)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex items-center justify-between rounded-md border px-3 py-2.5 text-[14px] font-medium transition-[background-color,border-color] duration-150',
                      isActive
                        ? 'border-rust-border bg-surface text-bone'
                        : 'border-transparent text-ash hover:bg-surface hover:text-bone',
                    )}
                  >
                    <span>{route.label}</span>
                    <span className="font-mono text-[11px] text-slate">{route.path}</span>
                  </Link>
                )
              })}
              <a
                href={REPO_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center justify-between rounded-md border border-transparent px-3 py-2.5 text-[14px] font-medium text-ash hover:bg-surface hover:text-bone"
              >
                <span>GitHub</span>
                <ArrowUpRightIcon size={14} className="text-slate" />
              </a>
            </nav>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </header>
  )
}
