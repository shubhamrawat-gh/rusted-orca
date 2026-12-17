import { assetUrl } from '../../lib/assets'
import { cn } from '../../lib/utils'

export function BrandMark({
  className,
  showTag = true,
}: {
  className?: string
  showTag?: boolean
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span className="inline-flex size-7 items-center justify-center overflow-hidden rounded-md border border-line-strong bg-surface">
        <img
          src={assetUrl('keel-logo.png')}
          alt=""
          width={28}
          height={28}
          className="size-full object-cover"
        />
      </span>
      <span className="flex items-baseline gap-2">
        <span className="text-[16px] font-semibold tracking-[-0.03em] text-bone">keel</span>
        {showTag ? (
          <span className="sr-only">Rust</span>
        ) : null}
      </span>
    </span>
  )
}
