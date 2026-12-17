'use client'

import { motion, type Variants } from 'motion/react'
import {
  getVariants,
  IconWrapper,
  useAnimateIconContext,
  type IconProps,
} from '@animate-ui/react/icons'

type ArrowUpRightProps = IconProps<keyof typeof animations>

const animations = {
  default: {
    group: {
      initial: {
        x: 0,
        y: 0,
        transition: { ease: 'easeInOut', duration: 0.3 },
      },
      animate: {
        x: 2,
        y: -2,
        transition: { ease: 'easeInOut', duration: 0.3 },
      },
    },
    path1: {},
    path2: {},
  } satisfies Record<string, Variants>,
  'default-loop': {
    group: {
      initial: { x: 0, y: 0 },
      animate: {
        x: [0, 2, 0],
        y: [0, -2, 0],
        transition: { ease: 'easeInOut', duration: 0.6 },
      },
    },
    path1: {},
    path2: {},
  } satisfies Record<string, Variants>,
} as const

function IconComponent({ size = 16, ...props }: ArrowUpRightProps) {
  const { controls } = useAnimateIconContext()
  const variants = getVariants(animations)

  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <motion.g variants={variants.group} initial="initial" animate={controls}>
        <motion.path d="M7 7h10v10" variants={variants.path1} initial="initial" animate={controls} />
        <motion.path d="M7 17 17 7" variants={variants.path2} initial="initial" animate={controls} />
      </motion.g>
    </motion.svg>
  )
}

function ArrowUpRight(props: ArrowUpRightProps) {
  return <IconWrapper icon={IconComponent} {...props} />
}

export {
  animations,
  ArrowUpRight,
  ArrowUpRight as ArrowUpRightIcon,
  type ArrowUpRightProps,
  type ArrowUpRightProps as ArrowUpRightIconProps,
}
