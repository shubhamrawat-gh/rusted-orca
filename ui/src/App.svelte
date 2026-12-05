<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen, type UnlistenFn } from '@tauri-apps/api/event';
  import SplitTree from './lib/SplitTree.svelte';
  import {
    closePane,
    collectPaneRects,
    collectSessionIds,
    createSinglePaneTab,
    findSpatialNeighbor,
    nextLayoutId,
    reconcileLayoutWithSessions,
    splitPane,
    updateSplitRatio,
    type NavDirection,
    type SplitDirection,
    type SplitNode,
    type WorkspaceTab,
    type WorktreeLayout
  } from './lib/layout';
  import type {
    BootstrapPayload,
    EngineEvent,
    HudSnapshot,
    ProjectInfo,
    ShellOption,
    TerminalSessionInfo,
    WorktreeInfo
  } from './lib/types';

  let appName = $state('Keel');
  let protocolVersion = $state(1);
  let theme = $state<'dark' | 'light'>('dark');
  let showGitPanel = $state(false);
  let shells = $state<ShellOption[]>([]);
  let selectedShellId = $state<string>('');
  let projects = $state<ProjectInfo[]>([]);
  let worktrees = $state<WorktreeInfo[]>([]);
  let activeProjectId = $state<string | null>(null);
  let activeWorktreeId = $state<string | null>(null);
  let sessions = $state<TerminalSessionInfo[]>([]);
  let layoutsByWorktree = $state<Record<string, WorktreeLayout>>({});
  let savedLayoutJsonByWorktree: Record<string, string> = {};

  let hud = $state<HudSnapshot>({
    process_rss_bytes: 0,
    process_cpu_percent: 0,
    session_count: 0,
    total_buffer_bytes: 0
  });
  let engineOnline = $state(false);
  let lastError = $state<string | null>(null);

  // Modals and inline editing states
  let showPathDialog = $state(false);
  let manualRepoPath = $state('');
  let showCreateWt = $state(false);
  let newWtBranch = $state('');
  let newWtBase = $state('');
  let newWtLabel = $state('');
  let projectBranches = $state<string[]>([]);
  let creatingWt = $state(false);
  let renamingWtId = $state<string | null>(null);
  let renameDraft = $state('');
  let pendingForceDeleteWt = $state<{ worktree: WorktreeInfo; changedCount: number } | null>(null);

  let layoutSaveTimers = new Map<string, number>();

  const visibleWorktrees = $derived(
    activeProjectId ? worktrees.filter((w) => w.project_id === activeProjectId) : []
  );
  const currentWorktreeKey = $derived(activeWorktreeId ?? 'default');
  const activeWorktree = $derived(
    worktrees.find((w) => w.id === activeWorktreeId) ?? null
  );
  const sessionsById = $derived(new Map(sessions.map((s) => [s.id, s])));
  const activeLayout = $derived<WorktreeLayout>(
    layoutsByWorktree[currentWorktreeKey] ?? { tabs: [], activeTabId: null, zoomedPaneId: null }
  );
  const activeTab = $derived<WorkspaceTab | null>(
    activeLayout.tabs.find((t) => t.id === activeLayout.activeTabId) ??
      activeLayout.tabs[0] ??
      null
  );
  const effectiveRenderNode = $derived<SplitNode | null>(
    (() => {
      if (!activeTab) return null;
      if (activeLayout.zoomedPaneId) {
        const zoomed = collectPaneRects(activeTab.root).find(
          (l) => l.paneId === activeLayout.zoomedPaneId
        );
        if (zoomed) {
          return { kind: 'leaf', paneId: zoomed.paneId, sessionId: zoomed.sessionId };
        }
      }
      return activeTab.root;
    })()
  );

  function formatMb(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  function toggleTheme(): void {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
  }

  function schedulePersistLayout(wtKey: string, layout: WorktreeLayout, immediate = false): void {
    const json = JSON.stringify(layout);
    savedLayoutJsonByWorktree[wtKey] = json;
    if (!engineOnline) return;
    const prevTimer = layoutSaveTimers.get(wtKey);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      layoutSaveTimers.delete(wtKey);
    }
    const write = () => {
      void invoke('save_worktree_layout', { worktreeId: wtKey, layoutJson: json }).catch(() => {});
    };
    if (immediate) {
      write();
    } else {
      const handle = window.setTimeout(() => {
        layoutSaveTimers.delete(wtKey);
        write();
      }, 150);
      layoutSaveTimers.set(wtKey, handle);
    }
  }

  function setWorktreeLayout(wtKey: string, next: WorktreeLayout, immediatePersist = true): void {
    layoutsByWorktree = { ...layoutsByWorktree, [wtKey]: next };
    schedulePersistLayout(wtKey, next, immediatePersist);
  }

  function syncLayoutForWorktree(wtKey: string, allSessions: TerminalSessionInfo[]): WorktreeLayout {
    const wtSessions = allSessions.filter((s) => s.worktree_id === wtKey);
    const existing = layoutsByWorktree[wtKey];
    const raw = existing ? JSON.stringify(existing) : savedLayoutJsonByWorktree[wtKey];
    const reconciled = reconcileLayoutWithSessions(raw, wtSessions);
    layoutsByWorktree = { ...layoutsByWorktree, [wtKey]: reconciled };
    return reconciled;
  }

  async function refreshHud(): Promise<void> {
    try {
      hud = await invoke<HudSnapshot>('get_hud_snapshot');
      engineOnline = true;
    } catch {
      // Ignore outside Tauri runtime.
    }
  }

  async function refreshActiveWorktreeStatus(): Promise<void> {
    if (!engineOnline || !activeWorktreeId) return;
    try {
      const updated = await invoke<WorktreeInfo>('refresh_worktree', {
        worktreeId: activeWorktreeId
      });
      worktrees = worktrees.map((w) => (w.id === updated.id ? updated : w));
    } catch {
      // Ignore transient errors if worktree removed mid-poll.
    }
  }

  async function createSessionForWorktree(
    shellIdOverride?: string,
    worktreeOverride?: string | null
  ): Promise<TerminalSessionInfo | null> {
    if (!engineOnline) return null;
    lastError = null;
    const targetWt = worktreeOverride !== undefined ? worktreeOverride : activeWorktreeId;
    try {
      const created = await invoke<TerminalSessionInfo>('create_terminal', {
        args: {
          worktree_id: targetWt,
          cwd: null,
          shell_id: shellIdOverride ?? (selectedShellId || null),
          cols: 100,
          rows: 30,
          title: null
        }
      });
      if (!sessions.some((s) => s.id === created.id)) {
        sessions = [...sessions, created];
      }
      void refreshHud();
      return created;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      return null;
    }
  }

  async function spawnNewTab(
    shellIdOverride?: string,
    worktreeOverride?: string | null
  ): Promise<void> {
    const targetWt = worktreeOverride !== undefined ? worktreeOverride : activeWorktreeId;
    const wtKey = targetWt ?? 'default';
    const created = await createSessionForWorktree(shellIdOverride, targetWt);
    if (!created) return;
    const baseLayout =
      layoutsByWorktree[wtKey] ?? reconcileLayoutWithSessions(savedLayoutJsonByWorktree[wtKey], []);
    const newTab = createSinglePaneTab(created.id, created.title);
    setWorktreeLayout(wtKey, {
      tabs: [...baseLayout.tabs, newTab],
      activeTabId: newTab.id,
      zoomedPaneId: null
    });
  }

  async function splitFocusedOrTargetPane(
    direction: SplitDirection,
    targetPaneId?: string
  ): Promise<void> {
    const tab = activeTab;
    if (!tab) {
      await spawnNewTab();
      return;
    }
    const paneToSplit = targetPaneId ?? tab.focusedPaneId;
    const created = await createSessionForWorktree(undefined, activeWorktreeId);
    if (!created) return;

    const newPaneId = nextLayoutId('pane');
    const updatedRoot = splitPane(tab.root, paneToSplit, direction, created.id, newPaneId);
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, root: updatedRoot, focusedPaneId: newPaneId } : t
    );
    setWorktreeLayout(currentWorktreeKey, {
      tabs: updatedTabs,
      activeTabId: tab.id,
      zoomedPaneId: null
    });
  }

  async function closeTargetPane(paneId: string): Promise<void> {
    const tab = activeTab;
    if (!tab) return;
    const leaf = collectPaneRects(tab.root).find((l) => l.paneId === paneId);
    const nextRoot = closePane(tab.root, paneId);

    if (leaf) {
      try {
        await invoke('close_terminal', { sessionId: leaf.sessionId });
      } catch {
        // Session may already have exited cleanly.
      }
      sessions = sessions.filter((s) => s.id !== leaf.sessionId);
    }

    if (!nextRoot) {
      const remainingTabs = activeLayout.tabs.filter((t) => t.id !== tab.id);
      const nextActiveTabId =
        activeLayout.activeTabId === tab.id
          ? (remainingTabs[0]?.id ?? null)
          : activeLayout.activeTabId;
      setWorktreeLayout(currentWorktreeKey, {
        tabs: remainingTabs,
        activeTabId: nextActiveTabId,
        zoomedPaneId: null
      });
    } else {
      const remainingLeaves = collectPaneRects(nextRoot);
      const nextFocus =
        tab.focusedPaneId === paneId || !remainingLeaves.some((l) => l.paneId === tab.focusedPaneId)
          ? (remainingLeaves[0]?.paneId ?? paneId)
          : tab.focusedPaneId;
      const updatedTabs = activeLayout.tabs.map((t) =>
        t.id === tab.id ? { ...t, root: nextRoot, focusedPaneId: nextFocus } : t
      );
      setWorktreeLayout(currentWorktreeKey, {
        tabs: updatedTabs,
        activeTabId: tab.id,
        zoomedPaneId: activeLayout.zoomedPaneId === paneId ? null : activeLayout.zoomedPaneId
      });
    }
    void refreshHud();
  }

  async function closeTab(tabId: string): Promise<void> {
    const tab = activeLayout.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const sessionIds = collectSessionIds(tab.root);
    for (const sid of sessionIds) {
      try {
        await invoke('close_terminal', { sessionId: sid });
      } catch {
        // Ignore already-closed backend sessions.
      }
    }
    const idSet = new Set(sessionIds);
    sessions = sessions.filter((s) => !idSet.has(s.id));

    const idx = activeLayout.tabs.findIndex((t) => t.id === tabId);
    const remainingTabs = activeLayout.tabs.filter((t) => t.id !== tabId);
    const nextActiveTabId =
      activeLayout.activeTabId === tabId
        ? (remainingTabs[Math.min(Math.max(idx, 0), remainingTabs.length - 1)]?.id ?? null)
        : activeLayout.activeTabId;

    setWorktreeLayout(currentWorktreeKey, {
      tabs: remainingTabs,
      activeTabId: nextActiveTabId,
      zoomedPaneId: null
    });
    void refreshHud();
  }

  function selectTab(tabId: string): void {
    setWorktreeLayout(currentWorktreeKey, {
      ...activeLayout,
      activeTabId: tabId,
      zoomedPaneId: null
    });
  }

  function focusPane(paneId: string): void {
    const tab = activeTab;
    if (!tab || tab.focusedPaneId === paneId) return;
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, focusedPaneId: paneId } : t
    );
    setWorktreeLayout(
      currentWorktreeKey,
      { ...activeLayout, tabs: updatedTabs },
      false
    );
  }

  function navigatePane(direction: NavDirection): void {
    const tab = activeTab;
    if (!tab || activeLayout.zoomedPaneId) return;
    const neighbor = findSpatialNeighbor(tab.root, tab.focusedPaneId, direction);
    if (neighbor) {
      focusPane(neighbor);
    }
  }

  function toggleZoom(paneId?: string): void {
    const tab = activeTab;
    if (!tab) return;
    const target = paneId ?? tab.focusedPaneId;
    if (collectPaneRects(tab.root).length <= 1 && !activeLayout.zoomedPaneId) {
      return;
    }
    const nextZoom = activeLayout.zoomedPaneId === target ? null : target;
    setWorktreeLayout(currentWorktreeKey, { ...activeLayout, zoomedPaneId: nextZoom });
  }

  function updatePaneSplitRatio(splitId: string, ratio: number): void {
    const tab = activeTab;
    if (!tab) return;
    const updatedRoot = updateSplitRatio(tab.root, splitId, ratio);
    const updatedTabs = activeLayout.tabs.map((t) =>
      t.id === tab.id ? { ...t, root: updatedRoot } : t
    );
    setWorktreeLayout(
      currentWorktreeKey,
      { ...activeLayout, tabs: updatedTabs },
      false
    );
  }

  function cycleTabs(delta: 1 | -1): void {
    if (activeLayout.tabs.length <= 1) return;
    const idx = activeLayout.tabs.findIndex((t) => t.id === activeTab?.id);
    const nextIdx = (idx + delta + activeLayout.tabs.length) % activeLayout.tabs.length;
    const nextTab = activeLayout.tabs[nextIdx];
    if (nextTab) {
      selectTab(nextTab.id);
    }
  }

  async function selectWorktree(wtId: string): Promise<void> {
    activeWorktreeId = wtId;
    const layout = syncLayoutForWorktree(wtId, sessions);
    if (layout.tabs.length === 0) {
      await spawnNewTab(undefined, wtId);
    }
    void refreshActiveWorktreeStatus();
  }

  async function selectProject(projectId: string): Promise<void> {
    activeProjectId = projectId;
    lastError = null;
    try {
      projects = await invoke<ProjectInfo[]>('touch_project', { projectId });
      const projectWts = await invoke<WorktreeInfo[]>('list_worktrees', { projectId });
      const otherWts = worktrees.filter((w) => w.project_id !== projectId);
      worktrees = [...otherWts, ...projectWts];
      if (projectWts.length > 0) {
        const preferred = projectWts.find((w) => w.is_main) ?? projectWts[0];
        await selectWorktree(preferred.id);
      } else {
        activeWorktreeId = null;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function addProjectByPath(path: string): Promise<void> {
    lastError = null;
    try {
      const added = await invoke<ProjectInfo>('add_project', { path });
      projects = await invoke<ProjectInfo[]>('list_projects');
      showPathDialog = false;
      manualRepoPath = '';
      await selectProject(added.id);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function pickAndAddProject(): Promise<void> {
    if (!engineOnline) return;
    lastError = null;
    try {
      const picked = await invoke<string | null>('pick_project_folder');
      if (picked) {
        await addProjectByPath(picked);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function removeProject(projectId: string): Promise<void> {
    lastError = null;
    try {
      await invoke('remove_project', { projectId });
      const removedWtIds = new Set(
        worktrees.filter((w) => w.project_id === projectId).map((w) => w.id)
      );
      projects = projects.filter((p) => p.id !== projectId);
      worktrees = worktrees.filter((w) => w.project_id !== projectId);
      sessions = sessions.filter((s) => !removedWtIds.has(s.worktree_id));
      for (const wtId of removedWtIds) {
        delete savedLayoutJsonByWorktree[wtId];
      }
      if (activeProjectId === projectId) {
        if (projects.length > 0) {
          await selectProject(projects[0].id);
        } else {
          activeProjectId = null;
          activeWorktreeId = null;
          syncLayoutForWorktree('default', sessions);
        }
      }
      void refreshHud();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function openCreateWorktreeModal(): Promise<void> {
    if (!activeProjectId) return;
    lastError = null;
    newWtBranch = '';
    newWtLabel = '';
    try {
      projectBranches = await invoke<string[]>('list_project_branches', {
        projectId: activeProjectId
      });
      newWtBase = projectBranches[0] ?? '';
    } catch {
      projectBranches = [];
      newWtBase = '';
    }
    showCreateWt = true;
  }

  async function submitCreateWorktree(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    if (!activeProjectId || !newWtBranch.trim() || creatingWt) return;
    creatingWt = true;
    lastError = null;
    try {
      const created = await invoke<WorktreeInfo>('create_worktree', {
        projectId: activeProjectId,
        branch: newWtBranch.trim(),
        baseRef: newWtBase.trim() || null,
        label: newWtLabel.trim() || null
      });
      worktrees = [...worktrees.filter((w) => w.id !== created.id), created];
      showCreateWt = false;
      await selectWorktree(created.id);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      creatingWt = false;
    }
  }

  function startRenameWorktree(wt: WorktreeInfo): void {
    renamingWtId = wt.id;
    renameDraft = wt.label;
  }

  async function commitRenameWorktree(wtId: string): Promise<void> {
    const trimmed = renameDraft.trim();
    renamingWtId = null;
    if (!trimmed) return;
    lastError = null;
    try {
      const updated = await invoke<WorktreeInfo>('rename_worktree', {
        worktreeId: wtId,
        label: trimmed
      });
      worktrees = worktrees.map((w) => (w.id === updated.id ? updated : w));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function requestDeleteWorktree(wt: WorktreeInfo, force = false): Promise<void> {
    lastError = null;
    try {
      await invoke('delete_worktree', { worktreeId: wt.id, force });
      pendingForceDeleteWt = null;
      worktrees = worktrees.filter((w) => w.id !== wt.id);
      sessions = sessions.filter((s) => s.worktree_id !== wt.id);
      delete savedLayoutJsonByWorktree[wt.id];
      if (activeWorktreeId === wt.id) {
        const siblings = worktrees.filter((w) => w.project_id === wt.project_id);
        if (siblings.length > 0) {
          await selectWorktree(siblings[0].id);
        } else {
          activeWorktreeId = null;
        }
      }
      void refreshHud();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const dirtyMatch = /^DIRTY_WORKTREE:(\d+):/.exec(msg);
      if (dirtyMatch && !force) {
        pendingForceDeleteWt = {
          worktree: wt,
          changedCount: Number.parseInt(dirtyMatch[1], 10)
        };
      } else {
        lastError = msg;
      }
    }
  }

  function handleTitleChange(sessionId: string, title: string): void {
    sessions = sessions.map((s) => (s.id === sessionId ? { ...s, title } : s));
    const session = sessions.find((s) => s.id === sessionId);
    if (!session) return;
    const wtLayout = layoutsByWorktree[session.worktree_id];
    if (!wtLayout) return;
    let changed = false;
    const updatedTabs = wtLayout.tabs.map((t) => {
      const leaves = collectPaneRects(t.root);
      if (leaves.length === 1 && leaves[0].sessionId === sessionId && t.title !== title) {
        changed = true;
        return { ...t, title };
      }
      return t;
    });
    if (changed) {
      setWorktreeLayout(session.worktree_id, { ...wtLayout, tabs: updatedTabs }, false);
    }
  }

  function handleEngineEvent(event: EngineEvent): void {
    if (event.kind === 'session_created') {
      if (!sessions.some((s) => s.id === event.session.id)) {
        sessions = [...sessions, event.session];
        syncLayoutForWorktree(event.session.worktree_id, sessions);
      }
      void refreshHud();
    } else if (event.kind === 'session_closed') {
      if (event.exit_code !== null) {
        sessions = sessions.map((s) =>
          s.id === event.session_id ? { ...s, agent_status: 'exited' } : s
        );
      } else {
        const removed = sessions.find((s) => s.id === event.session_id);
        sessions = sessions.filter((s) => s.id !== event.session_id);
        if (removed) {
          syncLayoutForWorktree(removed.worktree_id, sessions);
        }
      }
      void refreshHud();
    } else if (event.kind === 'worktree_updated') {
      worktrees = worktrees.some((w) => w.id === event.worktree.id)
        ? worktrees.map((w) => (w.id === event.worktree.id ? event.worktree : w))
        : [...worktrees, event.worktree];
    } else if (event.kind === 'hud_updated') {
      hud = event.hud;
    }
  }

  onMount(() => {
    let alive = true;
    let unlistenEvents: UnlistenFn | null = null;

    const handleGlobalKeydown = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.shiftKey && ev.code === 'KeyT') {
        ev.preventDefault();
        void spawnNewTab();
      } else if (mod && ev.shiftKey && ev.code === 'KeyW') {
        ev.preventDefault();
        if (activeTab) {
          void closeTargetPane(activeTab.focusedPaneId);
        }
      } else if (mod && ev.shiftKey && ev.code === 'KeyD') {
        ev.preventDefault();
        void splitFocusedOrTargetPane('horizontal');
      } else if (mod && ev.shiftKey && ev.code === 'KeyE') {
        ev.preventDefault();
        void splitFocusedOrTargetPane('vertical');
      } else if (mod && ev.shiftKey && ev.code === 'KeyZ') {
        ev.preventDefault();
        toggleZoom();
      } else if (mod && ev.altKey && ev.code === 'ArrowLeft') {
        ev.preventDefault();
        navigatePane('left');
      } else if (mod && ev.altKey && ev.code === 'ArrowRight') {
        ev.preventDefault();
        navigatePane('right');
      } else if (mod && ev.altKey && ev.code === 'ArrowUp') {
        ev.preventDefault();
        navigatePane('up');
      } else if (mod && ev.altKey && ev.code === 'ArrowDown') {
        ev.preventDefault();
        navigatePane('down');
      } else if (ev.ctrlKey && ev.code === 'Tab') {
        ev.preventDefault();
        cycleTabs(ev.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keydown', handleGlobalKeydown);

    const init = async () => {
      try {
        unlistenEvents = await listen<EngineEvent>('keel://engine-event', (msg) => {
          if (alive) {
            handleEngineEvent(msg.payload);
          }
        });
      } catch {
        // Ignore outside Tauri runtime.
      }

      try {
        const data = await invoke<BootstrapPayload>('get_bootstrap');
        if (!alive) return;
        appName = data.app_name;
        protocolVersion = data.protocol_version;
        theme = data.theme;
        hud = data.hud;
        shells = data.shells;
        selectedShellId =
          data.shells.find((s) => s.is_default)?.id ?? data.shells[0]?.id ?? '';
        projects = data.projects;
        worktrees = data.worktrees;
        sessions = data.sessions;
        savedLayoutJsonByWorktree = { ...data.layouts };
        engineOnline = true;
        document.documentElement.dataset.theme = theme;

        if (data.projects.length > 0) {
          activeProjectId = data.projects[0].id;
          const projWts = data.worktrees.filter((w) => w.project_id === data.projects[0].id);
          const firstWt = projWts.find((w) => w.is_main) ?? projWts[0];
          if (firstWt) {
            await selectWorktree(firstWt.id);
          }
        } else {
          const layout = syncLayoutForWorktree('default', data.sessions);
          if (layout.tabs.length === 0) {
            await spawnNewTab();
          }
        }
      } catch {
        engineOnline = false;
      }
    };
    void init();

    const hudTimer = window.setInterval(() => {
      if (alive) {
        void refreshHud();
      }
    }, 2000);

    const gitTimer = window.setInterval(() => {
      if (alive) {
        void refreshActiveWorktreeStatus();
      }
    }, 4000);

    return () => {
      alive = false;
      window.clearInterval(hudTimer);
      window.clearInterval(gitTimer);
      window.removeEventListener('keydown', handleGlobalKeydown);
      for (const timer of layoutSaveTimers.values()) {
        window.clearTimeout(timer);
      }
      if (unlistenEvents) {
        unlistenEvents();
      }
    };
  });
</script>

<div class="workbench">
  <aside class="sidebar" aria-label="Projects and worktrees">
    <header class="pane-header">
      <div class="brand">
        <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
          <rect
            x="8"
            y="8"
            width="112"
            height="112"
            rx="24"
            fill="var(--bg-canvas)"
            stroke="var(--border-default)"
            stroke-width="6"
          />
          <path
            d="M64 24L98 62L64 104L30 62L64 24Z"
            fill="var(--bg-elevated)"
            stroke="var(--border-strong)"
            stroke-width="5"
          />
          <path d="M64 24V104" stroke="var(--accent)" stroke-width="8" stroke-linecap="round" />
          <circle cx="64" cy="62" r="8" fill="var(--accent)" />
        </svg>
        <span>{appName}</span>
      </div>
      <div class="header-actions">
        <button class="icon-btn" type="button" onclick={toggleTheme} aria-label="Toggle theme">
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </header>

    <div class="sidebar-body">
      <div class="section-row">
        <p class="section-label">Projects</p>
        <div class="inline-actions">
          <button
            class="icon-btn"
            type="button"
            onclick={() => (showPathDialog = !showPathDialog)}
            title="Add repository by path"
            disabled={!engineOnline}
          >
            Path
          </button>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void pickAndAddProject()}
            title="Open Git repository folder"
            disabled={!engineOnline}
          >
            + Add
          </button>
        </div>
      </div>

      {#if showPathDialog}
        <form
          class="path-form"
          onsubmit={(ev) => {
            ev.preventDefault();
            if (manualRepoPath.trim()) {
              void addProjectByPath(manualRepoPath);
            }
          }}
        >
          <input
            class="compact-input"
            type="text"
            placeholder="C:\path\to\git\repo"
            bind:value={manualRepoPath}
          />
          <button class="icon-btn" type="submit">Add</button>
        </form>
      {/if}

      {#if projects.length === 0}
        <div class="empty-hint">
          Add a local Git repository to manage isolated agent worktrees.
        </div>
      {:else}
        <ul class="item-list">
          {#each projects as proj (proj.id)}
            <li class="item-row" class:active={proj.id === activeProjectId}>
              <button
                type="button"
                class="item-main"
                title={proj.path}
                onclick={() => void selectProject(proj.id)}
              >
                <span class="item-title">{proj.name}</span>
              </button>
              <button
                type="button"
                class="item-action"
                title="Remove project from list"
                aria-label={`Remove ${proj.name}`}
                onclick={() => void removeProject(proj.id)}
              >
                ×
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      {#if activeProjectId}
        <div class="section-row section-spaced">
          <p class="section-label">Worktrees</p>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void openCreateWorktreeModal()}
            title="Create worktree on a new branch"
            disabled={!engineOnline}
          >
            + Worktree
          </button>
        </div>

        <ul class="item-list">
          {#each visibleWorktrees as wt (wt.id)}
            {@const wtSessionCount = sessions.filter((s) => s.worktree_id === wt.id).length}
            <li class="wt-card" class:active={wt.id === activeWorktreeId}>
              {#if renamingWtId === wt.id}
                <form
                  class="rename-form"
                  onsubmit={(ev) => {
                    ev.preventDefault();
                    void commitRenameWorktree(wt.id);
                  }}
                >
                  <input
                    class="compact-input"
                    type="text"
                    bind:value={renameDraft}
                    onkeydown={(e) => {
                      if (e.key === 'Escape') renamingWtId = null;
                    }}
                  />
                  <button class="icon-btn" type="submit">Save</button>
                </form>
              {:else}
                <div class="wt-top">
                  <button
                    type="button"
                    class="wt-select"
                    title={wt.path}
                    onclick={() => void selectWorktree(wt.id)}
                  >
                    <span
                      class="status-dot"
                      class:dirty={wt.status.dirty}
                      aria-hidden="true"
                    ></span>
                    <span class="item-title">{wt.label}</span>
                  </button>
                  <div class="wt-actions">
                    {#if wtSessionCount > 0}
                      <span class="badge-count" title="Active terminals">{wtSessionCount}</span>
                    {/if}
                    <button
                      type="button"
                      class="item-action"
                      title="Rename worktree"
                      onclick={() => startRenameWorktree(wt)}
                    >
                      ✎
                    </button>
                    {#if !wt.is_main}
                      <button
                        type="button"
                        class="item-action"
                        title="Delete worktree"
                        aria-label={`Delete ${wt.label}`}
                        onclick={() => void requestDeleteWorktree(wt, false)}
                      >
                        ×
                      </button>
                    {/if}
                  </div>
                </div>
                <div class="wt-meta">
                  <span class="wt-branch">{wt.branch}</span>
                  {#if wt.status.ahead > 0 || wt.status.behind > 0}
                    <span class="wt-sync">
                      {wt.status.ahead > 0 ? `↑${wt.status.ahead}` : ''}
                      {wt.status.behind > 0 ? `↓${wt.status.behind}` : ''}
                    </span>
                  {/if}
                  {#if wt.status.changed_files > 0}
                    <span class="wt-dirty">{wt.status.changed_files} changed</span>
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </aside>

  <main class="workspace" aria-label="Terminal workspace">
    <div class="tabbar">
      {#if activeWorktree}
        <span class="active-wt-pill" title={activeWorktree.path}>{activeWorktree.label}</span>
      {/if}
      <div class="tabs-scroll" role="tablist" aria-label="Terminal tabs">
        {#each activeLayout.tabs as tab (tab.id)}
          {@const leafIds = collectSessionIds(tab.root)}
          {@const allExited =
            leafIds.length > 0 &&
            leafIds.every((id) => sessionsById.get(id)?.agent_status === 'exited')}
          <div class="tab" class:active={tab.id === activeTab?.id} role="presentation">
            <button
              type="button"
              role="tab"
              aria-selected={tab.id === activeTab?.id}
              class="tab-select"
              onclick={() => selectTab(tab.id)}
            >
              <span class="status-dot" class:exited={allExited} aria-hidden="true"></span>
              <span class="tab-label">{tab.title}</span>
              {#if leafIds.length > 1}
                <span class="tab-pane-count">{leafIds.length}</span>
              {/if}
            </button>
            <button
              type="button"
              class="tab-close"
              aria-label={`Close ${tab.title}`}
              onclick={() => void closeTab(tab.id)}
            >
              ×
            </button>
          </div>
        {/each}
      </div>

      <div class="tabbar-controls">
        {#if activeLayout.zoomedPaneId}
          <button
            class="zoom-pill"
            type="button"
            onclick={() => toggleZoom()}
            title="Restore split view (Ctrl+Shift+Z)"
          >
            Zoomed ⤢
          </button>
        {/if}
        {#if activeTab}
          <button
            class="icon-btn"
            type="button"
            onclick={() => void splitFocusedOrTargetPane('horizontal')}
            title="Split Right (Ctrl+Shift+D)"
            disabled={!engineOnline}
          >
            ◫ Split R
          </button>
          <button
            class="icon-btn"
            type="button"
            onclick={() => void splitFocusedOrTargetPane('vertical')}
            title="Split Down (Ctrl+Shift+E)"
            disabled={!engineOnline}
          >
            ⊟ Split D
          </button>
        {/if}
        {#if shells.length > 0}
          <select class="shell-select" aria-label="Shell profile" bind:value={selectedShellId}>
            {#each shells as shell (shell.id)}
              <option value={shell.id}>{shell.label}</option>
            {/each}
          </select>
        {/if}
        <button
          class="icon-btn"
          type="button"
          onclick={() => void spawnNewTab()}
          title="New terminal tab (Ctrl+Shift+T)"
          disabled={!engineOnline}
        >
          + Tab
        </button>
        <button
          class="icon-btn"
          type="button"
          onclick={() => (showGitPanel = !showGitPanel)}
          aria-label="Toggle git panel"
        >
          Git
        </button>
      </div>
    </div>

    {#if lastError}
      <div class="error-banner" role="alert">
        <span>{lastError}</span>
        <button class="banner-dismiss" type="button" onclick={() => (lastError = null)}>×</button>
      </div>
    {/if}

    {#if activeTab && effectiveRenderNode}
      <div class="terminal-viewport">
        {#key activeTab.id}
          <SplitTree
            node={effectiveRenderNode}
            {sessionsById}
            focusedPaneId={activeTab.focusedPaneId}
            isSplitRoot={effectiveRenderNode.kind === 'split'}
            {theme}
            onFocusPane={focusPane}
            onSplitPane={(paneId, dir) => void splitFocusedOrTargetPane(dir, paneId)}
            onClosePane={(paneId) => void closeTargetPane(paneId)}
            onToggleZoom={toggleZoom}
            onRatioChange={updatePaneSplitRatio}
            onTitleChange={handleTitleChange}
          />
        {/key}
      </div>
    {:else}
      <section class="stage">
        <div class="hero-card">
          <h1>{appName} Workbench</h1>
          <p class="subtitle">
            Rust-native parallel agent workbench (protocol v{protocolVersion}).
          </p>
          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">Engine</span>
              <span class="meta-value">{engineOnline ? 'Connected' : 'Browser preview'}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">New Tab / Split</span>
              <span class="meta-value">
                <kbd>Ctrl+Shift+T</kbd> / <kbd>Ctrl+Shift+D</kbd>
              </span>
            </div>
          </div>
        </div>
      </section>
    {/if}
  </main>

  {#if showGitPanel}
    <aside class="inspector" aria-label="Git status panel">
      <header class="pane-header">
        <span class="section-label">Source Control</span>
      </header>
      <div class="sidebar-body">
        {#if activeWorktree}
          <div class="empty-hint">
            Branch <code>{activeWorktree.branch}</code> — {activeWorktree.status.changed_files}
            changed file(s). Detailed diff staging arrives in M5.
          </div>
        {:else}
          <div class="empty-hint">Select a project worktree to inspect git changes.</div>
        {/if}
      </div>
    </aside>
  {/if}

  <footer class="statusbar" aria-label="Resource status bar">
    <span class="hud-item">Engine: {engineOnline ? 'online' : 'preview'}</span>
    <span class="hud-sep">|</span>
    <span class="hud-item">Sessions: {hud.session_count}</span>
    <span class="hud-sep">|</span>
    <span class="hud-item">Buffers: {formatMb(hud.total_buffer_bytes)} MiB</span>
    <span class="hud-sep">|</span>
    <span class="hud-item">RSS: {formatMb(hud.process_rss_bytes)} MiB</span>
    <span class="hud-sep">|</span>
    <span class="hud-item">CPU: {hud.process_cpu_percent.toFixed(1)}%</span>
  </footer>
</div>

{#if showCreateWt}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="create-wt-title">
      <form class="modal-form" onsubmit={submitCreateWorktree}>
        <h2 id="create-wt-title">Create Worktree</h2>
        <label class="field">
          <span>New branch name</span>
          <input
            class="modal-input"
            type="text"
            placeholder="feat/agent-task"
            bind:value={newWtBranch}
            required
          />
        </label>
        <label class="field">
          <span>Base branch</span>
          {#if projectBranches.length > 0}
            <select class="modal-input" bind:value={newWtBase}>
              {#each projectBranches as br (br)}
                <option value={br}>{br}</option>
              {/each}
            </select>
          {:else}
            <input class="modal-input" type="text" placeholder="HEAD" bind:value={newWtBase} />
          {/if}
        </label>
        <label class="field">
          <span>Display label (optional)</span>
          <input
            class="modal-input"
            type="text"
            placeholder="Defaults to branch name"
            bind:value={newWtLabel}
          />
        </label>
        <div class="modal-actions">
          <button class="icon-btn" type="button" onclick={() => (showCreateWt = false)}>
            Cancel
          </button>
          <button class="primary-btn" type="submit" disabled={creatingWt || !newWtBranch.trim()}>
            {creatingWt ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

{#if pendingForceDeleteWt}
  {@const pending = pendingForceDeleteWt}
  <div class="modal-backdrop" role="presentation">
    <div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="delete-wt-title">
      <h2 id="delete-wt-title">Uncommitted Changes</h2>
      <p class="subtitle">
        Worktree <strong>{pending.worktree.label}</strong> has {pending.changedCount} uncommitted
        change(s). Deleting with force will permanently discard local changes inside this worktree.
      </p>
      <div class="modal-actions">
        <button class="icon-btn" type="button" onclick={() => (pendingForceDeleteWt = null)}>
          Cancel
        </button>
        <button
          class="danger-btn"
          type="button"
          onclick={() => void requestDeleteWorktree(pending.worktree, true)}
        >
          Force Delete
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  :global(html, body, #app) {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: var(--font-size-base);
    overflow: hidden;
  }

  :global(*:focus-visible) {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }

  .workbench {
    display: grid;
    grid-template-columns: var(--sidebar-width) 1fr auto;
    grid-template-rows: 1fr var(--statusbar-height);
    width: 100%;
    height: 100%;
  }

  .sidebar {
    grid-row: 1;
    grid-column: 1;
    background: var(--bg-sidebar);
    border-right: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .workspace {
    grid-row: 1;
    grid-column: 2;
    background: var(--bg-canvas);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .inspector {
    grid-row: 1;
    grid-column: 3;
    width: var(--inspector-width);
    background: var(--bg-sidebar);
    border-left: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .statusbar {
    grid-row: 2;
    grid-column: 1 / -1;
    background: var(--bg-surface);
    border-top: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .pane-header,
  .tabbar {
    height: var(--tabbar-height);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    flex-shrink: 0;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: 600;
    color: var(--text-primary);
  }

  .brand-mark {
    width: 18px;
    height: 18px;
  }

  .section-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .section-spaced {
    margin-top: var(--space-3);
  }

  .inline-actions {
    display: flex;
    gap: 4px;
  }

  .section-label {
    margin: 0;
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-muted);
    font-weight: 600;
  }

  .sidebar-body {
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
    min-height: 0;
  }

  .path-form,
  .rename-form {
    display: flex;
    gap: 4px;
    align-items: center;
  }

  .compact-input {
    flex: 1;
    min-width: 0;
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 3px 6px;
    font-size: var(--text-xs);
    font-family: var(--font-mono);
  }

  .item-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .item-row {
    display: flex;
    align-items: center;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
  }

  .item-row:hover,
  .wt-card:hover {
    background: var(--bg-hover);
  }

  .item-row.active,
  .wt-card.active {
    background: var(--bg-active);
    border-color: var(--border-subtle);
  }

  .item-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    padding: 5px 8px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .item-row.active .item-main {
    color: var(--text-primary);
    font-weight: 500;
  }

  .item-title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-action {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px 5px;
    font-size: var(--text-xs);
    border-radius: var(--radius-sm);
  }

  .item-action:hover {
    color: var(--text-primary);
    background: var(--bg-elevated);
  }

  .wt-card {
    padding: 5px 7px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .wt-top {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .wt-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .wt-card.active .wt-select {
    color: var(--text-primary);
    font-weight: 500;
  }

  .wt-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .wt-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 13px;
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
  }

  .wt-branch {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wt-sync {
    color: var(--accent);
  }

  .wt-dirty {
    color: var(--git-modified);
  }

  .badge-count {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-secondary);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-pill);
    padding: 0 5px;
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-pill);
    background: var(--accent);
    flex-shrink: 0;
  }

  .status-dot.dirty {
    background: var(--git-modified);
  }

  .status-dot.exited {
    background: var(--status-idle);
  }

  .empty-hint {
    font-size: var(--text-sm);
    color: var(--text-muted);
    line-height: var(--line-height-base);
  }

  .active-wt-pill {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--accent);
    background: var(--accent-muted);
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tabs-scroll {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
  }

  .tab {
    display: flex;
    align-items: center;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    max-width: 190px;
  }

  .tab.active {
    background: var(--bg-active);
    border-color: var(--border-subtle);
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .tab-select {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px 4px 8px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    cursor: pointer;
    min-width: 0;
  }

  .tab.active .tab-select {
    color: var(--text-primary);
  }

  .tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tab-pane-count {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
    background: var(--bg-elevated);
    border-radius: var(--radius-sm);
    padding: 0 4px;
  }

  .tab-close {
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px 6px 2px 2px;
    font-size: var(--text-sm);
    line-height: 1;
  }

  .tab-close:hover {
    color: var(--text-primary);
  }

  .tabbar-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .zoom-pill {
    background: var(--accent-muted);
    color: var(--accent);
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .shell-select {
    background: var(--bg-elevated);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 2px 6px;
    font-size: var(--text-xs);
    font-family: var(--font-sans);
  }

  .icon-btn {
    background: transparent;
    color: var(--text-secondary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 2px 8px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .icon-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .primary-btn {
    background: var(--accent);
    color: var(--text-inverse);
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 12px;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .primary-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .danger-btn {
    background: var(--status-error);
    color: #ffffff;
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 12px;
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .terminal-viewport {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: color-mix(in srgb, var(--status-error) 18%, var(--bg-surface));
    border-bottom: 1px solid var(--status-error);
    color: var(--text-primary);
    padding: 4px 12px;
    font-size: var(--text-xs);
  }

  .banner-dismiss {
    background: transparent;
    border: none;
    color: var(--text-primary);
    cursor: pointer;
    font-size: var(--text-sm);
  }

  .stage {
    flex: 1;
    display: grid;
    place-items: center;
    padding: var(--space-6);
    background: var(--bg-terminal);
  }

  .hero-card {
    max-width: 480px;
    padding: var(--space-5);
    background: var(--bg-surface);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-lg);
  }

  h1,
  h2 {
    margin: 0 0 var(--space-2);
    font-size: var(--text-lg);
  }

  .subtitle {
    margin: 0 0 var(--space-4);
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }

  .meta-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
  }

  .meta-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--space-2);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }

  .meta-label {
    font-size: var(--text-2xs);
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .meta-value {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }

  kbd {
    background: var(--bg-canvas);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 1px 4px;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .hud-sep {
    color: var(--border-strong);
  }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgba(0, 0, 0, 0.55);
    display: grid;
    place-items: center;
  }

  .modal-card {
    width: min(420px, 92vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: var(--space-4);
    box-shadow: var(--shadow-floating);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .modal-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .modal-input {
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    font-size: var(--text-sm);
    font-family: var(--font-mono);
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
