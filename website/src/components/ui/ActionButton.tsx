import { useState, type AnchorHTMLAttributes, type PointerEvent, type ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import type { HTMLMotionProps } from 'motion/react'
import { AnimateIcon } from '@animate-ui/react/icons'
import { RippleButton, RippleButtonRipples } from '@animate-ui/react/primitives/buttons/ripple'
import { scale as motionScale } from '@animate-ui/react/utils/motion'
import { cn } from '../../lib/utils'

type Variant = 'rust' | 'outline' | 'pill' | 'subtle'

const VARIANT_CLASS: Record<Variant, string> = {
  rust: 'btn-rust [--ripple-button-ripple-color:rgb(9_8_7/0.22)]',
  outline: 'btn-outline [--ripple-button-ripple-color:rgb(243_239_231/0.16)]',
  pill: 'btn-pill [--ripple-button-ripple-color:rgb(226_91_51/0.2)]',
  subtle:
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[13px] font-medium text-bone-dim transition-[background-color,color,border-color] duration-150 hover:bg-surface-2 hover:border-bone-dim/30 hover:text-bone [--ripple-button-ripple-color:rgb(243_239_231/0.14)] cursor-pointer',
}

export function ActionButton({
  variant = 'rust',
  className,
  children,
  onPointerEnter,
  onPointerLeave,
  ...props
}: HTMLMotionProps<'button'> & { variant?: Variant; children: ReactNode }) {
  const [hovered, setHovered] = useState(false)

  return (
    <RippleButton
      asChild={false}
      hoverScale={1}
      tapScale={motionScale.press}
      onPointerEnter={(e: PointerEvent<HTMLButtonElement>) => {
        if (e.pointerType !== 'touch') setHovered(true)
        onPointerEnter?.(e)
      }}
      onPointerLeave={(e: PointerEvent<HTMLButtonElement>) => {
        setHovered(false)
        onPointerLeave?.(e)
      }}
      className={cn(VARIANT_CLASS[variant], className)}
      {...props}
    >
      <RippleButtonRipples />
      <AnimateIcon animate={hovered} className="inline-flex items-center gap-2">
        {children}
      </AnimateIcon>
    </RippleButton>
  )
}

export function ActionLink({
  variant = 'rust',
  className,
  children,
  viewTransition = true,
  onPointerEnter,
  onPointerLeave,
  ...props
}: LinkProps & { variant?: Variant; children: ReactNode }) {
  const [hovered, setHovered] = useState(false)

  return (
    <RippleButton asChild hoverScale={1} tapScale={motionScale.press}>
      <Link
        viewTransition={viewTransition}
        onPointerEnter={(e: PointerEvent<HTMLAnchorElement>) => {
          if (e.pointerType !== 'touch') setHovered(true)
          onPointerEnter?.(e)
        }}
        onPointerLeave={(e: PointerEvent<HTMLAnchorElement>) => {
          setHovered(false)
          onPointerLeave?.(e)
        }}
        className={cn(VARIANT_CLASS[variant], className)}
        {...props}
      >
        <RippleButtonRipples />
        <AnimateIcon animate={hovered} className="inline-flex items-center gap-2">
          {children}
        </AnimateIcon>
      </Link>
    </RippleButton>
  )
}

export function ActionAnchor({
  variant = 'outline',
  className,
  children,
  onPointerEnter,
  onPointerLeave,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant; children: ReactNode }) {
  const [hovered, setHovered] = useState(false)

  return (
    <RippleButton asChild hoverScale={1} tapScale={motionScale.press}>
      <a
        onPointerEnter={(e: PointerEvent<HTMLAnchorElement>) => {
          if (e.pointerType !== 'touch') setHovered(true)
          onPointerEnter?.(e)
        }}
        onPointerLeave={(e: PointerEvent<HTMLAnchorElement>) => {
          setHovered(false)
          onPointerLeave?.(e)
        }}
        className={cn(VARIANT_CLASS[variant], className)}
        {...props}
      >
        <RippleButtonRipples />
        <AnimateIcon animate={hovered} className="inline-flex items-center gap-2">
          {children}
        </AnimateIcon>
      </a>
    </RippleButton>
  )
}
