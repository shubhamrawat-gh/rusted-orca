import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CopyButton, CopyButtonIcon } from '@animate-ui/react/primitives/buttons/copy'
import {
  blur as motionBlur,
  transition as motionTransition,
  useTempoTransition,
} from '@animate-ui/react/utils/motion'
import { cn } from '../../lib/utils'
import { CheckIcon, CopyIcon } from '../animate-ui/icons'

const LABELS = { idle: 'Copy', copied: 'Copied' } as const

export function CodeCopyButton({
  content,
  label = 'Copy command',
  className,
  showText = false,
  onCopiedChange,
}: {
  content: string
  label?: string
  className?: string
  showText?: boolean
  onCopiedChange?: (copied: boolean) => void
}) {
  const [isCopied, setIsCopied] = useState(false)
  const swap = useTempoTransition(motionTransition.swap)

  return (
    <CopyButton
      content={content}
      delay={1800}
      onCopiedChange={(copied) => {
        setIsCopied(copied)
        onCopiedChange?.(copied)
      }}
      aria-label={label}
      className={cn(
        'inline-flex flex-none items-center justify-center gap-1.5 rounded-lg text-[12px] font-medium text-ash transition-colors duration-150 hover:bg-surface-2 hover:text-bone focus-visible:outline-2 focus-visible:outline-rust cursor-pointer',
        showText
          ? 'border border-line bg-surface-2 px-3 py-1.5 text-bone-dim'
          : 'size-8 p-0',
        className,
      )}
    >
      <CopyButtonIcon
        icon={<CopyIcon size={14} />}
        copiedIcon={<CheckIcon size={14} animate className="text-jade" />}
      />
      {showText ? (
        <span className="relative inline-grid place-items-center">
          {Object.values(LABELS).map((item) => (
            <span key={item} aria-hidden className="invisible [grid-area:1/1]">
              {item}
            </span>
          ))}
          <span className="[grid-area:1/1]">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={isCopied ? 'copied' : 'copy'}
                className="inline-block"
                initial={{ opacity: 0, filter: motionBlur.icon }}
                animate={{ opacity: 1, filter: 'blur(0px)', transition: swap }}
                exit={{ opacity: 0, filter: motionBlur.icon, transition: swap }}
              >
                {isCopied ? LABELS.copied : LABELS.idle}
              </motion.span>
            </AnimatePresence>
          </span>
        </span>
      ) : null}
    </CopyButton>
  )
}
