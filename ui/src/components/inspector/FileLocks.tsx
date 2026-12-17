import React, { useState } from 'react';
import { ChevronDown, FilePenLine, LockKeyhole, LockKeyholeOpen, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { FileLock } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';
import { FileTypeIcon } from '../icons/KeelIcons';

export function useFileLock(path: string) {
  const foldCase = navigator.platform.startsWith('Win');
  return useAppStore(s => s.fileLocks.find(l => l.path === path ||
    (foldCase && l.path.toLowerCase() === path.toLowerCase())));
}

export function blocksEditor(lock: FileLock | undefined, wt: string | null) {
  return !!lock && (lock.session_id !== null || lock.worktree_id !== wt);
}

function OwnerMenu({ path, lock, close }: {
  path: string;
  lock?: FileLock;
  close: () => void;
}) {
  const worktree = useAppStore(s => s.activeWorktreeId);
  const branch = useAppStore(s => s.worktrees.find(w => w.id === lock?.worktree_id)?.branch);
  const sessions = useAppStore(s => s.sessions).filter(s =>
    s.worktree_id === worktree && s.agent_status !== 'exited' && s.exit_code == null
  );
  const [busy, setBusy] = useState(false);

  async function update(session: string | null) {
    if (!worktree || busy) return;
    setBusy(true);
    try {
      if (lock) await engineClient.releaseFileLock(worktree, lock.id);
      else await engineClient.acquireFileLock(worktree, path, session);
      close();
    } catch (error) {
      toast.error(String(error));
      void useAppStore.getState().refreshFileLocks();
    } finally {
      setBusy(false);
    }
  }

  const choice = 'flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left hover:bg-accent focus-visible:bg-accent disabled:opacity-50';
  return (
    <>
      <div className="flex items-center justify-between gap-2 px-2 pt-1">
        <strong className="font-semibold">{lock ? 'File locked' : 'Lock file for'}</strong>
        <Popover.Close aria-label="Close lock menu" className="cursor-pointer rounded p-1 hover:bg-accent"><X size={13} /></Popover.Close>
      </div>
      <div title={path} className="mb-1.5 truncate border-b border-border px-2 pb-2 font-mono text-[11px] text-muted-foreground">{path}</div>
      {lock ? (
        <div className="space-y-2 p-1.5">
          <div className="flex items-center gap-2">
            <LockKeyhole size={14} className="shrink-0 text-keel-accent" />
            <span className="truncate font-medium">{lock.owner}</span>
          </div>
          <p className="truncate text-muted-foreground">{branch} · {new Date(lock.acquired_ms).toLocaleTimeString()}</p>
          {blocksEditor(lock, worktree) && <p className="text-muted-foreground">Releasing lets others edit while this owner may still be working.</p>}
          <button disabled={busy} onClick={() => void update(null)}
            className="h-7 w-full cursor-pointer rounded-md border border-border font-medium hover:bg-accent disabled:opacity-50">
            {blocksEditor(lock, worktree) ? 'Release anyway' : 'Release lock'}
          </button>
        </div>
      ) : (
        <>
          <button disabled={busy} className={choice} onClick={() => void update(null)}>
            <FilePenLine size={15} />Keel editor
          </button>
          <div className="max-h-48 overflow-y-auto scrollbar-sleek">
            {sessions.map(s => (
              <button key={s.id} disabled={busy} className={choice} title={s.title} onClick={() => void update(s.id)}>
                <AgentPresetIcon presetId={s.agent_preset ?? 'shell'} size={15} />
                <span className="flex-1 truncate">{s.title}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{s.id.slice(0, 8)}</span>
              </button>
            ))}
          </div>
          <p className="px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            Applies across this project. Terminal locks release on exit.
          </p>
        </>
      )}
    </>
  );
}

export function FileLockButton({ path, mode = 'tree' }: { path: string; mode?: 'tree' | 'editor' | 'summary' }) {
  const lock = useFileLock(path);
  const wt = useAppStore(s => s.activeWorktreeId);
  const [open, setOpen] = useState(false);
  const compactOwner = lock?.owner.split(' · ')[0];
  const label = lock ? 'Locked by ' + lock.owner : 'Lock file';
  const Icon = lock ? LockKeyhole : LockKeyholeOpen;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button" title={label} aria-label={label + ' · ' + path}
          onClick={e => e.stopPropagation()}
          className={cn('inline-flex h-6 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md text-xs transition-[opacity,background-color,color] duration-150 hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring',
            mode === 'editor' ? 'max-w-44 px-2' : 'w-6',
            lock ? 'text-agent-question-text' : 'text-muted-foreground hover:text-foreground',
            mode === 'tree' && !lock && !open && 'can-hover:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
          )}>
          <Icon size={13} className="shrink-0" />
          {mode === 'editor' && <span className="truncate">{lock ? (blocksEditor(lock, wt) ? 'Read only · ' + compactOwner : 'Locked by you') : 'Lock'}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={5} collisionPadding={10} onClick={e => e.stopPropagation()}
          className="z-50 w-64 rounded-xl border border-menu-border bg-popover p-1.5 text-xs text-popover-foreground shadow-floating data-[state=open]:animate-in data-[state=open]:fade-in data-[state=open]:zoom-in-95 duration-150">
          <OwnerMenu path={path} lock={lock} close={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ProjectLocks() {
  const locks = useAppStore(s => s.fileLocks);
  const worktrees = useAppStore(s => s.worktrees);
  const openFile = useAppStore(s => s.openWorktreeFile);
  const [expanded, setExpanded] = useState(true);
  if (!locks.length) {
    return (
      <div className="flex items-center gap-2 border-b border-sidebar-border px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <LockKeyholeOpen size={14} className="shrink-0" />
        <span>Use the lock beside a file to reserve it for the editor or an agent.</span>
      </div>
    );
  }
  return (
    <section className="shrink-0 border-b border-sidebar-border">
      <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
        className="flex h-8 w-full cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium hover:bg-sidebar-accent">
        <ChevronDown size={13} className={cn('transition-transform', !expanded && '-rotate-90')} />
        Project locks
        <span aria-live="polite" className="rounded bg-keel-accent/10 px-1.5 text-[11px] tabular-nums text-agent-question-text">{locks.length}</span>
      </button>
      {expanded && <div className="max-h-[28vh] overflow-y-auto pb-1 scrollbar-sleek">
        {locks.map(lock => {
          const branch = worktrees.find(w => w.id === lock.worktree_id)?.branch;
          const agent = lock.session_id && lock.owner.split(' · ')[0];
          return (
            <div key={lock.id} className="flex items-center gap-1.5 px-2 py-1 pl-3 hover:bg-sidebar-accent">
              <button onClick={() => void openFile(lock.path)} title={lock.path}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left">
                {agent ? <AgentPresetIcon size={16} presetId={agent} /> :
                  <FileTypeIcon path={lock.path} className="size-4 shrink-0" />}
                <span className="min-w-0 text-xs">
                  <span className="block truncate font-medium">{lock.path}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{lock.owner} · {branch}</span>
                </span>
              </button>
              <FileLockButton mode="summary" path={lock.path} />
            </div>
          );
        })}
      </div>}
    </section>
  );
}
