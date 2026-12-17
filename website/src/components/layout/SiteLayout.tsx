import { useState, type ReactNode } from 'react'
import { ScrollProgress, ScrollProgressProvider } from '@animate-ui/react/primitives/scroll-progress'
import { TooltipProvider } from '../animate-ui/tooltip'
import { Navbar } from './Navbar'
import { Footer } from './Footer'
import { CommandPalette } from './CommandPalette'
import { PageTransition } from './PageTransition'

export function SiteLayout({ children }: { children: ReactNode }) {
  const [paletteOpen, setPaletteOpen] = useState(false)

  return (
    <TooltipProvider openDelay={140}>
      <ScrollProgressProvider global>
        <div className="flex min-h-screen flex-col bg-void text-bone">
          <ScrollProgress
            mode="scaleX"
            aria-hidden="true"
            className="fixed inset-x-0 top-0 z-[70] h-[2px] origin-left bg-rust"
          />
          <Navbar />
          <main id="main" className="flex-1 pt-16">
            <PageTransition>{children}</PageTransition>
          </main>
          <Footer />
          <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
        </div>
      </ScrollProgressProvider>
    </TooltipProvider>
  )
}
