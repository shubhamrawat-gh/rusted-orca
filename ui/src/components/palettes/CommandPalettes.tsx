import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import {
  FileSearch,
  GitBranch,
  Search,
  Settings,
  TerminalSquare,
  Zap
} from 'lucide-react';
import { Dialog } from 'radix-ui';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import { fuzzyScore } from '../../lib/fuzzy';
import type { QuickOpenFileMatch } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { AgentInstallButton, AgentPresetIcon } from '../icons/AgentPresetIcon';
import { FileTypeIcon, ShortcutKeyCombo } from '../icons/KeelIcons';

type PaletteFilter = 'all' | 'worktree' | 'terminal' | 'agent' | 'command' | 'file';

interface PaletteAction {
  id: string;
  category: Exclude<PaletteFilter, 'all' | 'file'>;
  label: string;
  detail: string;
  shortcut?: string;
  presetId?: string | null;
  presetCommand?: string | null;
  presetName?: string | null;
  installCommand?: string | null;
  installAvailable?: boolean;
  missingCli?: boolean;
  onInstall?: () => void;
  run: () => void | Promise<void>;
}

export function WorktreeJumpPalette(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'command-palette');
  const closeModal = useAppStore((s) => s.closeModal);
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projects = useAppStore((s) => s.projects);
  const worktrees = useAppStore((s) => s.worktrees);
  const sessions = useAppStore((s) => s.sessions);
  const presets = useAppStore((s) => s.presets);
  const agentCatalog = useAppStore((s) => s.agentCatalog);
  const config = useAppStore((s) => s.config);

  const selectWorktree = useAppStore((s) => s.selectWorktree);
  const jumpToSession = useAppStore((s) => s.jumpToSession);
  const spawnNewTab = useAppStore((s) => s.spawnNewTab);
  const triggerAgentPreset = useAppStore((s) => s.triggerAgentPreset);
  const installAgentCli = useAppStore((s) => s.installAgentCli);
  const openModal = useAppStore((s) => s.openModal);
  const openSettings = useAppStore((s) => s.openSettings);
  const openTerminalDiagnostics = useAppStore((s) => s.openTerminalDiagnostics);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const toggleNotificationsMuted = useAppStore((s) => s.toggleNotificationsMuted);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  const openWorktreeFile = useAppStore((s) => s.openWorktreeFile);

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filter, setFilter] = useState<PaletteFilter>('all');
  const [fileMatches, setFileMatches] = useState<QuickOpenFileMatch[]>([]);
  const [targetLine, setTargetLine] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setFilter('all');
      return;
    }
    if (!activeWorktreeId) {
      setFileMatches([]);
      return;
    }
    let cancelled = false;
    void engineClient
      .searchWorktreeFiles(activeWorktreeId, deferredQuery, 40)
      .then((res) => {
        if (!cancelled) {
          setFileMatches(res.matches);
          setTargetLine(res.target.line);
        }
      })
      .catch(() => {
        if (!cancelled) setFileMatches([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeWorktreeId, deferredQuery]);

  const actions = useMemo<PaletteAction[]>(() => {
    const out: PaletteAction[] = [
      {
        id: 'cmd-new-tab',
        category: 'command',
        label: 'New Terminal Tab',
        detail: 'Open a shell tab in the active worktree',
        shortcut: config.keybindings.new_tab,
        run: () => spawnNewTab()
      },
      {
        id: 'cmd-toggle-git',
        category: 'command',
        label: 'Toggle Source Control',
        detail: 'Inspect git changes, diffs, and commit staged files',
        shortcut: config.keybindings.toggle_git,
        run: () => toggleRightSidebar('git')
      },
      {
        id: 'cmd-toggle-files',
        category: 'command',
        label: 'Toggle File Explorer',
        detail: 'Browse files in the active worktree',
        shortcut: config.keybindings.toggle_files,
        run: () => toggleRightSidebar('files')
      },
      {
        id: 'cmd-quick-open',
        category: 'command',
        label: 'Go to File...',
        detail: 'Open file by path or path:line:col',
        shortcut: 'Mod+P',
        run: () => openModal('quick-open')
      },
      {
        id: 'cmd-fan-out',
        category: 'command',
        label: 'Fan-Out Agents Across Worktrees',
        detail: 'Spawn N agents in N isolated git worktrees side by side',
        run: () => openModal('fan-out')
      },
      {
        id: 'cmd-terminal-diagnostics',
        category: 'command',
        label: 'Terminal diagnostics',
        detail: 'Inspect resolved command, launch mode, env keys, PTY size, renderer, and queries',
        run: () => openTerminalDiagnostics()
      },
      {
        id: 'cmd-theme',
        category: 'command',
        label: `Switch to ${config.theme === 'dark' ? 'Light' : 'Dark'} Theme`,
        detail: 'Toggle appearance color scheme',
        run: () => toggleTheme()
      },
      {
        id: 'cmd-mute',
        category: 'command',
        label: config.notifications_muted ? 'Unmute Notifications' : 'Mute Notifications',
        detail: 'Toggle desktop & toast notifications',
        run: () => toggleNotificationsMuted()
      },
      {
        id: 'cmd-settings',
        category: 'command',
        label: 'Open Settings',
        detail: 'Appearance, agents, shortcuts, notifications, about',
        shortcut: config.keybindings.open_settings,
        run: () => openSettings()
      }
    ];

    const projMap = new Map(projects.map((p) => [p.id, p.name]));
    const wtSorted = [...worktrees].sort(
      (a, b) => Number(b.project_id === activeProjectId) - Number(a.project_id === activeProjectId)
    );
    for (const wt of wtSorted) {
      out.push({
        id: `wt-${wt.id}`,
        category: 'worktree',
        label: wt.label,
        detail: `${projMap.get(wt.project_id) ?? 'repo'} · ${wt.branch}`,
        run: () => selectWorktree(wt.id)
      });
    }

    const wtMap = new Map(worktrees.map((w) => [w.id, w.label]));
    for (const s of sessions) {
      out.push({
        id: `term-${s.id}`,
        category: 'terminal',
        label: s.title || s.id,
        detail: `${wtMap.get(s.worktree_id) ?? 'worktree'} · ${s.agent_status}`,
        presetId: s.agent_preset,
        run: () => jumpToSession(s.worktree_id, s.id)
      });
    }

    const catalogById = new Map(agentCatalog.map((c) => [c.id, c]));
    presets.forEach((p, idx) => {
      const entry = catalogById.get(p.id);
      const missing = entry?.installed === false;
      const shortcut = idx < 9 ? `Ctrl+Alt+${idx + 1}` : undefined;
      out.push({
        id: `agent-${p.id}`,
        category: 'agent',
        label: `Launch ${p.name}`,
        detail: missing ? `${p.command} · not installed` : `${p.command} · 1-click tab`,
        shortcut,
        presetId: p.id,
        presetCommand: p.command,
        presetName: p.name,
        missingCli: missing,
        installCommand: entry?.install_command ?? null,
        installAvailable: Boolean(entry?.install_available),
        onInstall: () => {
          closeModal();
          void installAgentCli(p.id);
        },
        run: () => triggerAgentPreset(p.id)
      });
      if (!missing && p.id !== 'shell') {
        if (p.resume_args && p.resume_args.length > 0) {
          out.push({
            id: `agent-resume-${p.id}`,
            category: 'agent',
            label: `Resume last ${p.name} session`,
            detail: `${p.command} ${p.resume_args.join(' ')}`,
            presetId: p.id,
            presetCommand: p.command,
            presetName: p.name,
            run: () => triggerAgentPreset(p.id, { resume: true })
          });
        }
        out.push({
          id: `agent-prompt-${p.id}`,
          category: 'agent',
          label: `Open ${p.name} with prompt…`,
          detail: `${p.command} · prompt modal`,
          presetId: p.id,
          presetCommand: p.command,
          presetName: p.name,
          run: () => triggerAgentPreset(p.id, { openPromptModal: true })
        });
      }
    });

    return out;
  }, [
    activeProjectId,
    agentCatalog,
    closeModal,
    config,
    installAgentCli,
    jumpToSession,
    openModal,
    openSettings,
    openTerminalDiagnostics,
    presets,
    projects,
    selectWorktree,
    sessions,
    spawnNewTab,
    toggleNotificationsMuted,
    toggleRightSidebar,
    toggleTheme,
    triggerAgentPreset,
    worktrees
  ]);

  const rankedActions = useMemo(() => {
    const q = deferredQuery.trim();
    return actions
      .filter((a) => filter === 'all' || a.category === filter)
      .map((a) => {
        if (!q) return { item: a, score: 0 };
        const m = fuzzyScore(q, `${a.label} ${a.detail}`);
        return m ? { item: a, score: m.score } : null;
      })
      .filter((x): x is { item: PaletteAction; score: number } => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 35)
      .map((x) => x.item);
  }, [actions, deferredQuery, filter]);

  const shownFiles = filter === 'all' || filter === 'file' ? fileMatches.slice(0, 20) : [];

  if (!open) return null;

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && closeModal()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[min(10%,4rem)] left-1/2 z-50 w-[900px] max-w-[96vw] -translate-x-1/2 overflow-hidden rounded-[12px] border border-floating-border bg-[var(--dialog-surface)] shadow-floating outline-none"
        >
          <Dialog.Title className="sr-only">Search everything</Dialog.Title>
          <Command shouldFilter={false} loop className="flex flex-col bg-transparent">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Jump to worktree, terminal, agent, command, or file..."
                className="h-12 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>

            {/* Filter Chips */}
            <div className="flex items-center gap-1 border-b border-border/60 px-3 py-1.5 text-[11px]">
              {(
                [
                  ['all', 'All'],
                  ['worktree', 'Worktrees'],
                  ['terminal', 'Terminals'],
                  ['agent', 'Agents'],
                  ['command', 'Commands'],
                  ['file', 'Files']
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={cn(
                    'cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors',
                    filter === key
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <Command.List className="max-h-[min(560px,calc(100vh-14rem))] overflow-y-auto p-2 scrollbar-sleek">
              {rankedActions.length === 0 && shownFiles.length === 0 ? (
                <Command.Empty className="py-10 text-center text-xs text-muted-foreground">
                  No matching worktrees, terminals, commands, or files.
                </Command.Empty>
              ) : null}

              {rankedActions.map((item) => (
                <Command.Item
                  key={item.id}
                  value={item.id}
                  onSelect={() => {
                    closeModal();
                    void item.run();
                  }}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[13px] outline-none aria-selected:bg-accent"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.category === 'worktree' ? (
                      <GitBranch className="size-4 shrink-0 text-muted-foreground" />
                    ) : item.category === 'terminal' ? (
                      item.presetId ? (
                        <AgentPresetIcon presetId={item.presetId} size={16} />
                      ) : (
                        <TerminalSquare className="size-4 shrink-0 text-muted-foreground" />
                      )
                    ) : item.category === 'agent' ? (
                      <AgentPresetIcon
                        presetId={item.presetId}
                        command={item.presetCommand}
                        name={item.presetName}
                        size={16}
                      />
                    ) : item.id === 'cmd-fan-out' ? (
                      <Zap className="size-4 shrink-0 text-amber-500" />
                    ) : (
                      <Settings className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate font-medium text-foreground">{item.label}</span>
                    <span className="truncate text-xs text-muted-foreground">{item.detail}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {item.missingCli && item.installAvailable && item.onInstall ? (
                      <AgentInstallButton
                        installCommand={item.installCommand}
                        onInstall={item.onInstall}
                      />
                    ) : null}
                    {item.shortcut ? <ShortcutKeyCombo spec={item.shortcut} /> : null}
                  </div>
                </Command.Item>
              ))}

              {shownFiles.map((file) => (
                <Command.Item
                  key={`file-${file.path}`}
                  value={`file-${file.path}`}
                  onSelect={() => {
                    closeModal();
                    void openWorktreeFile(file.path, targetLine);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-[13px] outline-none aria-selected:bg-accent"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileTypeIcon path={file.path} className="size-4 shrink-0" />
                    <span className="shrink-0 font-medium text-foreground">{file.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {file.path}
                    </span>
                  </div>
                  <span className="text-[10px] text-muted-foreground uppercase">File</span>
                </Command.Item>
              ))}
            </Command.List>

            {/* Footer */}
            <div className="flex items-center justify-end gap-3 border-t border-border/60 px-5 py-2 text-[10px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-sans font-medium">
                  Enter
                </kbd>
                Open
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-sans font-medium">
                  Esc
                </kbd>
                Close
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-sans font-medium">
                  ↑↓
                </kbd>
                Move
              </span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function QuickOpen(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'quick-open');
  const closeModal = useAppStore((s) => s.closeModal);
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const openWorktreeFile = useAppStore((s) => s.openWorktreeFile);

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [matches, setMatches] = useState<QuickOpenFileMatch[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [targetLine, setTargetLine] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (!activeWorktreeId) {
      setMatches([]);
      setTotalMatches(0);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void engineClient
      .searchWorktreeFiles(activeWorktreeId, deferredQuery, 80)
      .then((res) => {
        if (!cancelled) {
          setMatches(res.matches);
          setTotalMatches(res.total_matches);
          setTargetLine(res.target.line);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeWorktreeId, deferredQuery]);

  if (!open) return null;

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && closeModal()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[min(12%,5rem)] left-1/2 z-50 w-[640px] max-w-[94vw] -translate-x-1/2 overflow-hidden rounded-[12px] border border-floating-border bg-[var(--dialog-surface)] shadow-floating outline-none"
        >
          <Dialog.Title className="sr-only">Go to file</Dialog.Title>
          <Command shouldFilter={false} loop className="flex flex-col bg-transparent">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <FileSearch className="size-4 shrink-0 text-muted-foreground" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Go to file (supports path:line:col)..."
                className="h-10 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              {targetLine ? (
                <span className="rounded bg-accent px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                  :{targetLine}
                </span>
              ) : null}
            </div>

            <Command.List className="max-h-[380px] overflow-y-auto p-2 scrollbar-sleek">
              {loading && matches.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  Indexing worktree files...
                </div>
              ) : matches.length === 0 ? (
                <Command.Empty className="py-8 text-center text-xs text-muted-foreground">
                  No matching files in active worktree.
                </Command.Empty>
              ) : (
                matches.map((item) => {
                  const slash = item.path.lastIndexOf('/');
                  const dir = slash >= 0 ? item.path.slice(0, slash) : '';
                  return (
                    <Command.Item
                      key={item.path}
                      value={item.path}
                      onSelect={() => {
                        closeModal();
                        void openWorktreeFile(item.path, targetLine);
                      }}
                      className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-xs outline-none aria-selected:bg-accent"
                    >
                      <FileTypeIcon path={item.path} className="size-3.5 shrink-0" />
                      <span className="shrink-0 font-medium text-foreground">{item.name}</span>
                      {dir ? (
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                          {dir}
                        </span>
                      ) : null}
                    </Command.Item>
                  );
                })
              )}
            </Command.List>

            <div className="flex items-center justify-between border-t border-border/60 px-4 py-2 text-[10px] text-muted-foreground">
              <span>{totalMatches} matches (Rust fuzzy search)</span>
              <span>Enter to open · Esc to close</span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
