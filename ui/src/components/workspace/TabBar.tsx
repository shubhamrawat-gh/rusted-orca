import React, { useState } from 'react';
import { AgentToolbar } from './AgentToolbar';
import { Workflow, Play, Minimize2, Plus, TerminalSquare, X, Zap } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { cn } from '../../lib/cn';
import { sessionAgent } from '../../lib/sessionAgent';
import { collectPaneRects, collectSessionIds, type WorkspaceTab } from '../../lib/layout';
import type { AgentPreset, AgentStatus, ShellOption, TerminalSessionInfo } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { RightSidebarToggle } from '../chrome/WindowChrome';
import { AgentInstallButton, AgentPresetIcon } from '../icons/AgentPresetIcon';
import { KeelMark, AgentStatusGlyph, ShortcutKeyCombo } from '../icons/KeelIcons';

function tabStatus(
  tab: WorkspaceTab,
  sessionsById: Map<string, TerminalSessionInfo>
): AgentStatus {
  const sids = collectSessionIds(tab.root);
  const priority: AgentStatus[] = ['needs-input', 'working', 'done', 'idle', 'exited'];
  for (const st of priority) {
    if (sids.some((sid) => sessionsById.get(sid)?.agent_status === st)) return st;
  }
  return 'idle';
}

export function TabBar({
  tabs,
  activeTabId,
  sessionsById,
  zoomedPaneId
}: {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  sessionsById: Map<string, TerminalSessionInfo>;
  zoomedPaneId: string | null;
}): React.JSX.Element {
  const [commands, setCommands] = useState(false);
  const chats = useAppStore(s => s.chats);
  const current = useAppStore(s => s.centerMode === 'chat' ? s.activeChat : null);
  const workspace = useAppStore(s => s.activeWorktreeId ?? 'default');
  const openChat = useAppStore(s => s.openChat);
  const closeChat = useAppStore(s => s.closeChat);
  React.useEffect(() => {
    if (current) document.getElementById(current)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current]);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const shells = useAppStore((s) => s.shells);
  const presets = useAppStore((s) => s.presets);
  const agentCatalog = useAppStore((s) => s.agentCatalog);
  const keybindings = useAppStore((s) => s.config.keybindings);
  const projects = useAppStore((s) => s.projects);

  const selectTab = useAppStore((s) => s.selectTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const reorderTabs = useAppStore((s) => s.reorderTabs);
  const spawnNewTab = useAppStore((s) => s.spawnNewTab);
  const triggerAgentPreset = useAppStore((s) => s.triggerAgentPreset);
  const installAgentCli = useAppStore((s) => s.installAgentCli);
  const openModal = useAppStore((s) => s.openModal);
  const toggleZoom = useAppStore((s) => s.toggleZoom);

  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const filteredPresets = presets.filter((p) =>
    p.name.toLowerCase().includes(quickFilter.trim().toLowerCase())
  );
  const filteredShells = shells.filter((s) =>
    s.label.toLowerCase().includes(quickFilter.trim().toLowerCase())
  );
  const hasGitProject = projects.some((p) => p.kind !== 'folder');
  const catalogById = new Map(agentCatalog.map((c) => [c.id, c]));

  return (
    <div className="flex shrink-0 flex-col bg-tab-bar select-none">
      {/* Top 4px drag strip so tabs reach y=0 visually while window remains draggable */}
      <div data-tauri-drag-region className="h-1 w-full bg-tab-bar" />

      <div
        className={cn(
          'flex h-[var(--workspace-tab-row-height)] min-h-[32px] items-stretch border-b border-border bg-tab-bar',
          !sidebarOpen && 'pl-[164px]'
        )}
      >
        {/* Scrollable tab strip */}
        <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto scrollbar-none">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const st = tabStatus(tab, sessionsById);
            const hasAttention = st === 'needs-input';
            const panes = collectPaneRects(tab.root);
            const focused = panes.find(pane => pane.paneId === tab.focusedPaneId) ?? panes[0];
            const session = sessionsById.get(focused.sessionId);
            const tabPreset = sessionAgent(session) || panes.map(pane =>
              sessionAgent(sessionsById.get(pane.sessionId))).find(Boolean);
            const label = !tab.customTitle && tabPreset && sessionAgent(session)
              ? presets.find(p => p.id === tabPreset)?.name ?? tab.title
              : tab.title;
            return (
              <div
                key={tab.id}
                data-keel-tab={tab.id}
                draggable
                onDragStart={() => setDragTabId(tab.id)}
                onDragOver={(e) => {
                  if (dragTabId && dragTabId !== tab.id) {
                    e.preventDefault();
                    setDropTargetId(tab.id);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragTabId && dragTabId !== tab.id) {
                    reorderTabs(dragTabId, tab.id);
                  }
                  setDragTabId(null);
                  setDropTargetId(null);
                }}
                onDragEnd={() => {
                  setDragTabId(null);
                  setDropTargetId(null);
                }}
                onClick={() => selectTab(tab.id)}
                className={cn(
                  'group relative flex min-w-[144px] max-w-[300px] flex-1 basis-[200px] cursor-pointer items-center gap-2 border-t border-r border-border px-2.5 text-xs transition-colors',
                  isActive
                    ? 'bg-tab-active text-foreground'
                    : 'bg-tab-inactive text-muted-foreground hover:text-foreground',
                  hasAttention && !isActive && 'bg-amber-500/10',
                  dropTargetId === tab.id && 'border-l-2 border-l-blue-500'
                )}
              >
                {tabPreset ? (
                  <span className="relative inline-flex shrink-0 items-center justify-center">
                    <AgentPresetIcon presetId={tabPreset} size={14} />
                    {st === 'needs-input' ? (
                      <span
                        aria-hidden
                        className="absolute -right-0.5 -bottom-0.5 size-[6px] rounded-full ring-1 ring-tab-bar bg-agent-question"
                      />
                    ) : null}
                  </span>
                ) : (
                  <AgentStatusGlyph status={st === 'done' ? 'idle' : st} className="shrink-0"  />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                <button
                  type="button"
                  aria-label={`Close ${label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(tab.id);
                  }}
                  className={cn("inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded transition-opacity group-hover:opacity-75 hover:bg-foreground/10 hover:opacity-100", isActive ? 'opacity-75' : 'opacity-0')}
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}

          {chats.filter(c => c.workspace === workspace).map(chat => (
            <div key={chat.id} id={chat.id} data-keel-tab={chat.id}
              className={cn('group flex min-w-[144px] max-w-[300px] flex-1 basis-[200px] items-center gap-1 border-r border-border px-2 text-xs',
                current === chat.id ? 'bg-tab-active text-foreground' : 'bg-tab-inactive text-muted-foreground')}>
              <button className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 self-stretch" onClick={() => openChat(chat.id)}
                aria-pressed={current === chat.id} title={chat.title}>
                {chat.native ? <AgentPresetIcon presetId="codex" size={16} /> : <KeelMark className="size-4" />}
                <span className="truncate font-medium">{chat.title}</span>
              </button>
              <button aria-label="Close chat" onClick={() => closeChat(chat.id)} className="cursor-pointer rounded p-1 hover:bg-foreground/10"><X className="size-3" /></button>
            </div>
          ))}
          {/* New tab / Launch agent + button */}
          <div className="flex shrink-0 items-center px-1">
            <DropdownMenu.Root
              open={menuOpen}
              onOpenChange={(open) => {
                setMenuOpen(open);
                if (!open) setQuickFilter('');
              }}
            >
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label="New terminal or agent tab"
                  title="New terminal or agent (Ctrl+T)"
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-4" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={4}
                  className="z-50 w-72 rounded-[11px] border border-menu-border bg-popover p-[6px] text-popover-foreground shadow-floating"
                >
                  <div className="tab-entry-omnibox relative mb-1">
                    <input
                      value={quickFilter}
                      onChange={(e) => setQuickFilter(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                      placeholder="New agent or shell..."
                      className="h-9 w-full rounded-md bg-muted/40 px-3 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                  {(!quickFilter || 'codex native chat'.includes(quickFilter.toLowerCase())) && catalogById.get('codex')?.installed && (
                    <DropdownMenu.Item onSelect={() => openChat(undefined, true)}
                      className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] outline-none hover:bg-accent focus:bg-accent">
                      <AgentPresetIcon presetId="codex" size={16} /> Codex Native Chat
                    </DropdownMenu.Item>
                  )}
                  {(!quickFilter || 'keel chat'.includes(quickFilter.toLowerCase())) && (
                    <DropdownMenu.Item onSelect={() => openChat()}
                      className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] outline-none hover:bg-accent focus:bg-accent">
                      <KeelMark className="size-4" /> Keel Chat
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item
                    onSelect={() => void spawnNewTab()}
                    className="flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] outline-none hover:bg-accent"
                  >
                    <span className="flex items-center gap-2">
                      <TerminalSquare className="size-4 text-muted-foreground" />
                      New Terminal
                    </span>
                    <ShortcutKeyCombo spec={keybindings.new_tab} />
                  </DropdownMenu.Item>

                  {filteredPresets.length > 0 ? (
                    <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                  ) : null}
                  {filteredPresets.map((preset: AgentPreset) => {
                    const entry = catalogById.get(preset.id);
                    const missing = entry?.installed === false;
                    return (
                      <DropdownMenu.Item
                        key={preset.id}
                        onSelect={() => triggerAgentPreset(preset.id)}
                        className="flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] outline-none hover:bg-accent"
                      >
                        <span className="flex items-center gap-2">
                          <AgentPresetIcon
                            presetId={preset.id}
                            command={preset.command}
                            name={preset.name}
                            size={16}
                          />
                          {preset.name}
                        </span>
                        <span className="flex items-center gap-1.5">
                          {missing ? (
                            entry?.install_available ? (
                              <AgentInstallButton
                                installCommand={entry.install_command}
                                onInstall={() => {
                                  setMenuOpen(false);
                                  void installAgentCli(preset.id);
                                }}
                              />
                            ) : (
                              <span className="rounded border border-border px-1 py-px text-[9.5px] text-muted-foreground">
                                Not installed
                              </span>
                            )
                          ) : null}
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {preset.command}
                          </span>
                        </span>
                      </DropdownMenu.Item>
                    );
                  })}

                  {filteredShells.length > 1 ? (
                    <>
                      <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                      {filteredShells.map((sh: ShellOption) => (
                        <DropdownMenu.Item
                          key={sh.id}
                          onSelect={() => void spawnNewTab(sh.id)}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 py-1 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground"
                        >
                          <span>{sh.label}</span>
                          {sh.is_default ? <span className="text-[10px]">default</span> : null}
                        </DropdownMenu.Item>
                      ))}
                    </>
                  ) : null}

                  {hasGitProject ? (
                    <>
                      <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                      <DropdownMenu.Item
                        onSelect={() => openModal('fan-out')}
                        className="flex min-h-9 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] outline-none hover:bg-accent"
                      >
                        <Zap className="size-4 text-amber-500" />
                        Fan-Out Agents Across Worktrees...
                      </DropdownMenu.Item>
                    </>
                  ) : null}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>

          <div data-tauri-drag-region className="min-w-4 flex-1" />
        </div>

        {/* Right strip controls */}
        <div className="flex shrink-0 items-center gap-1 pr-1">
          <button type="button" title="Orchestration" aria-label="Open orchestration" className="sidebar-toggle"
            onClick={() => useAppStore.getState().setInspectorTab('hub')}><Workflow className="size-3.5" /></button>
          <button type="button" aria-label="Command" aria-expanded={commands}
            onClick={() => setCommands(v => !v)}
            className="flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground">
            <Play className="size-3.5" />Command
          </button>
          {zoomedPaneId ? (
            <button
              type="button"
              className="sidebar-toggle"
              aria-label="Collapse zoomed pane"
              title="Restore split layout (Ctrl+Shift+Enter)"
              onClick={() => toggleZoom()}
            >
              <Minimize2 className="size-3.5" />
            </button>
          ) : null}
          {!rightSidebarOpen ? (
            <>
              <RightSidebarToggle className="mr-1" />
              <div className="window-controls-titlebar-spacer" />
            </>
          ) : null}
        </div>
      </div>
      {commands && <AgentToolbar />}
    </div>
  );
}
