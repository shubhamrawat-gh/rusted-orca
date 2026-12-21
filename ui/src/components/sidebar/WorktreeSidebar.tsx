import React, { useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../../engine/client';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ChevronDown,
  CircleHelp,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  Files,
  LocateFixed,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Zap
} from 'lucide-react';
import { ContextMenu, DropdownMenu, Popover } from 'radix-ui';
import { cn } from '../../lib/cn';
import type { AgentStatus, ProjectInfo, TerminalSessionInfo, WorktreeInfo } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { sessionAgent } from '../../lib/sessionAgent';
import { TitlebarLeftControls } from '../chrome/WindowChrome';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';
import { AgentStatusGlyph, ShortcutKeyCombo } from '../icons/KeelIcons';

type FlatRow =
  | { kind: 'project'; project: ProjectInfo; worktreeCount: number; collapsed: boolean }
  | { kind: 'worktree'; worktree: WorktreeInfo; project: ProjectInfo };

function dominantStatus(wtSessions: TerminalSessionInfo[]): AgentStatus | null {
  if (wtSessions.length === 0) return null;
  const order: AgentStatus[] = ['needs-input', 'working', 'done', 'idle', 'exited'];
  for (const st of order) {
    if (wtSessions.some((s) => s.agent_status === st)) return st;
  }
  return null;
}

const SESSION_BADGE_RANK: Record<AgentStatus, number> = {
  'needs-input': 0,
  working: 1,
  done: 2,
  idle: 3,
  exited: 4
};

function orderSessionsForLogos(wtSessions: TerminalSessionInfo[]): TerminalSessionInfo[] {
  return [...wtSessions].sort((a, b) => {
    const aAgent = sessionAgent(a) ? 0 : 1;
    const bAgent = sessionAgent(b) ? 0 : 1;
    if (aAgent !== bAgent) return aAgent - bAgent;
    return (SESSION_BADGE_RANK[a.agent_status] ?? 9) - (SESSION_BADGE_RANK[b.agent_status] ?? 9);
  });
}

export function WorktreeSidebar(): React.JSX.Element | null {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const projects = useAppStore((s) => s.projects);
  const worktrees = useAppStore((s) => s.worktrees);
  const sessions = useAppStore((s) => s.sessions);
  const chats = useAppStore(s => s.chats);
  const presets = useAppStore((s) => s.presets);
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const unreadWorktreeIds = useAppStore((s) => s.unreadWorktreeIds);
  const collapsedProjectIds = useAppStore((s) => s.collapsedProjectIds);
  const renamingWorktreeId = useAppStore((s) => s.renamingWorktreeId);
  const keybindings = useAppStore((s) => s.config.keybindings);

  const selectWorktree = useAppStore((s) => s.selectWorktree);
  const toggleProjectCollapsed = useAppStore((s) => s.toggleProjectCollapsed);
  const addProjectFromPicker = useAppStore((s) => s.addProjectFromPicker);
  const removeProject = useAppStore((s) => s.removeProject);
  const openModal = useAppStore((s) => s.openModal);
  const openSettings = useAppStore((s) => s.openSettings);
  const triggerAgentPreset = useAppStore((s) => s.triggerAgentPreset);
  const jumpToSession = useAppStore((s) => s.jumpToSession);
  const spawnNewTab = useAppStore((s) => s.spawnNewTab);
  const renameWorktree = useAppStore((s) => s.renameWorktree);
  const setRenamingWorktreeId = useAppStore((s) => s.setRenamingWorktreeId);
  const deleteWorktree = useAppStore((s) => s.deleteWorktree);
  const refreshGitDetails = useAppStore((s) => s.refreshGitDetails);

  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;
  const activeIsFolderProject = activeProject?.kind === 'folder';
  const hasGitProject = projects.some((p) => p.kind !== 'folder');

  const [renameDraft, setRenameDraft] = useState('');
  const [filterDirtyOnly, setFilterDirtyOnly] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const sessionsByWorktree = useMemo(() => {
    const map = new Map<string, TerminalSessionInfo[]>();
    for (const s of sessions) {
      const list = map.get(s.worktree_id) ?? [];
      list.push(s);
      map.set(s.worktree_id, list);
    }
    return map;
  }, [sessions]);

  const rows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    for (const project of projects) {
      const projWts = worktrees.filter(
        (w) => w.project_id === project.id && (!filterDirtyOnly || w.status.dirty)
      );
      const collapsed = collapsedProjectIds.has(project.id);
      out.push({ kind: 'project', project, worktreeCount: projWts.length, collapsed });
      if (!collapsed) {
        for (const wt of projWts) {
          out.push({ kind: 'worktree', worktree: wt, project });
        }
      }
    }
    return out;
  }, [projects, worktrees, collapsedProjectIds, filterDirtyOnly]);

  // Only ask Rust when the shape or selection changes, never for activity ticks.
  const menuKey = useMemo(() => {
    const groups: [number, number | null][] = [];
    for (const row of rows) {
      if (row.kind === 'project') groups.push([0, null]);
      else {
        const group = groups[groups.length - 1];
        if (row.worktree.id === activeWorktreeId) group[1] = group[0];
        group[0]++;
      }
    }
    return JSON.stringify(groups);
  }, [rows, activeWorktreeId]);
  type Lines = [string, string, number | null];
  const [lines, setLines] = useState<Lines | null>(null);
  React.useEffect(() => {
    if (!isTauriRuntime()) return;
    let live = true;
    void invoke<Lines>('branch_menu_layout', { groups: JSON.parse(menuKey) })
      .then(value => { if (live) setLines(value); })
      .catch(() => { if (live) setLines(null); });
    return () => { live = false; };
  }, [menuKey]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getItemKey: idx => {
      const row = rows[idx];
      return row.kind === 'project' ? 'project-' + row.project.id : row.worktree.id;
    },
    getScrollElement: () => scrollRef.current,
    estimateSize: (idx) => (rows[idx]?.kind === 'project' ? 40 : 51),
    overscan: 10
  });

  if (!sidebarOpen) {
    return null;
  }

  const startResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = sidebarWidth;
    setIsResizing(true);
    let latest = startW;

    const onMove = (moveEv: PointerEvent) => {
      latest = Math.min(500, Math.max(220, Math.round(startW + (moveEv.clientX - startX))));
      setDraftWidth(latest);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setIsResizing(false);
      setDraftWidth(null);
      setSidebarWidth(latest);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const scrollToActive = () => {
    const idx = rows.findIndex((r) => r.kind === 'worktree' && r.worktree.id === activeWorktreeId);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: 'center' });
    }
  };

  const displayWidth = draftWidth ?? sidebarWidth;

  return (
    <aside
      data-keel-sidebar=""
      style={{ width: displayWidth }}
      className={cn(
        'relative flex h-full shrink-0 flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar text-worktree-sidebar-foreground select-none',
        isResizing && 'transition-none'
      )}
    >
      {/* Project navigation */}
      <TitlebarLeftControls />

      {/* Search trigger */}
      <div className="px-3 pt-2.5 pb-2">
        <button
          type="button"
          onClick={() => openModal('command-palette')}
          className="group flex w-full cursor-pointer items-center h-8 gap-2 rounded-lg border border-worktree-sidebar-section-divider bg-worktree-sidebar-foreground/[0.035] px-2.5 text-left text-[13px] text-worktree-sidebar-foreground/65 transition-colors hover:bg-worktree-sidebar-foreground/9 hover:text-worktree-sidebar-foreground"
        >
          <Search className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <span className="flex-1 truncate">Search</span>
          <span className="pointer-events-none inline-flex shrink-0 items-center rounded border border-worktree-sidebar-section-divider px-1 py-0.5">
            <ShortcutKeyCombo
              spec={keybindings.command_palette}
              keyCapClassName="border-none bg-transparent px-0.5 text-[11px] text-worktree-sidebar-foreground/75"
            />
          </span>
        </button>
      </div>

      {/* Section header */}
      <div className="flex h-10 shrink-0 items-center justify-between px-3.5">
        <button
          type="button"
          onClick={() => setFilterDirtyOnly((v) => !v)}
          className={cn(
            'cursor-pointer text-[12px] font-medium text-muted-foreground hover:text-foreground',
            filterDirtyOnly && 'text-foreground'
          )}
          title={filterDirtyOnly ? 'Showing modified worktrees only (click to clear)' : 'Projects'}
        >
          Projects {filterDirtyOnly ? '(dirty)' : ''}
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground"
            aria-label="Add project"
            title="Add folder or Git repository"
            onClick={() => void addProjectFromPicker()}
          >
            <FolderPlus className="size-[18px]" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground disabled:opacity-40"
            aria-label="New worktree"
            title={
              activeIsFolderProject
                ? 'New worktree requires a Git repository'
                : 'New worktree (Ctrl+N)'
            }
            disabled={projects.length === 0 || activeIsFolderProject}
            onClick={() => openModal('create-worktree')}
          >
            <Plus className="size-[18px]" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Virtualized Project & Worktree list */}
      <div
        ref={scrollRef}
        className="worktree-sidebar-scrollbar min-h-0 flex-1 overflow-y-auto pl-2 pr-0.5 pb-2"
      >
        {projects.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            <p className="mb-2">No repositories added.</p>
            <button
              type="button"
              onClick={() => void addProjectFromPicker()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-worktree-sidebar-border bg-worktree-sidebar-foreground/6 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-worktree-sidebar-accent"
            >
              <FolderPlus className="size-3.5" />
              Add project
            </button>
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative'
            }}
          >
            {lines && <svg aria-hidden="true" className="branch-lines" width="33" height={virtualizer.getTotalSize()}
              fill="none" strokeWidth="1.5" strokeLinecap="round">
              <path d={lines[0]} stroke="currentColor" />
              {lines[1] && <path key={lines[1]} className="branch-reach" d={lines[1]} pathLength="1" />}
              <rect x="0" y="0" width="2.5" height="16" rx="1.25" fill="var(--keel-accent)"
                style={{ opacity: lines[2] === null ? 0 : 1, transform: 'translateY(' + (lines[2] ?? 0) + 'px)' }} />
            </svg>}
            {virtualizer.getVirtualItems().map((vRow) => {
              const row = rows[vRow.index];
              if (!row) return null;

              if (row.kind === 'project') {
                const branches = row.collapsed ? worktrees.filter(w => w.project_id === row.project.id) : [];
                const status = dominantStatus(branches.flatMap(w => sessionsByWorktree.get(w.id) ?? []));
                const working = status === 'working' || branches.some(w => chats.some(c => c.workspace === w.id && c.running));
                return (
                  <div
                    key={`proj-${row.project.id}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`
                    }}
                    className="branch-head group flex h-10 items-center gap-1.5 px-2 text-[14px] font-semibold tracking-[-0.015em] text-worktree-sidebar-foreground/95"
                  >
                    <button
                      type="button"
                      aria-expanded={!row.collapsed}
                      onClick={() => toggleProjectCollapsed(row.project.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                    >
                      <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground motion-safe:transition-transform',
                        row.collapsed && '-rotate-90')} />
                      {row.project.kind === 'folder' ? (
                        <Folder className="size-4 shrink-0 text-worktree-sidebar-foreground/85" />
                      ) : (
                        <FolderGit2 className="size-4 shrink-0 text-worktree-sidebar-foreground/85" />
                      )}
                      <span className="truncate">{row.project.name}</span>
                      {status === 'needs-input' || working ? (
                        <span title={status === 'needs-input' ? 'Needs input' : 'Working'}>
                          <AgentStatusGlyph status={status === 'needs-input' ? 'needs-input' : 'working'} />
                        </span>
                      ) : null}
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      {row.project.kind !== 'folder' ? (
                        <button
                          type="button"
                          aria-label={`New worktree in ${row.project.name}`}
                          title="New worktree"
                          onClick={() => {
                            useAppStore.setState({ activeProjectId: row.project.id });
                            openModal('create-worktree');
                          }}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
                        >
                          <Plus className="size-3" />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        aria-label={`Remove ${row.project.name}`}
                        title="Remove project from Keel (keeps files on disk)"
                        onClick={() => void removeProject(row.project.id)}
                        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                );
              }

              const wt = row.worktree;
              const isActive = wt.id === activeWorktreeId;
              const isUnread = unreadWorktreeIds.has(wt.id);
              const wtSessions = sessionsByWorktree.get(wt.id) ?? [];
              const agentState = dominantStatus(wtSessions.filter(s => sessionAgent(s)));
              const chatWorking = chats.some(c => c.workspace === wt.id && c.running);
              const agentStatus = chatWorking && agentState !== 'needs-input' ? 'working' : agentState;
              const statusLabel = agentStatus === 'needs-input' ? 'Needs input'
                : agentStatus === 'working' ? 'Working'
                : agentStatus === 'done' ? 'Completed'
                : wt.branch && wt.branch !== wt.label && wt.label !== wt.branch + ' (main)' ? wt.branch
                : wt.status.dirty ? 'Modified' : wt.is_main ? 'Main worktree' : 'Worktree';
              const last = rows[vRow.index + 1]?.kind !== 'worktree';
              const isRenaming = renamingWorktreeId === wt.id;

              return (
                <div
                  className={lines ? 'branch-row' : 'branch-row branch-fallback'}
                  data-last={last || undefined}
                  key={wt.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vRow.start}px)`
                  }}
                >
                  <ContextMenu.Root>
                    <ContextMenu.Trigger asChild>
                      <div
                        data-worktree-card-surface="true"
                        data-activity={agentStatus ?? undefined}
                        aria-current={isActive ? 'page' : undefined}
                        tabIndex={0}
                        onKeyDown={e => {
                          if (e.target === e.currentTarget && e.key === 'Enter') void selectWorktree(wt.id);
                        }}
                        data-worktree-card-active={isActive ? 'primary' : undefined}
                        onClick={() => {
                          if (!isRenaming) void selectWorktree(wt.id);
                        }}
                        onDoubleClick={() => {
                          setRenameDraft(wt.label);
                          setRenamingWorktreeId(wt.id);
                        }}
                        className={cn(
                          'group relative ml-[34px] flex h-[48px] cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-1.5 transition-colors',
                          !isActive && 'worktree-sidebar-card-hover'
                        )}
                      >
                        {/* Leading status slot + unread dot */}
                        <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
                          {agentStatus && agentStatus !== 'idle' && agentStatus !== 'exited' ? (
                            <AgentStatusGlyph status={agentStatus} />
                          ) : row.project.kind === 'folder' ? (
                            <Folder className="size-4 text-worktree-sidebar-foreground/75" />
                          ) : (
                            <GitBranch className="size-4 text-worktree-sidebar-foreground/75" />
                          )}
                          {isUnread ? (
                            <span
                              data-worktree-unread-alert=""
                              className="pointer-events-none absolute right-0 bottom-0 size-[6px] rounded-full bg-unread ring-2 ring-worktree-sidebar"
                            />
                          ) : null}
                        </span>

                        {/* Title + metadata */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            {isRenaming ? (
                              <input
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    void renameWorktree(wt.id, renameDraft);
                                  } else if (e.key === 'Escape') {
                                    setRenamingWorktreeId(null);
                                  }
                                }}
                                onBlur={() => {
                                  if (renameDraft.trim()) {
                                    void renameWorktree(wt.id, renameDraft);
                                  } else {
                                    setRenamingWorktreeId(null);
                                  }
                                }}
                                className="h-5 w-full rounded border border-ring bg-background px-1 text-[13px] text-foreground outline-none"
                              />
                            ) : (
                              <span
                                className={cn(
                                  'truncate text-[13px] leading-5 tracking-[-0.01em]',
                                  isActive
                                    ? 'font-medium text-foreground'
                                    : 'text-worktree-sidebar-foreground/85'
                                )}
                              >
                                {wt.is_main && wt.label === wt.branch + ' (main)' ? wt.branch : wt.label}
                              </span>
                            )}

                            <div className="branch-tools">
                              {wt.status.dirty && (
                                <span title={wt.status.changed_files + ' changed files'}
                                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                                  <Files className="size-3" strokeWidth={1.6} />{wt.status.changed_files}
                                </span>
                              )}
                              <DropdownMenu.Root>
                                <DropdownMenu.Trigger asChild>
                                  <button
                                    type="button"
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label="Worktree actions"
                                    className="branch-actions inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-worktree-sidebar-accent hover:text-foreground"
                                  >
                                    <MoreHorizontal className="size-3.5" />
                                  </button>
                                </DropdownMenu.Trigger>
                                <DropdownMenu.Portal>
                                  <DropdownMenu.Content
                                    align="start"
                                    sideOffset={4}
                                    className="z-50 min-w-44 rounded-[12px] border border-menu-border bg-popover p-[6px] text-xs text-popover-foreground shadow-floating"
                                  >
                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        void selectWorktree(wt.id).then(() => spawnNewTab());
                                      }}
                                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                                    >
                                      <Plus className="size-3.5" /> New Terminal
                                    </DropdownMenu.Item>
                                    {presets
                                      .filter((p) => p.id !== 'shell')
                                      .map((preset) => (
                                        <DropdownMenu.Item
                                          key={preset.id}
                                          onSelect={() => {
                                            void selectWorktree(wt.id).then(() =>
                                              triggerAgentPreset(preset.id)
                                            );
                                          }}
                                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                                        >
                                          <AgentPresetIcon
                                            presetId={preset.id}
                                            command={preset.command}
                                            name={preset.name}
                                            size={14}
                                          />
                                          Launch {preset.name}
                                        </DropdownMenu.Item>
                                      ))}
                                    <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        setRenameDraft(wt.label);
                                        setRenamingWorktreeId(wt.id);
                                      }}
                                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                                    >
                                      <Pencil className="size-3.5" /> Rename Label
                                    </DropdownMenu.Item>
                                    <DropdownMenu.Item
                                      onSelect={() => void refreshGitDetails(wt.id)}
                                      className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                                    >
                                      <RefreshCw className="size-3.5" /> Refresh Status
                                    </DropdownMenu.Item>
                                    {!wt.is_main ? (
                                      <DropdownMenu.Item
                                        onSelect={() => void deleteWorktree(wt.id, false)}
                                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-destructive outline-none hover:bg-destructive/15"
                                      >
                                        <Trash2 className="size-3.5" /> Delete Worktree
                                      </DropdownMenu.Item>
                                    ) : null}
                                  </DropdownMenu.Content>
                                </DropdownMenu.Portal>
                              </DropdownMenu.Root>
                            </div>
                          </div>
                          <div className="flex h-4 items-center justify-between gap-1 text-[11.5px] text-muted-foreground">
                            <span className={cn('truncate', agentStatus === 'needs-input' && 'text-agent-question-text')}
                              title={wt.branch}>{statusLabel}</span>
                            <span className="flex shrink-0 items-center gap-1.5 text-[10px] tabular-nums">
                              {wt.status.ahead > 0 ? <span>↑{wt.status.ahead}</span> : null}
                              {wt.status.behind > 0 ? <span>↓{wt.status.behind}</span> : null}
                              {wtSessions.length > 0 ? (() => {
                                const ordered = orderSessionsForLogos(wtSessions);
                                const shown = ordered.slice(0, displayWidth < 235 ? 1 : displayWidth < 295 ? 2 : 3);
                                const overflow = ordered.length - shown.length;
                                return (
                                  <span
                                    data-worktree-agent-stack=""
                                    className="inline-flex items-center gap-1.5"
                                  >
                                    {shown.map((sess) => {
                                      const st = sess.agent_status;
                                      return (
                                        <button
                                          key={sess.id}
                                          type="button"
                                          data-agent-logo={sessionAgent(sess) ?? sess.shell}
                                          data-agent-status={st}
                                          aria-label={sess.title + " - " + st}
                                          title={`${sess.title || sess.shell} · ${st} (click to focus)`}
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            jumpToSession(wt.id, sess.id);
                                          }}
                                          className={cn(
                                            'relative inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-transform hover:scale-110',
                                            st === 'idle' && 'opacity-80 hover:opacity-100',
                                            st === 'exited' && 'opacity-70'
                                          )}
                                        >
                                          <AgentPresetIcon
                                            presetId={sessionAgent(sess)}
                                            command={sess.shell}
                                            name={sess.title}
                                            size={14}
                                          />
                                          {st === 'working' ||
                                          st === 'needs-input' ||
                                          st === 'done' ||
                                          st === 'exited' ? (
                                            <span
                                              aria-hidden
                                              className={cn(
                                                'pointer-events-none absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-worktree-sidebar',
                                                st === 'working' && 'bg-agent-working motion-safe:animate-pulse',
                                                st === 'needs-input' &&
                                                  'bg-agent-question motion-safe:animate-pulse',
                                                st === 'done' && 'bg-status-success',
                                                st === 'exited' && 'bg-destructive'
                                              )}
                                            />
                                          ) : null}
                                        </button>
                                      );
                                    })}
                                    {overflow > 0 ? (
                                      <span className="px-0.5 font-mono text-[9.5px] text-foreground/70">
                                        +{overflow}
                                      </span>
                                    ) : null}
                                  </span>
                                );
                              })() : null}
                            </span>
                          </div>
                        </div>
                      </div>
                    </ContextMenu.Trigger>

                    <ContextMenu.Portal>
                      <ContextMenu.Content className="z-50 min-w-44 rounded-[12px] border border-menu-border bg-popover p-[6px] text-xs text-popover-foreground shadow-floating">
                        <ContextMenu.Item
                          onSelect={() => {
                            void selectWorktree(wt.id).then(() => spawnNewTab());
                          }}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                        >
                          <Plus className="size-3.5" /> New Terminal
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          onSelect={() => {
                            setRenameDraft(wt.label);
                            setRenamingWorktreeId(wt.id);
                          }}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                        >
                          <Pencil className="size-3.5" /> Rename
                        </ContextMenu.Item>
                        {!wt.is_main ? (
                          <>
                            <ContextMenu.Separator className="my-1 h-px bg-menu-separator" />
                            <ContextMenu.Item
                              onSelect={() => void deleteWorktree(wt.id, false)}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-destructive outline-none hover:bg-destructive/15"
                            >
                              <Trash2 className="size-3.5" /> Delete Worktree
                            </ContextMenu.Item>
                          </>
                        ) : null}
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Toolbar */}
      <div className="mt-auto flex shrink-0 items-center justify-between border-t border-worktree-sidebar-border px-2 py-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground"
            aria-label="Settings"
            title="Settings (Ctrl+,)"
            onClick={() => openSettings()}
          >
            <Settings className="size-3.5" />
          </button>

          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground"
                aria-label="Help and shortcuts"
                title="Keyboard shortcuts & About"
              >
                <CircleHelp className="size-3.5" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="top"
                align="start"
                sideOffset={6}
                className="z-50 w-64 rounded-[12px] border border-menu-border bg-popover p-2.5 text-xs text-popover-foreground shadow-floating"
              >
                <div className="mb-1.5 font-semibold text-foreground">Keel Quick Reference</div>
                <div className="space-y-1 text-[11px] text-muted-foreground">
                  <div className="flex justify-between">
                    <span>Search everything</span>
                    <ShortcutKeyCombo spec="Mod+K" />
                  </div>
                  <div className="flex justify-between">
                    <span>Go to file</span>
                    <ShortcutKeyCombo spec="Mod+P" />
                  </div>
                  <div className="flex justify-between">
                    <span>Split right / down</span>
                    <ShortcutKeyCombo spec="Mod+Shift+D" />
                  </div>
                  <div className="flex justify-between">
                    <span>Zoom pane</span>
                    <ShortcutKeyCombo spec="Mod+Shift+Enter" />
                  </div>
                </div>
                <div className="mt-2 border-t border-border pt-2">
                  <button
                    type="button"
                    onClick={() => openSettings('about')}
                    className="w-full cursor-pointer rounded-md px-2 py-1 text-left text-[11px] font-medium text-foreground hover:bg-accent"
                  >
                    About Keel &amp; MIT Notices →
                  </button>
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground"
            aria-label="Scroll to active worktree"
            title="Reveal active worktree"
            onClick={scrollToActive}
          >
            <LocateFixed className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={!hasGitProject}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent hover:text-foreground disabled:opacity-40"
            title={
              hasGitProject
                ? 'Fan-Out prompt to N agents in isolated worktrees'
                : 'Fan-Out requires a Git repository'
            }
            onClick={() => openModal('fan-out')}
          >
            <Zap className="size-3 text-amber-500" />
            Fan-Out
          </button>
        </div>
      </div>

      {/* 9px edge resize handle */}
      <div
        onPointerDown={startResize}
        className="peer absolute -right-[4px] top-0 z-20 h-full w-[9px] cursor-col-resize"
      />
      <div className="pointer-events-none absolute -right-px top-0 z-20 h-full w-px bg-transparent transition-colors peer-hover:bg-ring/50" />
    </aside>
  );
}
