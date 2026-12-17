import React, { useState } from 'react';
import { Columns2, Minus, Plus, Rows2, Undo2, X } from 'lucide-react';
import { cn } from '../../lib/cn';
import { blocksEditor, FileLockButton, useFileLock } from '../inspector/FileLocks';
import { useAppStore } from '../../store/useAppStore';
import type { DiffLine, FileDiff } from '../../lib/types';

interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

function toSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === 'context') {
      rows.push({ left: cur, right: cur });
      i += 1;
      continue;
    }
    if (cur.kind === 'delete') {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i].kind === 'delete') {
        dels.push(lines[i]);
        i += 1;
      }
      while (i < lines.length && lines[i].kind === 'add') {
        adds.push(lines[i]);
        i += 1;
      }
      const len = Math.max(dels.length, adds.length);
      for (let k = 0; k < len; k++) {
        rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
      }
      continue;
    }
    rows.push({ left: null, right: cur });
    i += 1;
  }
  return rows;
}

export function DiffViewer({
  diff,
  isUntracked,
  busy,
  onStageHunk,
  onUnstageHunk,
  onDiscardHunk,
  onStageFile,
  onUnstageFile,
  onClose
}: {
  diff: FileDiff;
  isUntracked: boolean;
  busy: boolean;
  onStageHunk: (patch: string) => Promise<void>;
  onUnstageHunk: (patch: string) => Promise<void>;
  onDiscardHunk: (patch: string) => Promise<void>;
  onStageFile: () => Promise<void>;
  onUnstageFile: () => Promise<void>;
  onClose: () => void;
}): React.JSX.Element {
  const [viewMode, setViewMode] = useState<'unified' | 'split'>('unified');
  const lock = useFileLock(diff.path);
  const blocked = blocksEditor(lock, useAppStore(s => s.activeWorktreeId));
  const [confirmDiscardPatch, setConfirmDiscardPatch] = useState<string | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--editor-surface)]">
      <header className="editor-header">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
              diff.staged
                ? 'bg-[var(--status-success-background)] text-[var(--status-success)]'
                : 'bg-amber-500/15 text-amber-500'
            )}
          >
            {diff.staged ? 'Staged' : isUntracked ? 'Untracked' : 'Unstaged'}
          </span>
          <span className="truncate font-mono text-xs text-foreground">{diff.path}</span>
          {lock && <FileLockButton path={diff.path} mode="summary" />}
          {diff.old_path ? (
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              from {diff.old_path}
            </span>
          ) : null}
          {diff.truncated ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-500">
              Truncated
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="inline-flex h-[24px] items-center rounded-md border border-border bg-muted/50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              title="Unified diff"
              className={cn(
                'inline-flex h-full cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium',
                viewMode === 'unified'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Rows2 className="size-3" />
              Inline
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              title="Side by side diff"
              className={cn(
                'inline-flex h-full cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-medium',
                viewMode === 'split'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Columns2 className="size-3" />
              Split
            </button>
          </div>

          {diff.staged ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onUnstageFile()}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2 text-xs font-medium hover:bg-accent disabled:opacity-45"
            >
              <Minus className="size-3" />
              Unstage File
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onStageFile()}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2 text-xs font-medium hover:bg-accent disabled:opacity-45"
            >
              <Plus className="size-3" />
              Stage File
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
            Terminals
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs scrollbar-sleek">
        {diff.is_binary ? (
          <div className="py-12 text-center text-muted-foreground">
            Binary file changed — textual diff unavailable.
          </div>
        ) : diff.hunks.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">No textual changes in this scope.</div>
        ) : (
          <div className="space-y-4">
            {diff.hunks.map((hunk, hIdx) => (
              <div key={`${hunk.header}-${hIdx}`} className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <span className="truncate">{hunk.header}</span>
                  {!isUntracked ? (
                    <div className="flex shrink-0 items-center gap-1">
                      {diff.staged ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onUnstageHunk(hunk.patch)}
                          className="cursor-pointer rounded border border-border bg-background/70 px-2 py-0.5 text-[11px] text-foreground hover:bg-accent"
                        >
                          Unstage Hunk
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onStageHunk(hunk.patch)}
                            className="cursor-pointer rounded border border-border bg-background/70 px-2 py-0.5 text-[11px] text-foreground hover:bg-accent"
                          >
                            Stage Hunk
                          </button>
                          {blocked ? (
                            <span className="text-[11px] text-agent-question-text">Locked by {lock?.owner}</span>
                          ) : confirmDiscardPatch === hunk.patch ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setConfirmDiscardPatch(null);
                                void onDiscardHunk(hunk.patch);
                              }}
                              className="cursor-pointer rounded bg-destructive px-2 py-0.5 text-[11px] font-medium text-destructive-foreground"
                            >
                              Confirm Discard
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmDiscardPatch(hunk.patch)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-border bg-background/70 px-2 py-0.5 text-[11px] text-destructive hover:bg-destructive/15"
                            >
                              <Undo2 className="size-3" />
                              Discard
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>

                {viewMode === 'unified' ? (
                  <div className="divide-y divide-border/20">
                    {hunk.lines.map((line, idx) => (
                      <div
                        key={idx}
                        style={{
                          backgroundColor:
                            line.kind === 'add'
                              ? 'var(--diff-added-background)'
                              : line.kind === 'delete'
                                ? 'var(--diff-removed-background)'
                                : undefined
                        }}
                        className="flex items-stretch leading-5"
                      >
                        <span className="w-11 shrink-0 select-none px-2 text-right text-[11px] text-muted-foreground/70 tabular-nums">
                          {line.old_line ?? ''}
                        </span>
                        <span className="w-11 shrink-0 select-none border-r border-border/50 px-2 text-right text-[11px] text-muted-foreground/70 tabular-nums">
                          {line.new_line ?? ''}
                        </span>
                        <span
                          className="w-5 shrink-0 select-none text-center font-semibold"
                          style={{
                            color:
                              line.kind === 'add'
                                ? 'var(--diff-added)'
                                : line.kind === 'delete'
                                  ? 'var(--diff-removed)'
                                  : 'transparent'
                          }}
                        >
                          {line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : ' '}
                        </span>
                        <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all pr-3 font-mono text-foreground">
                          {line.text}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-border/20">
                    {toSplitRows(hunk.lines).map((row, idx) => (
                      <div key={idx} className="grid grid-cols-2 divide-x divide-border/60 leading-5">
                        <div
                          style={{
                            backgroundColor: row.left?.kind === 'delete' ? 'var(--diff-removed-background)' : undefined
                          }}
                          className="flex min-w-0 items-stretch"
                        >
                          <span className="w-10 shrink-0 select-none px-1.5 text-right text-[11px] text-muted-foreground/70 tabular-nums">
                            {row.left?.old_line ?? ''}
                          </span>
                          <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2 font-mono text-foreground">
                            {row.left?.text ?? ''}
                          </pre>
                        </div>
                        <div
                          style={{
                            backgroundColor: row.right?.kind === 'add' ? 'var(--diff-added-background)' : undefined
                          }}
                          className="flex min-w-0 items-stretch"
                        >
                          <span className="w-10 shrink-0 select-none px-1.5 text-right text-[11px] text-muted-foreground/70 tabular-nums">
                            {row.right?.new_line ?? ''}
                          </span>
                          <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all px-2 font-mono text-foreground">
                            {row.right?.text ?? ''}
                          </pre>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
