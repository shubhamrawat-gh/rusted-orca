import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderTree,
  GitBranch,
  GitCommitHorizontal,
  ListCollapse,
  Minus,
  Plus,
  RefreshCw,
  Undo2
} from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { FileTreeEntry, GitChangeKind, GitFileChange } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { RightSidebarToggle } from '../chrome/WindowChrome';
import { FileLockButton, ProjectLocks, useFileLock, blocksEditor } from './FileLocks';
import { FileTypeIcon } from '../icons/KeelIcons';

function changeBadge(kind: GitChangeKind): { letter: string; color: string } {
  switch (kind) {
    case 'added':
      return { letter: 'A', color: 'text-[var(--git-decoration-added)]' };
    case 'deleted':
      return { letter: 'D', color: 'text-[var(--git-decoration-deleted)]' };
    case 'renamed':
      return { letter: 'R', color: 'text-[var(--git-decoration-renamed)]' };
    case 'copied':
      return { letter: 'C', color: 'text-[var(--git-decoration-copied)]' };
    case 'untracked':
      return { letter: 'U', color: 'text-[var(--git-decoration-untracked)]' };
    case 'conflicted':
      return { letter: '!', color: 'text-destructive' };
    default:
      return { letter: 'M', color: 'text-[var(--git-decoration-modified)]' };
  }
}

function splitName(relPath: string): { dir: string; file: string } {
  const idx = relPath.lastIndexOf('/');
  if (idx < 0) return { dir: '', file: relPath };
  return { dir: relPath.slice(0, idx), file: relPath.slice(idx + 1) };
}

function SourceControlPanel(): React.JSX.Element {
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const worktrees = useAppStore((s) => s.worktrees);
  const projects = useAppStore((s) => s.projects);
  const gitDetails = useAppStore((s) => s.gitDetails);
  const gitBusy = useAppStore((s) => s.gitBusy);
  const refreshGitDetails = useAppStore((s) => s.refreshGitDetails);
  const openFileDiff = useAppStore((s) => s.openFileDiff);
  const stageFile = useAppStore((s) => s.stageFile);
  const unstageFile = useAppStore((s) => s.unstageFile);
  const requestDiscardFile = useAppStore((s) => s.requestDiscardFile);
  const commitStaged = useAppStore((s) => s.commitStaged);

  const [commitMsg, setCommitMsg] = useState('');
  const [stagedOpen, setStagedOpen] = useState(true);
  const [unstagedOpen, setUnstagedOpen] = useState(true);

  if (!activeWorktreeId) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        Select a worktree to inspect git changes.
      </div>
    );
  }

  const activeWt = worktrees.find((w) => w.id === activeWorktreeId) ?? null;
  const activeProject = activeWt
    ? projects.find((p) => p.id === activeWt.project_id) ?? null
    : null;
  if (activeProject?.kind === 'folder' || activeWt?.branch === 'folder') {
    return (
      <div className="space-y-1.5 p-4 text-xs text-muted-foreground">
        <div className="font-medium text-foreground">Folder workspace</div>
        <p>
          This directory is not a Git repository. Browse files in the{' '}
          <span className="font-medium text-foreground">Files</span> tab or launch a terminal or
          agent inside it.
        </p>
      </div>
    );
  }

  const changes = gitDetails?.changes ?? [];
  const staged = changes.filter((c) => c.staged);
  const unstaged = changes.filter((c) => c.unstaged || c.kind === 'untracked');

  const handleCommit = () => {
    if (!commitMsg.trim() || staged.length === 0 || gitBusy) return;
    const msg = commitMsg;
    setCommitMsg('');
    void commitStaged(msg);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header scope strip */}
      <div className="flex h-[34px] shrink-0 items-center justify-between border-b border-sidebar-border px-3">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono">{gitDetails?.branch ?? 'main'}</span>
          {gitDetails && (gitDetails.ahead > 0 || gitDetails.behind > 0) ? (
            <span className="font-mono text-[10px] text-muted-foreground">
              {gitDetails.ahead > 0 ? `↑${gitDetails.ahead}` : ''}
              {gitDetails.behind > 0 ? `↓${gitDetails.behind}` : ''}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void refreshGitDetails()}
          disabled={gitBusy}
          title="Refresh git status"
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:opacity-40"
        >
          <RefreshCw className={cn('size-3.5', gitBusy && 'animate-spin')} />
        </button>
      </div>

      {/* Commit Composer */}
      <div className="border-b border-sidebar-border p-2.5">
        <textarea
          value={commitMsg}
          onChange={(e) => setCommitMsg(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleCommit();
            }
          }}
          rows={2}
          placeholder="Message (Ctrl+Enter to commit staged)"
          className="w-full resize-none rounded-md border border-input bg-background/60 px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-ring"
        />
        <button
          type="button"
          disabled={gitBusy || staged.length === 0 || !commitMsg.trim()}
          onClick={handleCommit}
          className="mt-1.5 flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <GitCommitHorizontal className="size-3.5" />
          Commit ({staged.length})
        </button>
      </div>

      {/* Change Lists */}
      <div className="min-h-0 flex-1 overflow-y-auto py-1 scrollbar-sleek">
        {changes.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">
            Working tree clean.
          </div>
        ) : (
          <>
            {staged.length > 0 ? (
              <div className="mb-2">
                <button
                  type="button"
                  onClick={() => setStagedOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between px-2.5 py-1 text-[11px] font-semibold tracking-wider text-foreground/70 uppercase hover:text-foreground"
                >
                  <span className="flex items-center gap-1">
                    {stagedOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                    Staged Changes
                  </span>
                  <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                    {staged.length}
                  </span>
                </button>
                {stagedOpen
                  ? staged.map((ch) => (
                      <ChangeRow
                        key={`staged-${ch.path}`}
                        change={ch}
                        staged
                        busy={gitBusy}
                        onOpen={() => void openFileDiff(ch, true)}
                        onAction={() => void unstageFile(ch.path)}
                      />
                    ))
                  : null}
              </div>
            ) : null}

            <div>
              <button
                type="button"
                onClick={() => setUnstagedOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between px-2.5 py-1 text-[11px] font-semibold tracking-wider text-foreground/70 uppercase hover:text-foreground"
              >
                <span className="flex items-center gap-1">
                  {unstagedOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                  Changes
                </span>
                <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                  {unstaged.length}
                </span>
              </button>
              {unstagedOpen
                ? unstaged.map((ch) => (
                    <ChangeRow
                      key={`unstaged-${ch.path}`}
                      change={ch}
                      staged={false}
                      busy={gitBusy}
                      onOpen={() => void openFileDiff(ch, false)}
                      onAction={() => void stageFile(ch.path)}
                      onDiscard={() => requestDiscardFile(ch)}
                    />
                  ))
                : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ChangeRow({
  change,
  staged,
  busy,
  onOpen,
  onAction,
  onDiscard
}: {
  change: GitFileChange;
  staged: boolean;
  busy: boolean;
  onOpen: () => void;
  onAction: () => void;
  onDiscard?: () => void;
}): React.JSX.Element {
  const { dir, file } = splitName(change.path);
  const badge = changeBadge(change.kind);
  const lock = useFileLock(change.path);
  const blocked = blocksEditor(lock, useAppStore(s => s.activeWorktreeId));
  return (
    <div
      onClick={onOpen}
      className="group relative flex cursor-pointer items-center gap-1.5 px-3 py-1 text-xs hover:bg-sidebar-accent"
    >
      <FileTypeIcon path={change.path} className="size-3.5 shrink-0" />
      <span className="truncate font-medium text-foreground">{file}</span>
      {dir ? <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{dir}</span> : <span className="flex-1" />}

      {lock && <span className="mr-6"><FileLockButton path={change.path} mode="summary" /></span>}
      <span className={cn('shrink-0 font-mono text-[10px] font-bold', badge.color)}>
        {badge.letter}
      </span>

      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-1.5 hidden items-center gap-1 rounded bg-sidebar-accent pl-1.5 group-hover:flex"
      >
        {onDiscard && !blocked ? (
          <button
            type="button"
            disabled={busy}
            title="Discard changes"
            onClick={onDiscard}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-destructive"
          >
            <Undo2 className="size-3" />
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          title={staged ? 'Unstage file' : 'Stage file'}
          onClick={onAction}
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
        >
          {staged ? <Minus className="size-3" /> : <Plus className="size-3" />}
        </button>
      </div>
    </div>
  );
}

function FileExplorerPanel(): React.JSX.Element {
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const refreshSignal = useAppStore((s) => s.fileTreeRefreshSignal);
  const openWorktreeFile = useAppStore((s) => s.openWorktreeFile);
  const activeFilePath = useAppStore((s) => s.activeFileDoc?.path ?? null);

  const [dirChildren, setDirChildren] = useState<Record<string, FileTreeEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const loadDir = async (relDir: string) => {
    if (!activeWorktreeId) return;
    try {
      const entries = await engineClient.listWorktreeDir(activeWorktreeId, relDir);
      if (useAppStore.getState().activeWorktreeId === activeWorktreeId) {
        setDirChildren((prev) => ({ ...prev, [relDir]: entries }));
      }
    } catch {
      // Ignore directory read failure
    }
  };

  useEffect(() => {
    void loadDir('');
    for (const dir of expanded) void loadDir(dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreeId, refreshSignal]);

  if (!activeWorktreeId) {
    return (
      <div className="p-4 text-xs text-muted-foreground">
        Select a worktree to browse files.
      </div>
    );
  }

  const toggleDir = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
      if (!dirChildren[path]) {
        void loadDir(path);
      }
    }
    setExpanded(next);
  };

  const renderNodes = (relDir: string, depth: number): React.ReactNode => {
    const list = dirChildren[relDir] ?? [];
    return list.map((entry) => {
      const isExp = expanded.has(entry.path);
      const isSelected = activeFilePath === entry.path;
      return (
        <React.Fragment key={entry.path}>
          <div
            draggable
            onDragStart={(ev) => {
              ev.dataTransfer.setData('application/x-keel-path', entry.abs_path);
              ev.dataTransfer.setData('text/plain', entry.abs_path);
            }}
            onClick={() => {
              if (entry.is_dir) toggleDir(entry.path);
              else void openWorktreeFile(entry.path);
            }}
            style={{ paddingLeft: `${depth * 16 + 8}px` }}
            className={cn(
              'group flex h-7 cursor-pointer items-center gap-1.5 pr-1.5 text-xs select-none transition-colors duration-100',
              isSelected
                ? 'bg-sidebar-accent font-medium text-foreground shadow-[inset_2px_0_var(--keel-accent)]'
                : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/70'
            )}
          >
            {entry.is_dir ? (
              isExp ? (
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
              )
            ) : (
              <span className="w-3 shrink-0" />
            )}
            <FileTypeIcon path={entry.path} isDir={entry.is_dir} isOpen={isExp} className="size-3.5 shrink-0" />
            <span className="flex-1 truncate">{entry.name}</span>
            {!entry.is_dir && <FileLockButton path={entry.path} />}
          </div>
          {entry.is_dir && isExp ? renderNodes(entry.path, depth + 1) : null}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ProjectLocks />
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-sidebar-border px-2.5">
        <span className="text-xs font-medium text-muted-foreground">Files</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setExpanded(new Set())}
            title="Collapse all folders"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <ListCollapse className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => { void loadDir(''); for (const dir of expanded) void loadDir(dir); }}
            title="Refresh explorer"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <RefreshCw className="size-3" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1 scrollbar-sleek">
        {renderNodes('', 0)}
      </div>
    </div>
  );
}

export function RightSidebar(): React.JSX.Element | null {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const rightSidebarWidth = useAppStore((s) => s.rightSidebarWidth);
  const setRightSidebarWidth = useAppStore((s) => s.setRightSidebarWidth);
  const inspectorTab = useAppStore((s) => s.inspectorTab);
  const setInspectorTab = useAppStore((s) => s.setInspectorTab);
  const activeWorktreeId = useAppStore(s => s.activeWorktreeId);
  const changesCount = useAppStore((s) => s.gitDetails?.changes.length ?? 0);

  const [draftWidth, setDraftWidth] = useState<number | null>(null);

  if (!rightSidebarOpen) return null;

  const startResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = rightSidebarWidth;
    let latest = startW;

    const onMove = (moveEv: PointerEvent) => {
      latest = Math.min(640, Math.max(220, Math.round(startW + (startX - moveEv.clientX))));
      setDraftWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraftWidth(null);
      setRightSidebarWidth(latest);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <aside
      data-keel-right-sidebar=""
      style={{ width: draftWidth ?? rightSidebarWidth, containerType: 'inline-size' }}
      className="relative flex h-full shrink-0 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
    >
      {/* 6px left resize seam */}
      <div
        onPointerDown={startResize}
        className="peer absolute -left-[3px] top-0 z-20 h-full w-[6px] cursor-col-resize"
      />
      <div className="pointer-events-none absolute -left-px top-0 z-20 h-full w-px bg-transparent transition-colors peer-hover:bg-ring/50" />

      {/* Top 36px activity bar aligned with tab strip + window controls clearance */}
      <div
        data-tauri-drag-region
        className="flex h-[var(--app-header-height)] min-h-[36px] shrink-0 items-center border-b border-border bg-sidebar pl-2"
      >
        <div className="inspector-tabs flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          <button
            type="button"
            aria-label="Changes"
            aria-pressed={inspectorTab === 'git'}
            title="Changes"
            onClick={() => setInspectorTab('git')}
            className={cn(
              'relative inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors',
              inspectorTab === 'git'
                ? 'bg-sidebar-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <GitBranch className="size-3" />
            <span>Changes</span>
            {changesCount > 0 ? (
              <span className="rounded-full bg-foreground/10 px-1 text-[10px] tabular-nums">
                {changesCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            aria-label="Files"
            aria-pressed={inspectorTab === 'files'}
            title="Files"
            onClick={() => setInspectorTab('files')}
            className={cn(
              'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors',
              inspectorTab === 'files'
                ? 'bg-sidebar-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <FolderTree className="size-3" />
            <span>Files</span>
          </button>
        </div>

        <RightSidebarToggle className="mr-1 shrink-0 px-1.5" />
        <div className="window-controls-titlebar-spacer" />
      </div>

      {inspectorTab === 'git' ? <SourceControlPanel /> : <FileExplorerPanel key={activeWorktreeId} />}
    </aside>
  );
}
