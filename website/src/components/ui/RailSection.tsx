import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function RailSection({
  id,
  ariaLabel,
  surface = 'void',
  borderTop = true,
  className,
  innerClassName,
  children,
}: {
  id?: string
  ariaLabel?: string
  surface?: 'void' | 'recessed' | 'surface'
  borderTop?: boolean
  className?: string
  innerClassName?: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-label={ariaLabel}
      className={cn(
        'scroll-mt-20',
        borderTop && 'border-t border-line',
        surface === 'recessed' && 'bg-recessed',
        surface === 'surface' && 'bg-surface/40',
        surface === 'void' && 'bg-void',
        className,
      )}
    >
      <div className="rail-outer">
        <div className={cn('rail-inner', innerClassName)}>{children}</div>
      </div>
    </section>
  )
}
