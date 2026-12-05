<script lang="ts">
  import '@xterm/xterm/css/xterm.css';
  import { onMount } from 'svelte';
  import { Channel, invoke } from '@tauri-apps/api/core';
  import { Terminal, type ITheme } from '@xterm/xterm';
  import { FitAddon } from '@xterm/addon-fit';
  import { SearchAddon } from '@xterm/addon-search';
  import { WebLinksAddon } from '@xterm/addon-web-links';
  import { WebglAddon } from '@xterm/addon-webgl';
  import type { AgentStatus } from './types';

  interface Props {
    sessionId: string;
    theme: 'dark' | 'light';
    status: AgentStatus;
    fontSize?: number;
    fontFamily?: string;
    visible?: boolean;
    focused?: boolean;
    onFocus?: () => void;
    onTitleChange?: (sessionId: string, title: string) => void;
  }

  let {
    sessionId,
    theme,
    status,
    fontSize = 13,
    fontFamily = "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
    visible = true,
    focused = false,
    onFocus,
    onTitleChange
  }: Props = $props();

  let containerEl: HTMLDivElement | undefined = $state();
  let searchInputEl: HTMLInputElement | undefined = $state();
  let showSearch = $state(false);
  let searchQuery = $state('');
  let searchCaseSensitive = $state(false);
  let lastSearchFound = $state<boolean | null>(null);
  let rendererMode = $state<'webgl' | 'dom'>('dom');
  let dragPathActive = $state(false);

  let terminal: Terminal | null = null;
  let fitAddon: FitAddon | null = null;
  let searchAddon: SearchAddon | null = null;
  let webglAddon: WebglAddon | null = null;

  function buildXtermTheme(mode: 'dark' | 'light'): ITheme {
    if (mode === 'light') {
      return {
        background: '#ffffff',
        foreground: '#141920',
        cursor: '#0f766e',
        cursorAccent: '#ffffff',
        selectionBackground: 'rgba(15, 118, 110, 0.22)',
        black: '#1f2328',
        red: '#cf222e',
        green: '#116329',
        yellow: '#9a6700',
        blue: '#0969da',
        magenta: '#8250df',
        cyan: '#0f766e',
        white: '#6e7781',
        brightBlack: '#57606a',
        brightRed: '#a40e26',
        brightGreen: '#1a7f37',
        brightYellow: '#bf8700',
        brightBlue: '#218bff',
        brightMagenta: '#a475f9',
        brightCyan: '#14b8a6',
        brightWhite: '#1f2328'
      };
    }

    return {
      background: '#090c10',
      foreground: '#e6edf3',
      cursor: '#2dd4bf',
      cursorAccent: '#06211e',
      selectionBackground: 'rgba(45, 212, 191, 0.24)',
      black: '#161b22',
      red: '#f87171',
      green: '#34d399',
      yellow: '#fbbf24',
      blue: '#60a5fa',
      magenta: '#c084fc',
      cyan: '#2dd4bf',
      white: '#c9d1d9',
      brightBlack: '#6e7681',
      brightRed: '#fca5a5',
      brightGreen: '#6ee7b7',
      brightYellow: '#fde68a',
      brightBlue: '#93c5fd',
      brightMagenta: '#d8b4fe',
      brightCyan: '#5eead4',
      brightWhite: '#f0f6fc'
    };
  }

  function syncWebglVisibility(isVisible: boolean): void {
    if (!terminal) return;
    if (isVisible && !webglAddon) {
      try {
        const addon = new WebglAddon();
        addon.onContextLoss(() => {
          addon.dispose();
          if (webglAddon === addon) {
            webglAddon = null;
            rendererMode = 'dom';
          }
        });
        terminal.loadAddon(addon);
        webglAddon = addon;
        rendererMode = 'webgl';
      } catch {
        webglAddon = null;
        rendererMode = 'dom';
      }
    } else if (!isVisible && webglAddon) {
      webglAddon.dispose();
      webglAddon = null;
      rendererMode = 'dom';
    }
  }

  function runSearch(direction: 'next' | 'prev'): void {
    if (!searchAddon || !searchQuery) {
      lastSearchFound = null;
      return;
    }
    const opts = { caseSensitive: searchCaseSensitive, incremental: direction === 'next' };
    lastSearchFound =
      direction === 'next'
        ? searchAddon.findNext(searchQuery, opts)
        : searchAddon.findPrevious(searchQuery, opts);
  }

  function openSearchBar(): void {
    showSearch = true;
    queueMicrotask(() => {
      searchInputEl?.focus();
      searchInputEl?.select();
    });
  }

  function closeSearchBar(): void {
    showSearch = false;
    searchAddon?.clearDecorations();
    terminal?.focus();
  }

  $effect(() => {
    if (terminal) {
      terminal.options.theme = buildXtermTheme(theme);
    }
  });

  $effect(() => {
    if (terminal) {
      terminal.options.fontSize = fontSize;
      terminal.options.fontFamily = fontFamily;
      queueMicrotask(() => {
        fitAddon?.fit();
      });
    }
  });

  $effect(() => {
    syncWebglVisibility(visible);
    if (visible && fitAddon && terminal) {
      queueMicrotask(() => {
        fitAddon?.fit();
      });
    }
  });

  $effect(() => {
    if (focused && visible && terminal) {
      queueMicrotask(() => {
        terminal?.focus();
      });
    }
  });

  onMount(() => {
    const host = containerEl;
    if (!host) return;

    let disposed = false;
    let subscriberId: number | null = null;
    const currentSessionId = sessionId;
    const encoder = new TextEncoder();
    let writeQueue: Promise<unknown> = Promise.resolve();
    let resizeRaf = 0;

    const term = new Terminal({
      fontFamily,
      fontSize,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: buildXtermTheme(theme)
    });

    const fit = new FitAddon();
    const search = new SearchAddon();
    const links = new WebLinksAddon((_ev, uri) => {
      try {
        window.open(uri, '_blank', 'noopener,noreferrer');
      } catch {
        // Ignore link open rejections when restricted by sandbox.
      }
    });

    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(links);

    terminal = term;
    fitAddon = fit;
    searchAddon = search;

    const enqueueWrite = (bytes: Uint8Array): void => {
      if (disposed) return;
      writeQueue = writeQueue
        .then(() =>
          invoke('write_terminal', bytes, {
            headers: { 'x-session-id': currentSessionId }
          })
        )
        .catch(() => {
          // Ignore writes after session exits cleanly.
        });
    };

    term.onData((data) => {
      enqueueWrite(encoder.encode(data));
    });

    term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i += 1) {
        bytes[i] = data.charCodeAt(i) & 0xff;
      }
      enqueueWrite(bytes);
    });

    term.onTitleChange((nextTitle) => {
      const trimmed = nextTitle.trim();
      if (trimmed) {
        onTitleChange?.(currentSessionId, trimmed);
      }
    });

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && ev.shiftKey && ev.code === 'KeyF') {
        openSearchBar();
        return false;
      }
      if (mod && ev.shiftKey && ev.code === 'KeyC') {
        if (term.hasSelection()) {
          void navigator.clipboard?.writeText(term.getSelection());
        }
        return false;
      }
      if (mod && ev.shiftKey && ev.code === 'KeyV') {
        void navigator.clipboard?.readText().then((text) => {
          if (text) {
            term.paste(text);
          }
        });
        return false;
      }
      if (
        (mod && ev.shiftKey && ['KeyT', 'KeyW', 'KeyD', 'KeyE', 'KeyZ'].includes(ev.code)) ||
        (mod && !ev.shiftKey && ev.code === 'KeyK') ||
        (mod && ev.altKey && ev.code.startsWith('Arrow')) ||
        (ev.ctrlKey && ev.code === 'Tab')
      ) {
        return false;
      }
      return true;
    });

    term.open(host);
    syncWebglVisibility(visible);
    fit.fit();
    if (visible && focused) {
      term.focus();
    }

    const syncSizeToBackend = () => {
      if (disposed || host.clientWidth < 16 || host.clientHeight < 16) return;
      fit.fit();
      const cols = Math.max(2, term.cols);
      const rows = Math.max(1, term.rows);
      void invoke('resize_terminal', {
        sessionId: currentSessionId,
        cols,
        rows
      }).catch(() => {
        // Ignore resize error if session exited during teardown.
      });
    };

    const handlePointerDown = () => {
      onFocus?.();
    };
    const handleDragOver = (ev: DragEvent) => {
      if (ev.dataTransfer?.types.includes('text/x-keel-path') || ev.dataTransfer?.types.includes('text/plain')) {
        ev.preventDefault();
        if (ev.dataTransfer) {
          ev.dataTransfer.dropEffect = 'copy';
        }
        dragPathActive = true;
      }
    };
    const handleDragLeave = () => {
      dragPathActive = false;
    };
    const handleDrop = (ev: DragEvent) => {
      dragPathActive = false;
      const rawPath =
        ev.dataTransfer?.getData('text/x-keel-path') ||
        ev.dataTransfer?.getData('text/plain') ||
        '';
      const trimmed = rawPath.trim();
      if (!trimmed) return;
      ev.preventDefault();
      const formatted = /\s/.test(trimmed)
        ? `"${trimmed.replace(/"/g, '\\"')}"`
        : trimmed;
      enqueueWrite(encoder.encode(`${formatted} `));
      onFocus?.();
      term.focus();
    };

    host.addEventListener('pointerdown', handlePointerDown);
    host.addEventListener('dragover', handleDragOver);
    host.addEventListener('dragleave', handleDragLeave);
    host.addEventListener('drop', handleDrop);

    const observer = new ResizeObserver(() => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(syncSizeToBackend);
    });
    observer.observe(host);

    const streamChannel = new Channel<ArrayBuffer>((chunk) => {
      if (disposed) return;
      term.write(new Uint8Array(chunk));
    });

    void (async () => {
      syncSizeToBackend();
      try {
        const subId = await invoke<number>('attach_terminal', {
          sessionId: currentSessionId,
          onData: streamChannel
        });
        if (disposed) {
          void invoke('detach_terminal', {
            sessionId: currentSessionId,
            subscriberId: subId
          }).catch(() => {});
          return;
        }
        subscriberId = subId;
      } catch {
        // Preview without Tauri backend or session already closed.
      }
    })();

    return () => {
      disposed = true;
      host.removeEventListener('pointerdown', handlePointerDown);
      host.removeEventListener('dragover', handleDragOver);
      host.removeEventListener('dragleave', handleDragLeave);
      host.removeEventListener('drop', handleDrop);
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      observer.disconnect();
      if (subscriberId !== null) {
        void invoke('detach_terminal', {
          sessionId: currentSessionId,
          subscriberId
        }).catch(() => {});
      }
      webglAddon?.dispose();
      webglAddon = null;
      term.dispose();
      terminal = null;
      fitAddon = null;
      searchAddon = null;
    };
  });
</script>

<div class="terminal-shell" class:drag-target={dragPathActive} onfocusin={() => onFocus?.()}>
  {#if showSearch}
    <div class="search-bar" role="search" aria-label="Search scrollback">
      <input
        bind:this={searchInputEl}
        bind:value={searchQuery}
        class="search-input"
        type="text"
        placeholder="Find in scrollback..."
        oninput={() => runSearch('next')}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            runSearch(e.shiftKey ? 'prev' : 'next');
          } else if (e.key === 'Escape') {
            closeSearchBar();
          }
        }}
      />
      <button
        class="search-btn"
        class:active={searchCaseSensitive}
        type="button"
        title="Match Case"
        onclick={() => {
          searchCaseSensitive = !searchCaseSensitive;
          runSearch('next');
        }}
      >
        Aa
      </button>
      <button class="search-btn" type="button" title="Previous match" onclick={() => runSearch('prev')}>
        ↑
      </button>
      <button class="search-btn" type="button" title="Next match" onclick={() => runSearch('next')}>
        ↓
      </button>
      {#if lastSearchFound === false && searchQuery.length > 0}
        <span class="search-miss">No match</span>
      {/if}
      <button class="search-btn" type="button" title="Close search (Esc)" onclick={closeSearchBar}>
        ×
      </button>
    </div>
  {/if}

  {#if status === 'exited'}
    <div class="exited-banner" role="status">
      Session exited — scrollback remains inspectable.
    </div>
  {/if}

  <div class="terminal-canvas-host" bind:this={containerEl} data-renderer={rendererMode}></div>
</div>

<style>
  .terminal-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--bg-terminal);
  }

  .terminal-shell.drag-target {
    outline: 2px dashed var(--accent);
    outline-offset: -3px;
  }

  .terminal-canvas-host {
    flex: 1;
    min-height: 0;
    width: 100%;
    padding: 6px 8px;
    box-sizing: border-box;
    overflow: hidden;
  }

  .search-bar {
    position: absolute;
    top: 8px;
    right: 16px;
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-floating);
  }

  .search-input {
    width: 180px;
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    padding: 3px 6px;
    font-size: var(--text-sm);
    font-family: var(--font-sans);
  }

  .search-btn {
    background: transparent;
    color: var(--text-secondary);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    padding: 2px 6px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .search-btn:hover,
  .search-btn.active {
    background: var(--bg-hover);
    color: var(--text-primary);
    border-color: var(--border-default);
  }

  .search-miss {
    color: var(--status-needs-input);
    font-size: var(--text-xs);
    padding: 0 4px;
  }

  .exited-banner {
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    padding: 4px 10px;
  }
</style>
