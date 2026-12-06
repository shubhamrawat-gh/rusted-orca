import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  Maximize2,
  Minimize2,
  Rows2,
  Search,
  X
} from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import type { AgentStatus } from '../../lib/types';
import { AgentStatusGlyph } from '../icons/KeelIcons';

function buildXtermTheme(mode: 'dark' | 'light'): ITheme {
  if (mode === 'light') {
    return {
      background: '#ffffff',
      foreground: '#2e3434',
      cursor: '#2e3434',
      cursorAccent: '#ffffff',
      selectionBackground: '#accef7',
      selectionForeground: '#2e3434',
      black: '#2e3436',
      red: '#cc0000',
      green: '#4e9a06',
      yellow: '#8e7700',
      blue: '#3465a4',
      magenta: '#75507b',
      cyan: '#05727e',
      white: '#6a6a6a',
      brightBlack: '#555753',
      brightRed: '#ef2929',
      brightGreen: '#1b7a1b',
      brightYellow: '#6d5a00',
      brightBlue: '#204a87',
      brightMagenta: '#ad7fa8',
      brightCyan: '#034b50',
      brightWhite: '#3d3d3d',
      overviewRulerBorder: 'transparent'
    };
  }
  return {
    background: '#282c34',
    foreground: '#ffffff',
    cursor: '#ffffff',
    cursorAccent: '#282c34',
    selectionBackground: '#5a7898',
    selectionForeground: '#ffffff',
    black: '#1d1f21',
    red: '#cc6666',
    green: '#b5bd68',
    yellow: '#f0c674',
    blue: '#81a2be',
    magenta: '#b294bb',
    cyan: '#8abeb7',
    white: '#c5c8c6',
    brightBlack: '#666666',
    brightRed: '#d54e53',
    brightGreen: '#b9ca4a',
    brightYellow: '#e7c547',
    brightBlue: '#7aa6da',
    brightMagenta: '#c397d8',
    brightCyan: '#70c0b1',
    brightWhite: '#eaeaea',
    overviewRulerBorder: 'transparent'
  };
}

function shellEscapePath(path: string): string {
  if (!/[\s"'`$]/.test(path)) return path;
  return `"${path.replaceAll('"', '\\"')}"`;
}

export interface TerminalPaneProps {
  paneId: string;
  sessionId: string;
  title: string;
  shell: string;
  status: AgentStatus;
  theme: 'dark' | 'light';
  fontSize: number;
  fontFamily: string;
  focused: boolean;
  zoomed: boolean;
  flashFocus: boolean;
  showTitleHeader?: boolean;
  onFocus: () => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onToggleZoom: () => void;
  onClose: () => void;
  onTitleChange: (title: string) => void;
}

export function TerminalPane({
  paneId,
  sessionId,
  title,
  shell,
  status,
  theme,
  fontSize,
  fontFamily,
  focused,
  zoomed,
  flashFocus,
  showTitleHeader = true,
  onFocus,
  onSplitRight,
  onSplitDown,
  onToggleZoom,
  onClose,
  onTitleChange
}: TerminalPaneProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const webglRef = useRef<WebglAddon | null>(null);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFound, setSearchFound] = useState<boolean | null>(null);
  const [dragHover, setDragHover] = useState(false);

  // Sync theme changes without recreating terminal
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.theme = buildXtermTheme(theme);
    }
  }, [theme]);

  // Sync typography
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.options.fontSize = fontSize;
      terminalRef.current.options.fontFamily = fontFamily;
      queueMicrotask(() => fitRef.current?.fit());
    }
  }, [fontSize, fontFamily]);

  // Focus when pane becomes active
  useEffect(() => {
    if (focused && terminalRef.current) {
      queueMicrotask(() => terminalRef.current?.focus());
    }
  }, [focused]);

  // Listen for global find shortcut (`Mod+F`) when this pane is focused
  useEffect(() => {
    if (!focused) return;
    const onOpenFind = () => {
      setShowSearch(true);
      queueMicrotask(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };
    window.addEventListener('keel:terminal-find', onOpenFind);
    return () => window.removeEventListener('keel:terminal-find', onOpenFind);
  }, [focused]);

  // Lifecycle: mount xterm + WebGL (visible only!) + attach binary channel; detach cleanly on unmount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let subscriberId: number | null = null;
    let writeQueue: Promise<unknown> = Promise.resolve();
    let resizeRaf = 0;
    const encoder = new TextEncoder();

    const term = new Terminal({
      fontFamily,
      fontSize,
      fontWeight: '300',
      fontWeightBold: '500',
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: 'block',
      cursorInactiveStyle: 'outline',
      scrollback: 5000,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: buildXtermTheme(theme)
    });

    const fit = new FitAddon();
    const search = new SearchAddon();
    const unicode = new Unicode11Addon();
    const links = new WebLinksAddon((_ev, uri) => {
      try {
        window.open(uri, '_blank', 'noopener,noreferrer');
      } catch {
        // Ignore restricted external link opens
      }
    });

    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(unicode);
    term.unicode.activeVersion = '11';
    term.loadAddon(links);
    term.open(host);

    // Mount WebGL only on active mounted panes (hidden tabs unmount cleanly)
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
        if (webglRef.current === webgl) webglRef.current = null;
      });
      term.loadAddon(webgl);
      webglRef.current = webgl;
    } catch {
      webglRef.current = null;
    }

    terminalRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    const enqueueWrite = (bytes: Uint8Array) => {
      if (disposed) return;
      writeQueue = writeQueue
        .then(() => engineClient.writeTerminal(sessionId, bytes))
        .catch(() => {});
    };

    const dataSub = term.onData((data) => enqueueWrite(encoder.encode(data)));
    const binSub = term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i) & 0xff;
      enqueueWrite(bytes);
    });
    const titleSub = term.onTitleChange((nextTitle) => {
      onTitleChange(nextTitle);
    });

    term.attachCustomKeyEventHandler((ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.code === 'KeyC') {
        const sel = term.getSelection();
        if (sel) void navigator.clipboard?.writeText(sel);
        return false;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.code === 'KeyV') {
        void navigator.clipboard?.readText().then((txt) => {
          if (txt) term.paste(txt);
        });
        return false;
      }
      return true;
    });

    const syncSize = () => {
      if (disposed) return;
      fit.fit();
      void engineClient.resizeTerminal(sessionId, term.cols, term.rows).catch(() => {});
    };

    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(syncSize);
    });
    ro.observe(host);
    requestAnimationFrame(() => {
      syncSize();
      if (focused) term.focus();
    });

    void engineClient
      .attachTerminal(sessionId, (chunk) => {
        if (!disposed) term.write(chunk);
      })
      .then((id) => {
        if (disposed) {
          void engineClient.detachTerminal(sessionId, id).catch(() => {});
        } else {
          subscriberId = id;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      cancelAnimationFrame(resizeRaf);
      ro.disconnect();
      dataSub.dispose();
      binSub.dispose();
      titleSub.dispose();
      if (subscriberId !== null) {
        void engineClient.detachTerminal(sessionId, subscriberId).catch(() => {});
      }
      webglRef.current?.dispose();
      webglRef.current = null;
      term.dispose();
      terminalRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
    // Re-attach only when sessionId changes; theme/fontSize/fontFamily update dynamically above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const runSearch = (dir: 'next' | 'prev') => {
    if (!searchRef.current || !searchQuery) {
      setSearchFound(null);
      return;
    }
    const found =
      dir === 'next'
        ? searchRef.current.findNext(searchQuery, { incremental: true })
        : searchRef.current.findPrevious(searchQuery);
    setSearchFound(found);
  };

  return (
    <div
      data-pane-id={paneId}
      data-has-title={showTitleHeader ? '' : undefined}
      data-terminal-attention={status === 'needs-input' ? '' : undefined}
      data-pane-title-surface={theme}
      onMouseDown={onFocus}
      onDragOver={(ev) => {
        if (ev.dataTransfer.types.includes('application/x-keel-path') || ev.dataTransfer.types.includes('text/plain')) {
          ev.preventDefault();
          setDragHover(true);
        }
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setDragHover(false);
        const path =
          ev.dataTransfer.getData('application/x-keel-path') ||
          ev.dataTransfer.getData('text/plain');
        if (path && terminalRef.current) {
          terminalRef.current.paste(shellEscapePath(path) + ' ');
          terminalRef.current.focus();
        }
      }}
      className={cn(
        'pane relative h-full w-full overflow-hidden',
        flashFocus && 'pane-focus-rim-flash',
        dragHover && 'ring-2 ring-inset ring-keel-accent/70'
      )}
      style={{ backgroundColor: theme === 'dark' ? '#282c34' : '#ffffff' }}
    >
      {/* 24px Title overlay bar OR chromeless hover controls */}
      <div className="pane-title-overlay-layer">
        <div
          className="pane-title-bar"
          data-chromeless={showTitleHeader ? undefined : ''}
          data-active-pane={focused ? '' : undefined}
        >
          {showTitleHeader ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <AgentStatusGlyph status={status} />
              <span className="truncate">{title || shell}</span>
              <span className="rounded bg-foreground/8 px-1 py-0 text-[10px] text-muted-foreground">
                {shell}
              </span>
            </div>
          ) : (
            <div className="flex-1" />
          )}

          <div className="pane-title-actions flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              className="pane-title-btn"
              title="Find in terminal (Ctrl+F)"
              aria-label="Find in terminal"
              onClick={(e) => {
                e.stopPropagation();
                setShowSearch((v) => !v);
                queueMicrotask(() => searchInputRef.current?.focus());
              }}
            >
              <Search className="size-3" />
            </button>
            <button
              type="button"
              className="pane-title-btn"
              title="Split pane right (Ctrl+Shift+D)"
              aria-label="Split pane right"
              onClick={(e) => {
                e.stopPropagation();
                onSplitRight();
              }}
            >
              <Columns2 className="size-3" />
            </button>
            <button
              type="button"
              className="pane-title-btn"
              title="Split pane down (Alt+Shift+D)"
              aria-label="Split pane down"
              onClick={(e) => {
                e.stopPropagation();
                onSplitDown();
              }}
            >
              <Rows2 className="size-3" />
            </button>
            <button
              type="button"
              className="pane-title-btn"
              title={zoomed ? 'Restore split panes' : 'Zoom pane (Ctrl+Shift+Enter)'}
              aria-label={zoomed ? 'Restore pane' : 'Zoom pane'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleZoom();
              }}
            >
              {zoomed ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
            </button>
            <button
              type="button"
              className="pane-title-btn"
              title="Close pane (Ctrl+W)"
              aria-label="Close pane"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
            >
              <X className="size-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollback Search Bar */}
      {showSearch ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-7 right-3 z-30 flex items-center gap-1 rounded-lg border border-menu-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-floating"
        >
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value && searchRef.current) {
                setSearchFound(searchRef.current.findNext(e.target.value, { incremental: true }));
              } else {
                setSearchFound(null);
                searchRef.current?.clearDecorations();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runSearch(e.shiftKey ? 'prev' : 'next');
              if (e.key === 'Escape') {
                setShowSearch(false);
                searchRef.current?.clearDecorations();
                terminalRef.current?.focus();
              }
            }}
            placeholder="Find in scrollback..."
            className="h-6 w-44 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
          {searchFound === false ? (
            <span className="text-[10px] text-destructive">0</span>
          ) : null}
          <button
            type="button"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
            onClick={() => runSearch('prev')}
            aria-label="Previous match"
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
            onClick={() => runSearch('next')}
            aria-label="Next match"
          >
            <ChevronDown className="size-3.5" />
          </button>
          <button
            type="button"
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
            onClick={() => {
              setShowSearch(false);
              searchRef.current?.clearDecorations();
              terminalRef.current?.focus();
            }}
            aria-label="Close find"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* xterm container */}
      <div className="xterm-container">
        <div ref={hostRef} className="h-full w-full" />
      </div>
    </div>
  );
}
