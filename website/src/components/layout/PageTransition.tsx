import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { PAGE_TITLES } from '../../data/site'

/**
 * View-Transition page wrapper following Animate UI's route recipe:
 * keeps the header stationary while swapping `page-content`, and resets scroll cleanly.
 */
export function PageTransition({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
    document.title = PAGE_TITLES[normalized] ?? 'Keel — Parallel agent workspace in pure Rust'
  }, [pathname])

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1))
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' })
        return
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [pathname, hash])

  return (
    <div
      key={pathname}
      className={className}
      style={{ viewTransitionName: 'page-content' }}
    >
      {children}
    </div>
  )
}
