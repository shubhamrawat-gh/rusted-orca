<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';

  interface HudSnapshot {
    process_rss_bytes: number;
    process_cpu_percent: number;
    session_count: number;
    total_buffer_bytes: number;
  }

  interface BootstrapPayload {
    app_name: string;
    protocol_version: number;
    theme: 'dark' | 'light';
    hud: HudSnapshot;
  }

  let appName = $state('Keel');
  let protocolVersion = $state(1);
  let theme = $state<'dark' | 'light'>('dark');
  let showGitPanel = $state(true);
  let hud = $state<HudSnapshot>({
    process_rss_bytes: 0,
    process_cpu_percent: 0,
    session_count: 0,
    total_buffer_bytes: 0
  });
  let engineOnline = $state(false);

  function formatMb(bytes: number): string {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  function toggleTheme(): void {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
  }

  onMount(() => {
    let alive = true;
    const init = async () => {
      try {
        const data = await invoke<BootstrapPayload>('get_bootstrap');
        if (!alive) return;
        appName = data.app_name;
        protocolVersion = data.protocol_version;
        theme = data.theme;
        hud = data.hud;
        engineOnline = true;
        document.documentElement.dataset.theme = theme;
      } catch {
        engineOnline = false;
      }
    };
    void init();

    const timer = window.setInterval(async () => {
      try {
        const next = await invoke<HudSnapshot>('get_hud_snapshot');
        if (alive) {
          hud = next;
          engineOnline = true;
        }
      } catch {
        // Ignore when previewed in plain browser without Tauri runtime.
      }
    }, 2000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  });
</script>

<div class="workbench">
  <aside class="sidebar" aria-label="Projects and worktrees">
    <header class="pane-header">
      <div class="brand">
        <svg class="brand-mark" viewBox="0 0 128 128" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="112" height="112" rx="24" fill="var(--bg-canvas)" stroke="var(--border-default)" stroke-width="6" />
          <path d="M64 24L98 62L64 104L30 62L64 24Z" fill="var(--bg-elevated)" stroke="var(--border-strong)" stroke-width="5" />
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
      <p class="section-label">Workspaces</p>
      <div class="empty-hint">
        Add a git repository in M2 to create parallel agent worktrees.
      </div>
    </div>
  </aside>

  <main class="workspace" aria-label="Terminal workspace">
    <div class="tabbar">
      <div class="tab active">Welcome</div>
      <div class="tabbar-spacer"></div>
      <button
        class="icon-btn"
        type="button"
        onclick={() => (showGitPanel = !showGitPanel)}
        aria-label="Toggle git panel"
      >
        Git
      </button>
    </div>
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
            <span class="meta-label">Shortcut</span>
            <span class="meta-value"><kbd>Ctrl+K</kbd> Palette</span>
          </div>
        </div>
      </div>
    </section>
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
  }

  .workspace {
    grid-row: 1;
    grid-column: 2;
    background: var(--bg-canvas);
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .inspector {
    grid-row: 1;
    grid-column: 3;
    width: var(--inspector-width);
    background: var(--bg-sidebar);
    border-left: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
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
    padding: 0 var(--space-3);
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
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
  }

  .empty-hint {
    font-size: var(--text-sm);
    color: var(--text-muted);
    line-height: var(--line-height-base);
  }

  .tab {
    padding: 4px 10px;
    font-size: var(--text-sm);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
  }

  .tab.active {
    background: var(--bg-active);
    color: var(--text-primary);
    border-bottom: 2px solid var(--accent);
  }

  .tabbar-spacer {
    flex: 1;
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

  .icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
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
