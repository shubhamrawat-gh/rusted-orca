<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen, type UnlistenFn } from '@tauri-apps/api/event';
  import TerminalPane from './lib/TerminalPane.svelte';
  import type {
    BootstrapPayload,
    EngineEvent,
    HudSnapshot,
    ShellOption,
    TerminalSessionInfo
  } from './lib/types';

  let appName = $state('Keel');
  let protocolVersion = $state(1);
  let theme = $state<'dark' | 'light'>('dark');
  let showGitPanel = $state(false);
  let shells = $state<ShellOption[]>([]);
  let selectedShellId = $state<string>('');
  let sessions = $state<TerminalSessionInfo[]>([]);
  let activeSessionId = $state<string | null>(null);
  let hud = $state<HudSnapshot>({
    process_rss_bytes: 0,
    process_cpu_percent: 0,
    session_count: 0,
    total_buffer_bytes: 0
  });
  let engineOnline = $state(false);
  let lastError = $state<string | null>(null);

  const activeSession = $derived(
    sessions.find((session) => session.id === activeSessionId) ?? null
  );

  function formatMb(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  function toggleTheme(): void {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
  }

  async function refreshHud(): Promise<void> {
    try {
      hud = await invoke<HudSnapshot>('get_hud_snapshot');
      engineOnline = true;
    } catch {
      // Ignore when previewed outside Tauri runtime.
    }
  }

  async function spawnTerminal(shellIdOverride?: string): Promise<void> {
    if (!engineOnline) return;
    lastError = null;
    try {
      const created = await invoke<TerminalSessionInfo>('create_terminal', {
        args: {
          worktree_id: null,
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
      activeSessionId = created.id;
      void refreshHud();
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  async function closeTerminal(sessionId: string): Promise<void> {
    if (!engineOnline) return;
    try {
      await invoke('close_terminal', { sessionId });
    } catch {
      // Fall through to remove closed local entry.
    }
    const idx = sessions.findIndex((s) => s.id === sessionId);
    const remaining = sessions.filter((s) => s.id !== sessionId);
    sessions = remaining;
    if (activeSessionId === sessionId) {
      if (remaining.length === 0) {
        activeSessionId = null;
      } else {
        const nextIdx = Math.min(Math.max(idx, 0), remaining.length - 1);
        activeSessionId = remaining[nextIdx]?.id ?? null;
      }
    }
    void refreshHud();
  }

  function handleTitleChange(sessionId: string, title: string): void {
    sessions = sessions.map((s) => (s.id === sessionId ? { ...s, title } : s));
  }

  function handleEngineEvent(event: EngineEvent): void {
    if (event.kind === 'session_created') {
      if (!sessions.some((s) => s.id === event.session.id)) {
        sessions = [...sessions, event.session];
      }
      void refreshHud();
    } else if (event.kind === 'session_closed') {
      if (event.exit_code !== null) {
        sessions = sessions.map((s) =>
          s.id === event.session_id ? { ...s, agent_status: 'exited' } : s
        );
      } else {
        sessions = sessions.filter((s) => s.id !== event.session_id);
      }
      void refreshHud();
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
        void spawnTerminal();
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
        // Ignore when previewed in plain browser without Tauri runtime.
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
        sessions = data.sessions;
        engineOnline = true;
        document.documentElement.dataset.theme = theme;

        if (data.sessions.length > 0) {
          activeSessionId = data.sessions[0].id;
        } else {
          await spawnTerminal();
        }
      } catch {
        engineOnline = false;
      }
    };
    void init();

    const timer = window.setInterval(() => {
      if (alive) {
        void refreshHud();
      }
    }, 2000);

    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('keydown', handleGlobalKeydown);
      if (unlistenEvents) {
        unlistenEvents();
      }
    };
  });
</script>

<div class="workbench">
  <aside class="sidebar" aria-label="Projects and sessions">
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
        <p class="section-label">Terminals</p>
        <button
          class="icon-btn"
          type="button"
          onclick={() => void spawnTerminal()}
          title="New terminal (Ctrl+Shift+T)"
          disabled={!engineOnline}
        >
          + New
        </button>
      </div>

      {#if sessions.length === 0}
        <div class="empty-hint">
          {engineOnline ? 'Open a terminal session above.' : 'Running in preview mode.'}
        </div>
      {:else}
        <ul class="session-list">
          {#each sessions as session (session.id)}
            <li>
              <button
                type="button"
                class="session-item"
                class:active={session.id === activeSessionId}
                onclick={() => (activeSessionId = session.id)}
              >
                <span
                  class="status-dot"
                  class:exited={session.agent_status === 'exited'}
                  aria-hidden="true"
                ></span>
                <span class="session-name">{session.title}</span>
                <span class="session-shell">{session.shell}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      <p class="section-label worktree-heading">Worktrees</p>
      <div class="empty-hint">Add a git repository in M2 to isolate agents per worktree.</div>
    </div>
  </aside>

  <main class="workspace" aria-label="Terminal workspace">
    <div class="tabbar">
      <div class="tabs-scroll" role="tablist" aria-label="Terminal tabs">
        {#each sessions as session (session.id)}
          <div class="tab" class:active={session.id === activeSessionId} role="presentation">
            <button
              type="button"
              role="tab"
              aria-selected={session.id === activeSessionId}
              class="tab-select"
              onclick={() => (activeSessionId = session.id)}
            >
              <span
                class="status-dot"
                class:exited={session.agent_status === 'exited'}
                aria-hidden="true"
              ></span>
              <span class="tab-label">{session.title}</span>
            </button>
            <button
              type="button"
              class="tab-close"
              aria-label={`Close ${session.title}`}
              onclick={() => void closeTerminal(session.id)}
            >
              ×
            </button>
          </div>
        {/each}
      </div>

      <div class="tabbar-controls">
        {#if shells.length > 0}
          <select
            class="shell-select"
            aria-label="Shell profile"
            bind:value={selectedShellId}
          >
            {#each shells as shell (shell.id)}
              <option value={shell.id}>{shell.label}</option>
            {/each}
          </select>
        {/if}
        <button
          class="icon-btn"
          type="button"
          onclick={() => void spawnTerminal()}
          title="New terminal (Ctrl+Shift+T)"
          disabled={!engineOnline}
        >
          + Shell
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
      <div class="error-banner" role="alert">{lastError}</div>
    {/if}

    {#if activeSession}
      <div class="terminal-viewport">
        {#key activeSession.id}
          <TerminalPane
            sessionId={activeSession.id}
            {theme}
            status={activeSession.agent_status}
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
              <span class="meta-label">New Terminal</span>
              <span class="meta-value"><kbd>Ctrl+Shift+T</kbd></span>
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
        <div class="empty-hint">Select a worktree to inspect diffs and stage changes.</div>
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
  }

  .section-label {
    margin: 0;
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-muted);
    font-weight: 600;
  }

  .worktree-heading {
    margin-top: var(--space-3);
  }

  .sidebar-body {
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
  }

  .session-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .session-item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 5px 8px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    font-size: var(--text-sm);
    cursor: pointer;
    text-align: left;
  }

  .session-item:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .session-item.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-color: var(--border-subtle);
  }

  .session-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .session-shell {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: var(--radius-pill);
    background: var(--accent);
    flex-shrink: 0;
  }

  .status-dot.exited {
    background: var(--status-idle);
  }

  .empty-hint {
    font-size: var(--text-sm);
    color: var(--text-muted);
    line-height: var(--line-height-base);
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

  .terminal-viewport {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .error-banner {
    background: color-mix(in srgb, var(--status-error) 18%, var(--bg-surface));
    border-bottom: 1px solid var(--status-error);
    color: var(--text-primary);
    padding: 4px 12px;
    font-size: var(--text-xs);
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

  h1 {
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
</style>
