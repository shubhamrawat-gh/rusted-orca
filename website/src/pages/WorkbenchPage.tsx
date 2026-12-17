import { useMemo, useState } from 'react'
import {
  Tabs,
  TabsContent,
  TabsContents,
  TabsHighlight,
  TabsHighlightItem,
  TabsList,
  TabsTrigger,
} from '@animate-ui/react/primitives/tabs'
import { spring } from '@animate-ui/react/utils/motion'
import { FileCode2, FolderTree, GitCommitHorizontal, Keyboard, Moon, Search, Sun } from 'lucide-react'
import { SHORTCUTS } from '../data/site'
import { assetUrl } from '../lib/assets'
import { cn } from '../lib/utils'
import { ArrowRightIcon } from '../components/animate-ui/icons'
import { SectionIntro } from '../components/ui/SectionIntro'
import { ActionLink } from '../components/ui/ActionButton'
import { RailSection } from '../components/ui/RailSection'
import { HeroWorkbench } from '../components/interactive/HeroWorkbench'
import { WorkspaceSplitDemo } from '../components/interactive/WorkspaceSplitDemo'

export function WorkbenchPage() {
  const [query, setQuery] = useState('')
  const [shotTheme, setShotTheme] = useState<'dark' | 'light'>('dark')

  const filteredShortcuts = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return SHORTCUTS
    return SHORTCUTS.filter(
      (s) =>
        s.action.toLowerCase().includes(q) ||
        s.binding.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q),
    )
  }, [query])

  return (
    <div>
      <RailSection surface="recessed" borderTop={false} innerClassName="py-14 sm:py-16">
        <SectionIntro
          as="h1"
          title="The Workbench"
          description="Isolated git worktrees, binary terminal splits, on-demand CodeMirror 6 editing, and filesystem-triggered diffs backed by a Rust engine."
          right={
            <ActionLink to="/benchmarks" variant="outline" className="h-10 px-4 text-[13.5px]">
              <span>Measured benchmarks</span>
              <ArrowRightIcon size={14} />
            </ActionLink>
          }
          className="border-b-0 pb-0"
        />
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h2 className="display-md text-[22px] text-bone">Binary split &amp; WebGL lifecycle</h2>
            <p className="mt-1 text-[14px] text-ash">
              WebGL contexts mount strictly on visible terminal panes. Hidden worktrees hibernate in
              Rust at 60.0 KiB per terminal.
            </p>
          </div>
          <span className="font-mono text-[11.5px] text-slate">click any pane to focus</span>
        </div>
        <WorkspaceSplitDemo />

        <div className="mt-12">
          <div className="mb-4 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <h2 className="display-md text-[22px] text-bone">Interactive worktree preview</h2>
              <p className="mt-1 text-[14px] text-ash">
                Switch active worktrees and inspect changed files across concurrent branches.
              </p>
            </div>
            <span className="font-mono text-[11.5px] text-slate">click any branch row</span>
          </div>
          <div className="overflow-hidden rounded-[20px] border border-line-strong bg-surface p-3 sm:p-5">
            <HeroWorkbench />
          </div>
        </div>

        <div className="mt-12 grid grid-cols-1 divide-y divide-line overflow-hidden rounded-2xl border border-line-strong bg-surface md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="p-6">
            <FolderTree className="size-4 text-rust-ink" />
            <h3 className="mt-3 text-[16px] font-medium text-bone">Recent-first SQLite WAL registry</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ash">
              Registered repositories, natural-ordered worktrees, ahead/behind counts, and split
              layout trees persist locally in bundled SQLite WAL mode.
            </p>
          </div>
          <div className="p-6">
            <GitCommitHorizontal className="size-4 text-rust-ink" />
            <h3 className="mt-3 text-[16px] font-medium text-bone">Zero-polling Git &amp; Hunk review</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ash">
              Event-driven <code className="font-mono text-bone-dim">notify</code> filesystem watching
              (250 ms debounce) feeds bounded unified/split diffs and hunk-level stage, unstage, and
              discard mutations.
            </p>
          </div>
          <div className="p-6">
            <FileCode2 className="size-4 text-rust-ink" />
            <h3 className="mt-3 text-[16px] font-medium text-bone">Lazy CodeMirror 6 &amp; Quick Open</h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-ash">
              Files open on demand with <code className="font-mono text-bone-dim">Mod+P</code>{' '}
              (<code className="font-mono text-bone-dim">path:line:col</code>) ranked inside Rust,
              keeping initial desktop JavaScript small.
            </p>
          </div>
        </div>
      </RailSection>

      <RailSection surface="recessed" innerClassName="py-12 sm:py-16">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <div className="flex items-center gap-2 text-bone">
              <Keyboard className="size-4 text-rust-ink" />
              <h2 className="display-md text-[22px]">Keyboard shortcuts</h2>
            </div>
            <p className="mt-1 text-[14px] text-ash">
              <code className="font-mono text-bone-dim">Mod</code> maps to Ctrl on Windows/Linux
              and Cmd on macOS. Customize via <code className="font-mono text-bone-dim">config.toml</code>.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter shortcuts..."
              aria-label="Filter keyboard shortcuts"
              className="h-9 w-full rounded-md border border-line-strong bg-surface pl-8 pr-3 font-mono text-[12px] text-bone outline-none placeholder:text-slate focus:border-rust"
            />
          </div>
        </div>

        <div className="mt-5 overflow-x-auto rounded-xl border border-line-strong bg-surface">
          <table className="w-full min-w-[540px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-recessed font-mono text-[11px] text-slate">
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Default binding</th>
                <th className="px-4 py-3 font-medium">Config key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredShortcuts.map((shortcut) => (
                <tr key={shortcut.action} className="hover:bg-surface-2/50">
                  <td className="px-4 py-2.5 text-bone-dim">{shortcut.action}</td>
                  <td className="px-4 py-2.5 font-mono text-[11.5px] text-slate">{shortcut.group}</td>
                  <td className="px-4 py-2.5">
                    <kbd className="rounded border border-line-strong bg-recessed px-2 py-0.5 font-mono text-[11.5px] text-bone">
                      {shortcut.binding}
                    </kbd>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11.5px] text-ash">{shortcut.key}</td>
                </tr>
              ))}
              {filteredShortcuts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center font-mono text-[12px] text-slate">
                    No shortcuts match &quot;{query}&quot;.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </RailSection>

      <RailSection surface="void" innerClassName="py-12 sm:py-16">
        <Tabs value={shotTheme} onValueChange={(v) => setShotTheme(v as 'dark' | 'light')}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="display-md text-[22px] text-bone">Dark &amp; light desktop tokens</h2>
            <TabsHighlight
              transition={spring.selection}
              className="inset-0 rounded-md border border-line-strong bg-surface-2 shadow-sm"
            >
              <TabsList className="inline-flex rounded-xl border border-line bg-surface p-1">
                {(['dark', 'light'] as const).map((theme) => (
                  <TabsHighlightItem key={theme} value={theme}>
                    <TabsTrigger
                      value={theme}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11.5px] transition-colors duration-150 cursor-pointer',
                        shotTheme === theme ? 'text-bone' : 'text-ash hover:text-bone-dim',
                      )}
                    >
                      {theme === 'dark' ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
                      {theme}
                    </TabsTrigger>
                  </TabsHighlightItem>
                ))}
              </TabsList>
            </TabsHighlight>
          </div>

          <div className="mt-5 overflow-hidden rounded-xl border border-line-strong bg-recessed">
            <TabsContents>
              {(['dark', 'light'] as const).map((theme) => (
                <TabsContent key={theme} value={theme}>
                  <img
                    src={assetUrl(
                      theme === 'dark'
                        ? 'screenshots/keel-live-workspace.webp'
                        : 'workspace-light.png',
                    )}
                    alt={`Keel workbench in ${theme} theme`}
                    width={theme === 'dark' ? 2874 : 1280}
                    height={theme === 'dark' ? 1478 : 800}
                    decoding="async"
                    className="block h-auto w-full"
                    loading="lazy"
                  />
                </TabsContent>
              ))}
            </TabsContents>
          </div>
        </Tabs>
      </RailSection>
    </div>
  )
}
