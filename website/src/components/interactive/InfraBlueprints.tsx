import { useState } from 'react'
import { motion } from 'motion/react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { scale as motionScale, spring, useTempoTransition } from '@animate-ui/react/utils/motion'
import { cn } from '../../lib/utils'

const LIFECYCLE_STEPS = [
  { id: 'idle', label: 'Idle', detail: 'Shell waiting at prompt' },
  { id: 'working', label: 'Working', detail: 'Agent running commands' },
  { id: 'needs-input', label: 'Needs you', detail: 'Waiting for [y/n] approval' },
  { id: 'done', label: 'Done', detail: 'Task finished · ready to review' },
] as const

export function InfraBlueprints() {
  const [lifecycleIdx, setLifecycleIdx] = useState<number>(2)
  const nodeSpring = useTempoTransition(spring.selection)

  return (
    <div className="mt-8 grid grid-cols-1 border-l border-t border-line md:grid-cols-2">
      {/* 1. One branch per agent */}
      <article className="min-w-0 border-b border-r border-line bg-void p-6 sm:p-7">
        <div
          className="h-[136px] font-mono text-[11px] text-ash"
          role="img"
          aria-label="Separate git worktree branches per running agent"
        >
          <div className="mb-4 flex h-[18px] items-center justify-between text-[10px] tracking-[0.04em] text-slate">
            <span>GIT WORKTREES</span>
            <span>NO CONFLICTS</span>
          </div>

          <div className="space-y-2 text-[11px]">
            <div className="flex items-center justify-between rounded border border-rust-border/70 bg-surface px-3 py-1.5">
              <span className="text-bone">feat/auth</span>
              <span className="text-rust-ink">claude · working</span>
            </div>
            <div className="flex items-center justify-between rounded border border-line bg-recessed px-3 py-1.5">
              <span className="text-bone-dim">fix/tests</span>
              <span className="text-jade">codex · passed</span>
            </div>
            <div className="flex items-center justify-between pt-1 text-[10px] text-slate">
              <span>shared .git history</span>
              <span>separate working directories</span>
            </div>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-[18px] font-medium tracking-[-0.02em] text-bone">
            One branch per agent
          </h3>
          <p className="mt-2 max-w-[46ch] text-[13.5px] leading-[1.6] text-ash">
            Every agent runs in its own linked git worktree so parallel edits, builds, and tests
            never overwrite each other.
          </p>
        </div>
      </article>

      {/* 2. Clear agent status */}
      <article className="min-w-0 border-b border-r border-line bg-void p-6 sm:p-7">
        <div className="h-[136px] font-mono text-[11px] text-ash">
          <div className="mb-4 flex h-[18px] items-center justify-between text-[10px] tracking-[0.04em] text-slate">
            <span>LIVE AGENT STATUS</span>
            <span>CLICK TO PREVIEW</span>
          </div>

          <div className="relative mt-4 flex justify-between px-1 pt-2">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-7 top-[14px] h-px bg-line-strong"
            />
            {LIFECYCLE_STEPS.map((step, idx) => {
              const active = lifecycleIdx === idx
              const passed = idx < lifecycleIdx
              return (
                <Button
                  key={step.id}
                  type="button"
                  hoverScale={1}
                  tapScale={motionScale.press}
                  onClick={() => setLifecycleIdx(idx)}
                  className="relative z-10 flex min-w-[58px] cursor-pointer flex-col items-center gap-3 text-center"
                >
                  <span className="relative flex size-3.5 items-center justify-center">
                    <span
                      className={cn(
                        'size-2.5 rounded-[3px] border transition-colors duration-150',
                        active
                          ? 'border-bone bg-bone'
                          : passed
                            ? 'border-jade bg-jade'
                            : 'border-line-strong bg-void',
                      )}
                    />
                    {active ? (
                      <motion.span
                        layoutId="keel-lifecycle-ring"
                        transition={nodeSpring}
                        className="absolute inset-0 -m-1 rounded-[5px] border border-bone/50"
                      />
                    ) : null}
                  </span>
                  <span
                    className={cn(
                      'text-[10.5px] transition-colors',
                      active ? 'text-bone font-medium' : 'text-slate hover:text-ash',
                    )}
                  >
                    {step.label}
                  </span>
                </Button>
              )
            })}
          </div>

          <div className="mt-5 flex items-center justify-between border-t border-line pt-2.5 text-[10.5px] text-slate">
            <span>{LIFECYCLE_STEPS[lifecycleIdx].label}</span>
            <span className="text-bone-dim">{LIFECYCLE_STEPS[lifecycleIdx].detail}</span>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-[18px] font-medium tracking-[-0.02em] text-bone">
            Instant status alerts
          </h3>
          <p className="mt-2 max-w-[46ch] text-[13.5px] leading-[1.6] text-ash">
            See right away when an agent starts working, asks for approval, or finishes a run.
          </p>
        </div>
      </article>

      {/* 3. Scriptable local CLI */}
      <article className="min-w-0 border-b border-r border-line bg-void p-6 sm:p-7">
        <div
          className="h-[136px] font-mono text-[11px] text-ash"
          role="img"
          aria-label="Keel CLI connecting over local named pipe or Unix socket"
        >
          <div className="mb-4 flex h-[18px] items-center justify-between text-[10px] tracking-[0.04em] text-slate">
            <span>LOCAL CLI CONTROL</span>
            <span>ZERO OPEN PORTS</span>
          </div>

          <div className="flex h-[40px] items-center">
            <span className="rounded-[4px] border border-rust-border/70 bg-surface px-2.5 py-1.5 text-[11px] text-rust-ink">
              win32
            </span>
            <span className="h-px min-w-[16px] max-w-10 flex-1 bg-rust-border/60" />
            <div className="flex h-9 min-w-0 flex-1 items-center justify-between gap-2 whitespace-nowrap rounded-[4px] border border-rust-border/60 bg-surface px-3 text-[11px] text-bone">
              <span className="truncate">\\.\pipe\keel</span>
              <span className="hidden text-[9px] text-rust-ink sm:inline">NAMED PIPE</span>
            </div>
          </div>

          <div className="mt-3 flex h-[40px] items-center">
            <span className="rounded-[4px] border border-line-strong bg-surface px-2.5 py-1.5 text-[11px] text-bone-dim">
              unix
            </span>
            <span className="h-px min-w-[16px] max-w-10 flex-1 bg-line-strong" />
            <div className="flex h-9 min-w-0 flex-1 items-center justify-between gap-2 whitespace-nowrap rounded-[4px] border border-line bg-recessed px-3 text-[11px] text-ash">
              <span className="truncate">$XDG_RUNTIME_DIR/keel.sock</span>
              <span className="hidden text-[9px] text-slate sm:inline">SOCKET</span>
            </div>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-[18px] font-medium tracking-[-0.02em] text-bone">
            Automate from your terminal
          </h3>
          <p className="mt-2 max-w-[46ch] text-[13.5px] leading-[1.6] text-ash">
            Drive the desktop workbench from scripts or peer agents using{' '}
            <code className="font-mono text-bone-dim">keel</code> over local OS pipes and sockets.
          </p>
        </div>
      </article>

      {/* 4. Built-in git diff & commit */}
      <article className="min-w-0 border-b border-r border-line bg-void p-6 sm:p-7">
        <div
          className="h-[136px] font-mono text-[11px] text-ash"
          role="img"
          aria-label="Staged and unstaged file changes ready to review and commit"
        >
          <div className="mb-3 flex h-[18px] items-center justify-between text-[10px] tracking-[0.04em] text-slate">
            <span>SOURCE CONTROL</span>
            <span>MAIN ↑1</span>
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between rounded border border-line bg-surface px-3 py-1.5">
              <span className="text-bone-dim">quick_open.rs</span>
              <span className="text-jade">staged · A</span>
            </div>
            <div className="flex items-center justify-between rounded border border-line bg-recessed px-3 py-1.5">
              <span className="text-bone-dim">App.tsx</span>
              <span className="text-amber">modified · M</span>
            </div>
            <div className="flex items-center justify-between pt-1 text-[10px] text-slate">
              <span>Stage files or individual hunks</span>
              <span>Ctrl+Enter to commit</span>
            </div>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-[18px] font-medium tracking-[-0.02em] text-bone">
            Review diffs without switching apps
          </h3>
          <p className="mt-2 max-w-[46ch] text-[13.5px] leading-[1.6] text-ash">
            Inspect changed files right beside your terminal panes, stage single hunks, and commit
            when an agent finishes.
          </p>
        </div>
      </article>
    </div>
  )
}
