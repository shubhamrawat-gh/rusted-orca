import React, { Suspense, useEffect, useMemo } from 'react';
import { Toaster } from 'sonner';
import { X } from 'lucide-react';
import { matchesShortcut } from './lib/fuzzy';
import { collectPaneRects } from './lib/layout';
import { subscribeEngineEvents, useAppStore } from './store/useAppStore';
import { RightSidebarToggle, TitlebarLeftControls, WindowControls } from './components/chrome/WindowChrome';
import { WorktreeSidebar } from './components/sidebar/WorktreeSidebar';
import { TabBar } from './components/workspace/TabBar';
import { SplitTree } from './components/workspace/SplitTree';
import { TerminalDiagnosticsModal } from './components/modals/TerminalDiagnosticsModal';
import { Landing } from './components/workspace/Landing';
import { SplitPaneLanding } from './components/workspace/SplitPaneLanding';
import { RightSidebar } from './components/inspector/RightSidebar';
import { StatusBar } from './components/status-bar/StatusBar';
import { WorkspaceModals } from './components/modals/WorkspaceModals';

const LazyCodeEditor = React.lazy(() =>
  import('./components/editor/CodeEditor').then((m) => ({ default: m.CodeEditor }))
);
const LazyDiffViewer = React.lazy(() =>
  import('./components/editor/DiffViewer').then((m) => ({ default: m.DiffViewer }))
);
const LazySettingsView = React.lazy(() =>
  import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const KeelChat = React.lazy(() => import('./components/workspace/KeelChat')
  .then(m => ({ default: React.memo(m.KeelChat) })));
const QuickOpen = React.lazy(() => import('./components/palettes/CommandPalettes')
  .then(m => ({ default: m.QuickOpen })));
const WorktreeJumpPalette = React.lazy(() => import('./components/palettes/CommandPalettes')
  .then(m => ({ default: m.WorktreeJumpPalette })));

function Palettes() {
  const modal = useAppStore(s => s.activeModal);
  return <Suspense fallback={null}>
    {modal === 'command-palette' && <WorktreeJumpPalette />}
    {modal === 'quick-open' && <QuickOpen />}
  </Suspense>;
}

const NativeCodex = React.lazy(() => import('./components/workspace/NativeCodex'));

export function App(): React.JSX.Element {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const refreshHud = useAppStore((s) => s.refreshHud);
  const bootstrapped = useAppStore((s) => s.bootstrapped);
  const config = useAppStore((s) => s.config);
  const projects = useAppStore((s) => s.projects);
  const worktrees = useAppStore((s) => s.worktrees);
  const sessions = useAppStore((s) => s.sessions);
  const layoutsByWorktree = useAppStore((s) => s.layoutsByWorktree);
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);
  const activeView = useAppStore((s) => s.activeView);
  const chats = useAppStore(s => s.chats);
  const activeChat = useAppStore(s => s.activeChat);
  const centerMode = useAppStore((s) => s.centerMode);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const focusFlashPaneId = useAppStore((s) => s.focusFlashPaneId);
  const fanOutView = useAppStore((s) => s.fanOutView);
  const showFanOutActive = useAppStore((s) => s.showFanOutActive);
  const activeFileDoc = useAppStore((s) => s.activeFileDoc);
  const activeEditorTargetLine = useAppStore((s) => s.activeEditorTargetLine);
  const fileSaving = useAppStore((s) => s.fileSaving);
  const activeDiff = useAppStore((s) => s.activeDiff);
  const activeDiffUntracked = useAppStore((s) => s.activeDiffUntracked);
  const gitBusy = useAppStore((s) => s.gitBusy);
  const lastError = useAppStore((s) => s.lastError);

  const setLastError = useAppStore((s) => s.setLastError);
  const setCenterMode = useAppStore((s) => s.setCenterMode);
  const setShowFanOutActive = useAppStore((s) => s.setShowFanOutActive);
  const focusPane = useAppStore((s) => s.focusPane);
  const splitPaneInActiveTab = useAppStore((s) => s.splitPaneInActiveTab);
  const closeTargetPane = useAppStore((s) => s.closeTargetPane);
  const toggleZoom = useAppStore((s) => s.toggleZoom);
  const updateSplit = useAppStore((s) => s.updateSplit);
  const updateSessionTitle = useAppStore((s) => s.updateSessionTitle);
  const saveWorktreeFile = useAppStore((s) => s.saveWorktreeFile);
  const stageHunk = useAppStore((s) => s.stageHunk);
  const unstageHunk = useAppStore((s) => s.unstageHunk);
  const discardHunk = useAppStore((s) => s.discardHunk);
  const stageFile = useAppStore((s) => s.stageFile);
  const unstageFile = useAppStore((s) => s.unstageFile);

  useEffect(() => {
    void bootstrap();
    const unlisten = subscribeEngineEvents();
    return unlisten;
  }, [bootstrap]);

  useEffect(() => {
    if (!bootstrapped) return;
    // A snapshot walks the OS process tree. Never queue scans or run them when hidden.
    let disposed = false;
    let pending = false;
    let timer: number | undefined;
    const schedule = () => {
      if (!disposed && !document.hidden) timer = window.setTimeout(sample, 3000);
    };
    async function sample() {
      if (disposed || document.hidden || pending) return;
      pending = true;
      try { await refreshHud(); }
      finally { pending = false; schedule(); }
    }
    function visibilityChanged() {
      window.clearTimeout(timer);
      if (!document.hidden) void sample();
    }
    schedule();
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [bootstrapped, refreshHud]);

  useEffect(() => {
    const refresh = () => void useAppStore.getState().refreshFileLocks();
    useAppStore.setState({ fileLocks: [] });
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [activeWorktreeId]);

  // Clear pane focus flash after animation completes
  useEffect(() => {
    if (!focusFlashPaneId) return;
    const t = window.setTimeout(() => {
      useAppStore.setState({ focusFlashPaneId: null });
    }, 1500);
    return () => window.clearTimeout(t);
  }, [focusFlashPaneId]);

  // Global keyboard shortcuts matching upstream defaults + config.toml bindings
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const state = useAppStore.getState();
      const kb = state.config.keybindings;
      const mod = ev.ctrlKey || ev.metaKey;

      if (matchesShortcut(ev, kb.command_palette) || matchesShortcut(ev, 'Mod+K')) {
        ev.preventDefault();
        state.openModal('command-palette');
        return;
      }
      if (matchesShortcut(ev, 'Mod+P')) {
        ev.preventDefault();
        state.openModal('quick-open');
        return;
      }
      if (matchesShortcut(ev, kb.open_settings) || matchesShortcut(ev, 'Mod+,')) {
        ev.preventDefault();
        if (state.activeView === 'settings') state.closeSettings();
        else state.openSettings();
        return;
      }
      if (matchesShortcut(ev, 'Mod+B')) {
        ev.preventDefault();
        state.toggleSidebar();
        return;
      }
      if (matchesShortcut(ev, 'Mod+L')) {
        ev.preventDefault();
        state.toggleRightSidebar();
        return;
      }
      if (matchesShortcut(ev, kb.toggle_git) || matchesShortcut(ev, 'Mod+Shift+G')) {
        ev.preventDefault();
        state.toggleRightSidebar('git');
        return;
      }
      if (matchesShortcut(ev, kb.toggle_files) || matchesShortcut(ev, 'Mod+Shift+E')) {
        ev.preventDefault();
        state.toggleRightSidebar('files');
        return;
      }
      if (matchesShortcut(ev, kb.new_tab) || matchesShortcut(ev, 'Mod+T')) {
        ev.preventDefault();
        void state.spawnNewTab();
        return;
      }
      if (matchesShortcut(ev, 'Mod+N') || matchesShortcut(ev, 'Mod+Shift+N')) {
        if (state.projects.length > 0) {
          ev.preventDefault();
          state.openModal('create-worktree');
        }
        return;
      }

      if (ev.ctrlKey && ev.altKey && !ev.shiftKey && !ev.metaKey && !ev.getModifierState?.('AltGraph')) {
        const digitMatch = /^Digit([1-9])$/.exec(ev.code);
        if (digitMatch) {
          const index = Number(digitMatch[1]) - 1;
          const disabled = new Set(state.config.agents.disabled_agents);
          const visible = state.presets.filter((p) => !disabled.has(p.id));
          const target = visible[index];
          if (target) {
            ev.preventDefault();
            if (target.id === 'shell') {
              void state.spawnNewTab();
            } else {
              state.triggerAgentPreset(target.id);
            }
            return;
          }
        }
      }

      if (state.activeView !== 'terminal') {
        if (ev.key === 'Escape') {
          state.closeSettings();
        }
        return;
      }

      const wtKey = state.activeWorktreeId ?? 'default';
      const layout = state.layoutsByWorktree[wtKey];
      const tab = state.centerMode === "chat" ? undefined : layout?.tabs.find((t) => t.id === layout.activeTabId) ?? layout?.tabs[0];

      if (matchesShortcut(ev, kb.close_pane) || matchesShortcut(ev, 'Mod+W')) {
        if (state.centerMode === 'chat' && state.activeChat) {
          ev.preventDefault();
          state.closeChat(state.activeChat);
        } else if (tab) {
          ev.preventDefault();
          void state.closeTargetPane(tab.focusedPaneId);
        }
        return;
      }
      if (matchesShortcut(ev, kb.split_right) || matchesShortcut(ev, 'Mod+Shift+D')) {
        if (tab) {
          ev.preventDefault();
          void state.splitPaneInActiveTab(tab.focusedPaneId, 'horizontal');
        }
        return;
      }
      if (matchesShortcut(ev, kb.split_down) || matchesShortcut(ev, 'Alt+Shift+D')) {
        if (tab) {
          ev.preventDefault();
          void state.splitPaneInActiveTab(tab.focusedPaneId, 'vertical');
        }
        return;
      }
      if (
        matchesShortcut(ev, kb.zoom_pane) ||
        matchesShortcut(ev, 'Mod+Shift+Enter') ||
        matchesShortcut(ev, 'Mod+Shift+Z')
      ) {
        if (tab) {
          ev.preventDefault();
          state.toggleZoom();
        }
        return;
      }
      if (matchesShortcut(ev, 'Mod+F')) {
        if (state.centerMode === 'terminals' && tab) {
          ev.preventDefault();
          window.dispatchEvent(new CustomEvent('keel:terminal-find'));
        }
        return;
      }
      if (mod && !ev.shiftKey && !ev.altKey && ev.key === '[') {
        ev.preventDefault();
        state.cycleFocusPane(-1);
        return;
      }
      if (mod && !ev.shiftKey && !ev.altKey && ev.key === ']') {
        ev.preventDefault();
        state.cycleFocusPane(1);
        return;
      }
      if (mod && ev.altKey && ev.key === 'ArrowLeft') {
        ev.preventDefault();
        state.focusSpatialPane('left');
        return;
      }
      if (mod && ev.altKey && ev.key === 'ArrowRight') {
        ev.preventDefault();
        state.focusSpatialPane('right');
        return;
      }
      if (mod && ev.altKey && ev.key === 'ArrowUp') {
        ev.preventDefault();
        state.focusSpatialPane('up');
        return;
      }
      if (mod && ev.altKey && ev.key === 'ArrowDown') {
        ev.preventDefault();
        state.focusSpatialPane('down');
        return;
      }
      if (ev.ctrlKey && ev.key === 'Tab') {
        ev.preventDefault();
        state.cycleTab(ev.shiftKey ? -1 : 1);
        return;
      }
      if (mod && ev.shiftKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
        ev.preventDefault();
        const projWts = state.worktrees.filter((w) => w.project_id === state.activeProjectId);
        if (projWts.length > 1) {
          const curIdx = projWts.findIndex((w) => w.id === state.activeWorktreeId);
          const delta = ev.key === 'ArrowDown' ? 1 : -1;
          const next = projWts[(curIdx + delta + projWts.length) % projWts.length];
          if (next) void state.selectWorktree(next.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const sessionsById = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions]);
  const wtKey = activeWorktreeId ?? 'default';
  const activeLayout = layoutsByWorktree[wtKey] ?? {
    tabs: [],
    activeTabId: null,
    zoomedPaneId: null
  };
  const activeTab =
    activeLayout.tabs.find((t) => t.id === activeLayout.activeTabId) ??
    activeLayout.tabs[0] ??
    null;

  const effectiveNode = useMemo(() => {
    if (!activeTab) return null;
    if (activeLayout.zoomedPaneId) {
      const zoomed = collectPaneRects(activeTab.root).find(
        (l) => l.paneId === activeLayout.zoomedPaneId
      );
      if (zoomed) {
        return { kind: 'leaf' as const, paneId: zoomed.paneId, sessionId: zoomed.sessionId };
      }
    }
    return activeTab.root;
  }, [activeTab, activeLayout.zoomedPaneId]);

  const effectiveFanOutNode = useMemo(() => {
    if (!showFanOutActive || !fanOutView) return null;
    if (fanOutView.zoomedPaneId) {
      const zoomed = collectPaneRects(fanOutView.root).find(
        (l) => l.paneId === fanOutView.zoomedPaneId
      );
      if (zoomed) {
        return { kind: 'leaf' as const, paneId: zoomed.paneId, sessionId: zoomed.sessionId };
      }
    }
    return fanOutView.root;
  }, [showFanOutActive, fanOutView]);

  const hasWorkspaces = projects.length > 0 || worktrees.length > 0;
  const activeWorktree = worktrees.find((w) => w.id === activeWorktreeId) ?? null;

  return (
    <div
      data-keel-shell=""
      className="app-layout relative flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground"
    >
      {/* Frameless custom Windows controls */}
      <WindowControls />

      {/* Main horizontal workbench row */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {activeView === 'settings' ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                Loading settings...
              </div>
            }
          >
            <LazySettingsView />
          </Suspense>
        ) : null}
          <div className={activeView === 'settings' ? 'hidden' : 'contents'}>
            <WorktreeSidebar />

            {/* Center workspace */}
            <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
              {!sidebarOpen ? <TitlebarLeftControls floating showHistory={hasWorkspaces} /> : null}

              {lastError ? (
                <div className="flex items-center justify-between gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                  <span className="truncate">{lastError}</span>
                  <button
                    type="button"
                    onClick={() => setLastError(null)}
                    className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-destructive/15"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : null}

              {!bootstrapped ? (
                <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                  Connecting to Keel engine...
                </div>
              ) : !hasWorkspaces && activeLayout.tabs.length === 0 ? (
                <>
                  {/* Minimal top bar above empty landing view */}
                  <div
                    data-tauri-drag-region
                    className="titlebar justify-end px-2"
                  >
                    {!rightSidebarOpen ? (
                      <>
                        <RightSidebarToggle />
                        <div className="window-controls-titlebar-spacer" />
                      </>
                    ) : null}
                  </div>
                  <Landing />
                </>
              ) : (
                <>
                  <TabBar
                    tabs={activeLayout.tabs}
                    activeTabId={centerMode === 'chat' ? null : activeTab?.id ?? null}
                    sessionsById={sessionsById}
                    zoomedPaneId={activeLayout.zoomedPaneId}
                  />
                  {chats.map(chat => {
                    const Chat = chat.native ? NativeCodex : KeelChat;
                    const open = activeView !== 'settings' && centerMode === 'chat' &&
                      activeChat === chat.id && chat.workspace === wtKey && !showFanOutActive;
                    return <Suspense key={chat.id} fallback={open ? <div role="status" className="m-auto text-xs text-muted-foreground">Opening chat…</div> : null}>
                      <Chat id={chat.id} workspaceId={chat.workspace} open={open} />
                    </Suspense>;
                  })}

                  {showFanOutActive && fanOutView && effectiveFanOutNode ? (
                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                      <div className="flex h-7 shrink-0 items-center justify-between border-b border-border bg-card px-3 text-xs">
                        <span className="truncate text-muted-foreground">
                          Fan-Out: <strong className="text-foreground">{fanOutView.prompt}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowFanOutActive(false)}
                          className="cursor-pointer rounded border border-border px-2 py-0.5 text-[11px] text-foreground hover:bg-accent"
                        >
                          Exit Fan-Out
                        </button>
                      </div>
                      <div className="pane-manager-root min-h-0 flex-1 overflow-hidden">
                        <SplitTree
                          node={effectiveFanOutNode}
                          sessionsById={sessionsById}
                          focusedPaneId={fanOutView.focusedPaneId}
                          zoomedPaneId={fanOutView.zoomedPaneId}
                          flashPaneId={focusFlashPaneId}
                          theme={config.theme}
                          fontSize={config.font_size}
                          fontFamily={config.font_family}
                          onFocusPane={focusPane}
                          onSplitPane={(paneId, dir) => void splitPaneInActiveTab(paneId, dir)}
                          onClosePane={(paneId) => void closeTargetPane(paneId)}
                          onToggleZoom={toggleZoom}
                          onUpdateRatio={updateSplit}
                          onTitleChange={updateSessionTitle}
                        />
                      </div>
                    </div>
                  ) : centerMode === 'chat' ? null : centerMode === 'editor' && activeFileDoc ? (
                    <Suspense
                      fallback={
                        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                          Loading editor...
                        </div>
                      }
                    >
                      <LazyCodeEditor
                        document={activeFileDoc}
                        targetLine={activeEditorTargetLine}
                        theme={config.theme}
                        saving={fileSaving}
                        onSave={saveWorktreeFile}
                        onClose={() => setCenterMode('terminals')}
                      />
                    </Suspense>
                  ) : centerMode === 'diff' && activeDiff ? (
                    <Suspense
                      fallback={
                        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                          Loading diff...
                        </div>
                      }
                    >
                      <LazyDiffViewer
                        diff={activeDiff}
                        isUntracked={activeDiffUntracked}
                        busy={gitBusy}
                        onStageHunk={stageHunk}
                        onUnstageHunk={unstageHunk}
                        onDiscardHunk={discardHunk}
                        onStageFile={() => stageFile(activeDiff.path)}
                        onUnstageFile={() => unstageFile(activeDiff.path)}
                        onClose={() => setCenterMode('terminals')}
                      />
                    </Suspense>
                  ) : effectiveNode && activeTab ? (
                    <div className="pane-manager-root min-h-0 flex-1 overflow-hidden">
                      <SplitTree
                        node={effectiveNode}
                        sessionsById={sessionsById}
                        focusedPaneId={activeTab.focusedPaneId}
                        zoomedPaneId={activeLayout.zoomedPaneId}
                        flashPaneId={focusFlashPaneId}
                        theme={config.theme}
                        fontSize={config.font_size}
                        fontFamily={config.font_family}
                        onFocusPane={focusPane}
                        onSplitPane={(paneId, dir) => void splitPaneInActiveTab(paneId, dir)}
                        onClosePane={(paneId) => void closeTargetPane(paneId)}
                        onToggleZoom={toggleZoom}
                        onUpdateRatio={updateSplit}
                        onTitleChange={updateSessionTitle}
                      />
                    </div>
                  ) : activeWorktree ? (
                    <SplitPaneLanding />
                  ) : (
                    <Landing />
                  )}
                </>
              )}
            </main>

            <RightSidebar />
          </div>
      </div>

      <StatusBar />

      {/* Palettes, Modals & Toasts */}
      <Palettes />
      <WorkspaceModals />
      <TerminalDiagnosticsModal />
      <Toaster theme={config.theme} position="bottom-right" />
    </div>
  );
}
export default App;
