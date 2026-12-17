'use client'

import type { CSSProperties } from 'react'
import { motion, type HTMLMotionProps, type Transition } from 'motion/react'
import { Slot, type WithAsChild } from '@animate-ui/react/primitives/slot'
import {
  motionTokens,
  ReducedMotionConfig,
  useShouldReduceMotion,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import { cn } from '../../../lib/utils'

const HOVER_TRANSITION: Transition = {
  transform: { duration: 0.3, ease: 'easeOut' },
  '--liquid-button-fill-width': { duration: 0 },
  '--liquid-button-fill-height': { duration: 0 },
  '--liquid-button-delay': { duration: 0 },
}

const DEFAULT_TRANSITION: Transition = {
  transform: motionTokens.spring.press,
  default: { duration: 0.3, ease: [0.25, 0.1, 0.35, 1] },
}

type LiquidButtonProps = WithAsChild<
  HTMLMotionProps<'button'> & {
    delay?: string
    fillHeight?: string
    hoverScale?: number
    tapScale?: number
  }
>

export function LiquidButton(props: LiquidButtonProps) {
  return (
    <ReducedMotionConfig>
      <LiquidButtonContent {...props} />
    </ReducedMotionConfig>
  )
}

function LiquidButtonContent({
  delay = '0.26s',
  fillHeight = '2px',
  hoverScale = 1,
  tapScale = motionTokens.scale.press,
  asChild = false,
  transition,
  style,
  className,
  ...props
}: LiquidButtonProps) {
  const reduce = useShouldReduceMotion()
  const hoverTransition = useTempoTransition(HOVER_TRANSITION)
  const defaultTransition = useTempoTransition(DEFAULT_TRANSITION)
  const Component = asChild ? Slot : motion.button

  return (
    <Component
      initial={reduce ? undefined : { transform: 'scale(1)' }}
      whileTap={reduce ? undefined : { transform: `scale(${tapScale})` }}
      whileHover={{
        ...(reduce || hoverScale === 1 ? null : { transform: `scale(${hoverScale})` }),
        '--liquid-button-fill-width': '100%',
        '--liquid-button-fill-height': '100%',
        '--liquid-button-delay': delay,
        transition: hoverTransition,
      }}
      transition={transition ?? defaultTransition}
      data-slot="liquid-button"
      className={cn(
        'inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 overflow-hidden whitespace-nowrap rounded-xl border border-line-strong px-4 py-2 text-sm font-medium text-bone outline-none shadow-[0_4px_16px_-4px_rgb(0_0_0/0.6)] [--liquid-button-background-color:var(--color-surface)] [--liquid-button-color:var(--color-rust)] hover:border-rust-border hover:text-void focus-visible:outline-2 focus-visible:outline-rust disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      style={
        {
          '--liquid-button-fill-width': '-1%',
          '--liquid-button-fill-height': fillHeight,
          '--liquid-button-delay': '0s',
          background:
            'linear-gradient(var(--liquid-button-color) 0 0) no-repeat calc(200% - var(--liquid-button-fill-width, -1%)) 100% / 200% var(--liquid-button-fill-height, 2px)',
          backgroundColor: 'var(--liquid-button-background-color)',
          transition: `background ${delay} var(--liquid-button-delay, 0s), color ${delay} ${delay}, border-color 0.2s ease, background-position ${delay} calc(${delay} - var(--liquid-button-delay, 0s))`,
          ...style,
        } as CSSProperties
      }
      {...props}
    />
  )
}

export type { LiquidButtonProps }
