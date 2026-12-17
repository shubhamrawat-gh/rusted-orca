'use client'

import type { ComponentProps, ReactNode } from 'react'
import { motion } from 'motion/react'
import {
  Tooltip as TooltipPrimitive,
  TooltipArrow as TooltipArrowPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipProvider as TooltipProviderPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
  type TooltipContentProps as TooltipContentPrimitiveProps,
  type TooltipProps as TooltipPrimitiveProps,
  type TooltipProviderProps as TooltipProviderPrimitiveProps,
  type TooltipTriggerProps as TooltipTriggerPrimitiveProps,
} from '@animate-ui/react/primitives/tooltip'
import { cn } from '../../lib/utils'

export function TooltipProvider({ openDelay = 120, ...props }: TooltipProviderPrimitiveProps) {
  return <TooltipProviderPrimitive openDelay={openDelay} {...props} />
}

export function Tooltip({ sideOffset = 8, ...props }: TooltipPrimitiveProps) {
  return <TooltipPrimitive sideOffset={sideOffset} {...props} />
}

export function TooltipTrigger(props: TooltipTriggerPrimitiveProps) {
  return <TooltipTriggerPrimitive {...props} />
}

type TooltipContentProps = Omit<TooltipContentPrimitiveProps, 'asChild'> & {
  children: ReactNode
  layout?: boolean | 'position' | 'size' | 'preserve-aspect'
}

export function TooltipContent({
  className,
  children,
  layout = 'preserve-aspect',
  ...props
}: TooltipContentProps) {
  return (
    <TooltipContentPrimitive
      className={cn(
        'z-[90] w-fit rounded-md border border-line-strong bg-surface-2 text-bone shadow-[0_10px_28px_-8px_rgb(0_0_0/0.8)]',
        className,
      )}
      {...props}
    >
      <motion.div className="overflow-hidden px-2.5 py-1.5 font-mono text-[11px] text-balance">
        <motion.div layout={layout}>{children}</motion.div>
      </motion.div>
      <TooltipArrowPrimitive
        className="size-2.5 fill-surface-2 data-[side='bottom']:translate-y-[1px] data-[side='left']:translate-x-[-1px] data-[side='right']:translate-x-[1px] data-[side='top']:translate-y-[-1px]"
        tipRadius={2}
      />
    </TooltipContentPrimitive>
  )
}

export type { ComponentProps }
