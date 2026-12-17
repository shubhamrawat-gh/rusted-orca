import { ArrowLeft } from 'lucide-react'
import { ActionLink } from '../components/ui/ActionButton'
import { RailSection } from '../components/ui/RailSection'

export function NotFoundPage() {
  return (
    <RailSection surface="recessed" borderTop={false} innerClassName="py-24 sm:py-32">
      <div className="mx-auto max-w-lg rounded-xl border border-line-strong bg-surface p-8 text-center shadow-sm">
        <div className="font-mono text-[12px] text-rust-ink">404 · route not found</div>
        <h1 className="display-lg mt-3 text-[28px] text-bone">This page does not exist</h1>
        <p className="mt-2.5 text-[14.5px] leading-relaxed text-ash">
          Use the navigation bar, press <kbd className="keycap">Ctrl+K</kbd> to jump anywhere, or
          return to the Keel overview.
        </p>
        <div className="mt-6 flex justify-center">
          <ActionLink to="/" variant="rust" className="h-10 px-4 text-[13.5px]">
            <ArrowLeft className="size-3.5" />
            <span>Back to overview</span>
          </ActionLink>
        </div>
      </div>
    </RailSection>
  )
}
