import { useEffect, useRef, useState } from 'react'
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion'

type Options = {
  typeSpeed?: number
  startDelay?: number
  loop?: boolean
  pause?: number
}

/**
 * Types through a list of phrases. Reduced-motion users get the final phrase
 * immediately. Pauses when the tab is hidden to avoid background churn.
 */
export function useTypewriter(phrases: string[], options: Options = {}) {
  const { typeSpeed = 42, startDelay = 500, loop = true, pause = 2200 } = options
  const reduce = useShouldReduceMotion()
  const [text, setText] = useState(reduce ? (phrases.at(-1) ?? '') : '')
  const [phraseIndex, setPhraseIndex] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    if (reduce) {
      setText(phrases.at(-1) ?? '')
      return
    }
    if (document.hidden) return

    const phrase = phrases[phraseIndex % phrases.length] ?? ''

    if (!deleting && text === phrase) {
      if (!loop) return
      timer.current = window.setTimeout(() => setDeleting(true), pause)
      return () => {
        if (timer.current) window.clearTimeout(timer.current)
      }
    }

    if (deleting && text === '') {
      setDeleting(false)
      setPhraseIndex((index) => (index + 1) % phrases.length)
      return
    }

    const delay = deleting ? typeSpeed * 0.45 : typeSpeed
    timer.current = window.setTimeout(() => {
      setText((current) =>
        deleting ? phrase.slice(0, Math.max(0, current.length - 1)) : phrase.slice(0, current.length + 1),
      )
    }, text === '' && !deleting ? startDelay : delay)

    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [text, deleting, phraseIndex, phrases, typeSpeed, startDelay, loop, pause, reduce])

  return text
}
