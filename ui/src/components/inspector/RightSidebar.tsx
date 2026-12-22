import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Workflow, Files, LockKeyhole, Search, ListFilter,
  GitBranch,
  GitCommitHorizontal,
  ListCollapse,
  Minus,
  Plus,
  RefreshCw,
  Undo2
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { FileTreeEntry, GitChangeKind, GitFileChange } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { RightSidebarToggle } from '../chrome/WindowChrome';
import { FileLockButton, ProjectLocks, useFileLock, blocksEditor } from './FileLocks';
import { FileTypeIcon } from '../icons/KeelIcons';

const ProjectHub = React.lazy(() => import('./ProjectHub'));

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

  const tree = useAppStore(s => s.worktrees.find(w => w.id === activeWorktreeId));
  const project = useAppStore(s => s.projects.find(p => p.id === tree?.project_id));
  const changes = useAppStore(s => s.gitDetails?.changes);
  const decorations = React.useMemo(() => {
    const badges = new Map<string, ReturnType<typeof changeBadge>>();
    for (const change of changes ?? []) {
      const parts = change.path.replaceAll('\\', '/').split('/');
      while (parts.length) {
        const path = parts.join('/');
        const badge = changeBadge(change.kind);
        badges.set(path, badges.has(path) && badges.get(path)?.letter !== badge.letter ? changeBadge('modified') : badge);
        parts.pop();
      }
    }
    return badges;
  }, [changes]);
  const [mode, setMode] = useState<'Names' | 'Contents'>('Names');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<[string, number, string][]>([]);
  const [status, setStatus] = useState('');
  const search = query.trim();
  useEffect(() => {
    setResults([]);
    setStatus('');
    if (!activeWorktreeId || !search) return;
    if (mode === 'Contents' && search.length < 2) {
      setStatus('Enter at least two characters');
      return;
    }
    let cancelled = false;
    setStatus('Searching…');
    const timer = setTimeout(async () => {
      try {
        let rows: [string, number, string][];
        let limited: boolean;
        if (mode === 'Names') {
          const found = await engineClient.searchWorktreeFiles(activeWorktreeId, search, 100);
          rows = found.matches.map(m => [m.path, found.target.line ?? 0, '']);
          limited = found.total_matches > rows.length;
        } else {
          [rows, limited] = await invoke('search_contents', { worktreeId: activeWorktreeId, query: search });
        }
        if (!cancelled) {
          setResults(rows);
          setStatus(limited ? 'Partial results · search limit reached' : rows.length ? '' : 'No matches');
        }
      } catch (e) {
        if (!cancelled) setStatus(String(e));
      }
    }, mode === 'Names' ? 120 : 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, mode, activeWorktreeId, refreshSignal]);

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
      const badge = decorations.get(entry.path.replaceAll('\\', '/'));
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
            <span className={cn("flex-1 truncate", badge?.color)}>{entry.name}</span>
            {badge && <span className={cn('text-[10px] font-semibold', badge.color)}>{badge.letter}</span>}
            {!entry.is_dir && <FileLockButton path={entry.path} />}
          </div>
          {entry.is_dir && isExp ? renderNodes(entry.path, depth + 1) : null}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-sidebar-border px-2.5">
        <span className="min-w-0 truncate text-xs font-medium" title={tree?.path}>{project?.name ?? tree?.label}</span>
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

      <div className="space-y-2 border-b border-sidebar-border p-2.5">
        <div className="grid grid-cols-2 rounded-lg bg-foreground/[.035] p-0.5 text-xs">
          {(['Names', 'Contents'] as const).map(m => <button key={m} aria-pressed={mode === m}
            onClick={() => setMode(m)} className="cursor-pointer rounded-md py-1 text-muted-foreground hover:text-foreground aria-pressed:bg-sidebar-accent aria-pressed:font-medium aria-pressed:text-foreground">{m}</button>)}
        </div>
        <label className="flex items-center gap-1.5 rounded-lg border border-input bg-foreground/[.035] px-2 focus-within:border-ring">
          <ListFilter className="size-3.5 text-muted-foreground" />
          <input type="search" className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none" placeholder={mode === 'Names' ? 'Find files' : 'Search contents'}
            value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }} />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1 scrollbar-sleek">
        {search ? <>
          {status && <p role="status" className="p-2 text-xs text-muted-foreground">{status}</p>}
          {results.map(([path, line, snippet]) => <button key={path + ':' + line} title={path}
            onClick={() => void openWorktreeFile(path, line || null)}
            className="block w-full cursor-pointer truncate px-3 py-1.5 text-left text-xs hover:bg-sidebar-accent">
            {path}{line ? ':' + line : ''}
            {snippet && <span className="block truncate text-muted-foreground">{snippet}</span>}
          </button>)}
        </> : renderNodes('', 0)}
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

      <div data-tauri-drag-region className="flex h-[var(--app-header-height)] min-h-[36px] shrink-0 items-center justify-end border-b border-border">
        <RightSidebarToggle className="mr-1 shrink-0 px-1.5" />
        <div className="window-controls-titlebar-spacer" />
      </div>
      <div className="flex h-10 shrink-0 items-stretch gap-1 border-b border-sidebar-border px-2">
        {([['files', 'Files', Files], ['quick', 'Quick open', Search], ['git', 'Changes', GitBranch], ['locks', 'File locks', LockKeyhole], ['hub', 'Orchestration', Workflow]] as const)
          .map(([key, label, Icon]) => <button key={key} aria-label={label} title={label}
            aria-pressed={key === 'quick' ? undefined : inspectorTab === key}
            onClick={() => key === 'quick' ? useAppStore.getState().openModal('quick-open') : setInspectorTab(key)}
            className="relative flex min-w-8 cursor-pointer items-center justify-center gap-1 border-b-2 border-transparent px-1 text-muted-foreground hover:text-foreground aria-pressed:border-foreground/75 aria-pressed:text-foreground">
            <Icon className="size-4" />
            {key === 'git' && changesCount > 0 && <span className="text-[10px] tabular-nums">{changesCount}</span>}
          </button>)}
      </div>
      {inspectorTab === 'hub' ? <React.Suspense fallback={null}>{activeWorktreeId
        ? <ProjectHub key={activeWorktreeId} wt={activeWorktreeId} />
        : <p className="p-3 text-xs">Select a project first.</p>}</React.Suspense> : inspectorTab === 'locks' ? <ProjectLocks /> : inspectorTab === 'git' ? <SourceControlPanel /> : <FileExplorerPanel key={activeWorktreeId} />}
    </aside>
  );
}
