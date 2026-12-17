import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function SectionIntro({
  title,
  description,
  right,
  className,
  as = 'h2',
}: {
  title: ReactNode
  description?: ReactNode
  right?: ReactNode
  className?: string
  as?: 'h1' | 'h2'
}) {
  const Heading = as
  return (
    <div
      className={cn(
        'flex flex-col justify-between gap-6 border-b border-line pb-8 lg:flex-row lg:items-end',
        className,
      )}
    >
      <div className="max-w-2xl">
        <Heading
          className={cn(
            'text-bone',
            as === 'h1'
              ? 'display-xl text-[clamp(2.35rem,5vw,3.8rem)]'
              : 'display-lg text-[clamp(1.75rem,3.6vw,2.75rem)]',
          )}
        >
          {title}
        </Heading>
        {description ? (
          <p className="mt-4 max-w-[66ch] text-[15px] leading-[1.6] text-ash sm:text-[16px]">
            {description}
          </p>
        ) : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  )
}
