import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type ITheme } from '@xterm/xterm';
import { ContextMenu } from 'radix-ui';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Maximize2,
  Minimize2,
  RotateCcw,
  Rows2,
  Search,
  TerminalSquare,
  Trash2,
  X
} from 'lucide-react';
import { toast } from 'sonner';
import { engineClient } from '../../engine/client';
import { readClipboardText, writeClipboardText } from '../../lib/clipboard';
import { cn } from '../../lib/cn';
import {
  buildChunkedPasteFrames,
  classifyTerminalClipboardShortcut,
  countPasteLines,
  isTerminalQueryResponse,
  LARGE_PASTE_THRESHOLD_CHARS,
  normalizePasteText,
  shouldConfirmMultilinePaste
} from '../../lib/terminalClipboard';
import type { AgentStatus, TerminalDiagnostics } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { AgentStatusGlyph } from '../icons/KeelIcons';

const MAX_LIVE_WEBGL_CONTEXTS = 4;
const liveWebglPool: Array<{
  sessionId: string;
  dispose: () => void;
  onEvict: () => void;
}> = [];

function registerWebglEntry(
  sessionId: string,
  dispose: () => void,
  onEvict: () => void
): void {
  const existingIdx = liveWebglPool.findIndex((e) => e.sessionId === sessionId);
  if (existingIdx >= 0) {
    liveWebglPool.splice(existingIdx, 1);
  }
  while (liveWebglPool.length >= MAX_LIVE_WEBGL_CONTEXTS) {
    const oldest = liveWebglPool.shift();
    if (oldest) {
      try {
        oldest.dispose();
      } catch {
        // Ignore disposal errors
      }
      oldest.onEvict();
    }
  }
  liveWebglPool.push({ sessionId, dispose, onEvict });
}

function unregisterWebglEntry(sessionId: string): void {
  const idx = liveWebglPool.findIndex((e) => e.sessionId === sessionId);
  if (idx >= 0) {
    liveWebglPool.splice(idx, 1);
  }
}

function inferDiagnosticHint(diag: TerminalDiagnostics): {
  title: string;
  suggestion: string;
  offerSystemCodexReset?: boolean;
} | null {
  const combined = `${diag.spawn_error ?? ''}\n${diag.last_output_lines.join('\n')}`.toLowerCase();
  if (
    combined.includes('refresh token') ||
    combined.includes('revoked') ||
    combined.includes('account/read failed') ||
    combined.includes('not logged in') ||
    combined.includes('please log in')
  ) {
    const hasCodexHome = diag.final_env_keys.some((k) => k === 'CODEX_HOME');
    return {
      title: 'Authentication / session token needs renewal',
      suggestion: hasCodexHome
        ? 'An isolated Keel Codex profile (CODEX_HOME) has an expired or revoked token. Switch back to your system ~/.codex login or re-run `codex login`.'
        : 'CLI authentication expired or is not logged in. Open a plain shell and sign in again (e.g. `codex login` or `claude`).',
      offerSystemCodexReset: hasCodexHome
    };
  }
  if (
    combined.includes('app server did not become ready') ||
    combined.includes('sun_path') ||
    combined.includes('socket')
  ) {
    return {
      title: 'Codex app-server socket startup failed',
      suggestion:
        'Enable Codex terminal isolation (--no-daemon) or switch to your system ~/.codex profile.',
      offerSystemCodexReset: diag.final_env_keys.some((k) => k === 'CODEX_HOME')
    };
  }
  if (
    combined.includes('not installed') ||
    combined.includes('not recognized as an internal or external command') ||
    combined.includes('is not recognized as the name of a cmdlet') ||
    combined.includes('command not found') ||
    combined.includes('enoent')
  ) {
    return {
      title: 'Command not found on PATH',
      suggestion:
        'Verify the executable exists or configure its full path under Settings -> Agents.'
    };
  }
  if (combined.includes('not a git repository') || combined.includes('inside a trusted directory')) {
    return {
      title: 'Directory / trust check required',
      suggestion:
        'Open a plain shell in this folder to verify git/trust settings or initialize a repository.'
    };
  }
  return null;
}

function formatDiagnosticsText(diag: TerminalDiagnostics, renderer?: string): string {
  return [
    `Session: ${diag.session_id}`,
    `Title: ${diag.title}`,
    `Launch Mode: ${diag.launch_mode}`,
    `Program: ${diag.program}`,
    `Resolved Command: ${diag.resolved_command}`,
    `Args: ${diag.args.join(' ') || '(none)'}`,
    `CWD: ${diag.cwd || '(unknown)'}`,
    `PTY Size: ${diag.cols}x${diag.rows} (last resize: ${diag.last_resize ?? 'none'})`,
    `Renderer: ${renderer ?? diag.renderer ?? 'unknown'}`,
    `Exit Code: ${diag.exit_code ?? 'none'} · Uptime: ${diag.uptime_ms}ms`,
    `Bytes In/Out: ${diag.bytes_in} / ${diag.bytes_out}`,
    `Spawn Error: ${diag.spawn_error ?? 'none'}`,
    `Env Keys: ${diag.final_env_keys.join(', ')}`,
    `Recent Queries: ${diag.last_queries.join(' | ') || 'none'}`,
    '--- Last Output Lines ---',
    ...(diag.last_output_lines.length > 0 ? diag.last_output_lines : ['(no output)'])
  ].join('\n');
}

const terminalBackground = { dark: '#000000', light: '#ffffff' };

function buildXtermTheme(mode: 'dark' | 'light'): ITheme {
  if (mode === 'light') {
    return {
      background: terminalBackground.light,
      foreground: '#2e3434',
      cursor: '#2e3434',
      cursorAccent: terminalBackground.light,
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
    background: terminalBackground.dark,
    foreground: '#ffffff',
    cursor: '#ffffff',
    cursorAccent: terminalBackground.dark,
    selectionBackground: '#484848',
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
  const enqueueWriteRef = useRef<(bytes: Uint8Array) => Promise<void>>(async () => {});

  const diagnostics = useAppStore((s) => s.diagnosticsBySession[sessionId] ?? null);
  const rightClickAction = useAppStore((s) => s.config.terminal_right_click_action);
  const renderer = useAppStore((s) => s.terminalRendererBySession[sessionId]);
  const retryFailedSession = useAppStore((s) => s.retryFailedSession);
  const openPlainShellFromFailure = useAppStore((s) => s.openPlainShellFromFailure);
  const openTerminalDiagnostics = useAppStore((s) => s.openTerminalDiagnostics);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const setTerminalRenderer = useAppStore((s) => s.setTerminalRenderer);
  const setSessionMouseReporting = useAppStore((s) => s.setSessionMouseReporting);
  const setMeasuredPaneSize = useAppStore((s) => s.setMeasuredPaneSize);

  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFound, setSearchFound] = useState<boolean | null>(null);
  const [dragHover, setDragHover] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [pendingPaste, setPendingPaste] = useState<{ text: string; lines: number } | null>(null);
  const [errorBannerDismissed, setErrorBannerDismissed] = useState(false);

  useEffect(() => {
    setErrorBannerDismissed(false);
  }, [sessionId]);

  const executePaste = useCallback(async (normalized: string) => {
    const term = terminalRef.current;
    if (!term || !normalized) return;
    if (normalized.length <= LARGE_PASTE_THRESHOLD_CHARS) {
      term.paste(normalized);
      return;
    }
    const bracketed = Boolean(term.modes?.bracketedPasteMode);
    const frames = buildChunkedPasteFrames(normalized, bracketed);
    const encoder = new TextEncoder();
    for (const frame of frames) {
      await enqueueWriteRef.current(encoder.encode(frame));
      await new Promise((r) => setTimeout(r, 0));
    }
  }, []);

  const requestPasteText = useCallback(
    (rawText: string) => {
      const normalized = normalizePasteText(rawText);
      if (!normalized) return;
      const confirmEnabled = Boolean(
        useAppStore.getState().config.terminal_confirm_multiline_paste
      );
      if (shouldConfirmMultilinePaste(normalized, confirmEnabled)) {
        setPendingPaste({ text: normalized, lines: countPasteLines(normalized) });
        return;
      }
      void executePaste(normalized);
    },
    [executePaste]
  );

  const handleClipboardPaste = useCallback(async () => {
    const txt = await readClipboardText();
    if (txt) {
      requestPasteText(txt);
    }
  }, [requestPasteText]);

  const handleClipboardCopy = useCallback(async () => {
    const sel = terminalRef.current?.getSelection() ?? '';
    if (sel) {
      await writeClipboardText(sel);
    }
  }, []);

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

  // Lifecycle: mount xterm + WebGL (capped!) + attach binary channel; detach cleanly on unmount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let subscriberId: number | null = null;
    let replaying = !sessionId.startsWith('failed-');
    let writeQueue: Promise<unknown> = Promise.resolve();
    let resizeRaf = 0;
    let mouseCheckQueued = false;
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

    // Mount WebGL only on active mounted panes (hidden tabs unmount cleanly, pooled up to 4 contexts)
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        unregisterWebglEntry(sessionId);
        webgl.dispose();
        if (webglRef.current === webgl) webglRef.current = null;
        if (!disposed) setTerminalRenderer(sessionId, 'dom');
      });
      term.loadAddon(webgl);
      webglRef.current = webgl;
      registerWebglEntry(
        sessionId,
        () => {
          webgl.dispose();
          if (webglRef.current === webgl) webglRef.current = null;
        },
        () => {
          if (!disposed) setTerminalRenderer(sessionId, 'dom');
        }
      );
      setTerminalRenderer(sessionId, 'webgl');
    } catch {
      webglRef.current = null;
      setTerminalRenderer(sessionId, 'dom');
    }

    terminalRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    const enqueueWrite = (bytes: Uint8Array): Promise<void> => {
      if (disposed || sessionId.startsWith('failed-')) return Promise.resolve();
      const next = writeQueue.then(() => engineClient.writeTerminal(sessionId, bytes));
      writeQueue = next.catch(() => {});
      return next;
    };
    enqueueWriteRef.current = enqueueWrite;

    const dataSub = term.onData((data) => {
      if (replaying && isTerminalQueryResponse(data)) {
        return;
      }
      void enqueueWrite(encoder.encode(data));
    });
    const binSub = term.onBinary((data) => {
      if (replaying && isTerminalQueryResponse(data)) {
        return;
      }
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i) & 0xff;
      void enqueueWrite(bytes);
    });
    const selSub = term.onSelectionChange(() => {
      const hasSel = term.hasSelection();
      setHasSelection(hasSel);
      if (hasSel && useAppStore.getState().config.terminal_copy_on_select) {
        const txt = term.getSelection();
        if (txt) void writeClipboardText(txt);
      }
    });
    const titleSub = term.onTitleChange((nextTitle) => {
      onTitleChange(nextTitle);
    });
    const writeParsedSub = term.onWriteParsed(() => {
      if (mouseCheckQueued || disposed) return;
      mouseCheckQueued = true;
      queueMicrotask(() => {
        mouseCheckQueued = false;
        if (disposed) return;
        const active = term.modes?.mouseTrackingMode !== 'none';
        setSessionMouseReporting(sessionId, active);
      });
    });

    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      const action = classifyTerminalClipboardShortcut(ev, term.hasSelection());
      if (action === 'copy') {
        ev.preventDefault();
        const sel = term.getSelection();
        if (sel) void writeClipboardText(sel);
        return false;
      }
      if (action === 'paste') {
        ev.preventDefault();
        void readClipboardText().then((txt) => {
          if (txt && !disposed) requestPasteText(txt);
        });
        return false;
      }
      return true;
    });

    const onNativePaste = (ev: ClipboardEvent) => {
      const txt = ev.clipboardData?.getData('text/plain');
      if (txt) {
        ev.preventDefault();
        ev.stopPropagation();
        requestPasteText(txt);
      }
    };
    host.addEventListener('paste', onNativePaste, true);

    const syncSize = () => {
      if (disposed || host.clientWidth === 0 || host.clientHeight === 0) return;
      fit.fit();
      setMeasuredPaneSize(sessionId, term.cols, term.rows);
      if (!sessionId.startsWith('failed-')) {
        void engineClient.resizeTerminal(sessionId, term.cols, term.rows).catch(() => {});
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        requestAnimationFrame(syncSize);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(syncSize);
    });
    ro.observe(host);
    requestAnimationFrame(() => {
      syncSize();
      if (focused) term.focus();
    });

    if (!sessionId.startsWith('failed-')) {
      void engineClient
        .attachTerminal(sessionId, (chunk) => {
          if (!disposed) term.write(chunk);
        })
        .then((id) => {
          if (disposed) {
            void engineClient.detachTerminal(sessionId, id).catch(() => {});
          } else {
            subscriberId = id;
            requestAnimationFrame(() => {
              replaying = false;
            });
          }
        })
        .catch(() => {
          replaying = false;
        });
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(resizeRaf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      host.removeEventListener('paste', onNativePaste, true);
      dataSub.dispose();
      binSub.dispose();
      selSub.dispose();
      titleSub.dispose();
      writeParsedSub.dispose();
      setSessionMouseReporting(sessionId, false);
      if (subscriberId !== null) {
        void engineClient.detachTerminal(sessionId, subscriberId).catch(() => {});
      }
      unregisterWebglEntry(sessionId);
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
      style={{ '--keel-terminal-bg': terminalBackground[theme] } as React.CSSProperties}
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
              {status === 'needs-input' && <AgentStatusGlyph status={status} />}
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

      {/* xterm container with right-click context menu / quick-paste + error banner */}
      <ContextMenu.Root>
        <ContextMenu.Trigger
          asChild
          disabled={rightClickAction === 'paste'}
        >
          <div
            className="xterm-container"
            onContextMenuCapture={(ev) => {
              if (rightClickAction === 'paste') {
                ev.preventDefault();
                ev.stopPropagation();
                void handleClipboardPaste();
              }
            }}
          >
            <div ref={hostRef} className="h-full w-full" />
          </div>
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            data-keel-terminal-menu=""
            className="z-50 min-w-52 rounded-[10px] border border-menu-border bg-popover p-1.5 text-xs text-popover-foreground shadow-floating"
          >
            <ContextMenu.Item
              disabled={!hasSelection}
              onSelect={() => void handleClipboardCopy()}
              className="flex cursor-pointer items-center justify-between gap-4 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent data-[disabled]:cursor-default data-[disabled]:opacity-40"
            >
              <span className="inline-flex items-center gap-2">
                <ClipboardCopy className="size-3.5 text-muted-foreground" />
                Copy
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">Ctrl+C / Shift+C</span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => void handleClipboardPaste()}
              className="flex cursor-pointer items-center justify-between gap-4 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
            >
              <span className="inline-flex items-center gap-2">
                <ClipboardPaste className="size-3.5 text-muted-foreground" />
                Paste
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">Ctrl+V / Shift+V</span>
            </ContextMenu.Item>
            <ContextMenu.Separator className="my-1 h-px bg-menu-separator" />
            <ContextMenu.Item
              onSelect={() => terminalRef.current?.selectAll()}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
            >
              Select all
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => {
                setShowSearch(true);
                queueMicrotask(() => {
                  searchInputRef.current?.focus();
                  searchInputRef.current?.select();
                });
              }}
              className="flex cursor-pointer items-center justify-between gap-4 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
            >
              <span className="inline-flex items-center gap-2">
                <Search className="size-3.5 text-muted-foreground" />
                Search scrollback
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">Ctrl+F</span>
            </ContextMenu.Item>
            <ContextMenu.Item
              onSelect={() => terminalRef.current?.clear()}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
            >
              <Trash2 className="size-3.5 text-muted-foreground" />
              Clear buffer
            </ContextMenu.Item>
            <ContextMenu.Separator className="my-1 h-px bg-menu-separator" />
            <ContextMenu.Item
              onSelect={() => void openTerminalDiagnostics(sessionId)}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
            >
              <Activity className="size-3.5 text-muted-foreground" />
              Terminal diagnostics…
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>

      {/* Multi-line paste safety prompt */}
      {pendingPaste ? (
        <div
          data-keel-multiline-confirm=""
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md rounded-xl border border-menu-border bg-popover p-4 text-xs text-popover-foreground shadow-floating">
            <div className="mb-1.5 flex items-center gap-2 font-semibold text-foreground">
              <AlertTriangle className="size-4 text-amber-500" />
              Paste {pendingPaste.lines} lines into terminal?
            </div>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Multi-line text may execute commands immediately depending on your shell or agent prompt.
            </p>
            <pre className="mb-3 max-h-24 overflow-auto rounded-md border border-border bg-background/80 p-2 font-mono text-[11px] text-foreground/90">
              {pendingPaste.text.split('\n').slice(0, 4).join('\n')}
              {pendingPaste.lines > 4 ? '\n...' : ''}
            </pre>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingPaste(null);
                  terminalRef.current?.focus();
                }}
                className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const txt = pendingPaste.text;
                  setPendingPaste(null);
                  const cfg = useAppStore.getState().config;
                  void saveConfig({ ...cfg, terminal_confirm_multiline_paste: false });
                  void executePaste(txt);
                  terminalRef.current?.focus();
                }}
                className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-accent"
              >
                Paste &amp; don&apos;t ask again
              </button>
              <button
                type="button"
                onClick={() => {
                  const txt = pendingPaste.text;
                  setPendingPaste(null);
                  void executePaste(txt);
                  terminalRef.current?.focus();
                }}
                className="cursor-pointer rounded-md bg-keel-accent px-3 py-1 font-medium text-white hover:opacity-90"
              >
                Paste
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Inline non-blank error banner on early exit or spawn failure */}
      {diagnostics &&
      !errorBannerDismissed &&
      (diagnostics.spawn_error || diagnostics.exited_early || (diagnostics.exit_code !== null && diagnostics.exit_code !== 0)) ? (
        (() => {
          const hint = inferDiagnosticHint(diagnostics);
          return (
            <div
              data-keel-terminal-error=""
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-3 bottom-3 z-30 max-h-[82%] overflow-auto rounded-xl border border-destructive/40 bg-popover/95 p-3.5 text-xs text-popover-foreground shadow-floating backdrop-blur-sm"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-destructive">
                  <AlertTriangle className="size-4 shrink-0" />
                  <span>
                    {diagnostics.spawn_error
                      ? `Failed to start ${diagnostics.title || shell}`
                      : `${diagnostics.title || shell} exited (${diagnostics.exit_code ?? 'unknown'})`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorBannerDismissed(true)}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent"
                  title="Dismiss banner and inspect raw terminal"
                >
                  <X className="size-3.5" />
                </button>
              </div>

              {hint ? (
                <div className="mb-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-foreground">
                  <div className="font-semibold text-amber-400">{hint.title}</div>
                  <div className="mt-0.5 text-muted-foreground">{hint.suggestion}</div>
                </div>
              ) : null}

              <div className="mb-2.5 grid grid-cols-1 gap-1 rounded-md border border-border bg-muted/35 p-2 font-mono text-[11px] text-muted-foreground sm:grid-cols-2">
                <div className="truncate" title={diagnostics.resolved_command}>
                  <span className="text-foreground/70">cmd:</span> {diagnostics.resolved_command}
                </div>
                <div className="truncate">
                  <span className="text-foreground/70">mode:</span> {diagnostics.launch_mode}
                  {diagnostics.exit_code !== null ? ` · exit ${diagnostics.exit_code}` : ''}
                </div>
                <div className="truncate sm:col-span-2" title={diagnostics.args.join(' ')}>
                  <span className="text-foreground/70">args:</span>{' '}
                  {diagnostics.args.length > 0 ? diagnostics.args.join(' ') : '(none)'}
                </div>
                <div className="truncate sm:col-span-2" title={diagnostics.cwd}>
                  <span className="text-foreground/70">cwd:</span> {diagnostics.cwd || '(default)'}
                </div>
              </div>

              {diagnostics.spawn_error || diagnostics.last_output_lines.length > 0 ? (
                <pre className="mb-3 max-h-36 overflow-auto rounded-md border border-border bg-background/90 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/90">
                  {diagnostics.spawn_error
                    ? `${diagnostics.spawn_error}\n${diagnostics.last_output_lines.join('\n')}`.trim()
                    : diagnostics.last_output_lines.join('\n')}
                </pre>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void retryFailedSession(sessionId)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-keel-accent px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
                >
                  <RotateCcw className="size-3" />
                  Retry
                </button>
                {hint?.offerSystemCodexReset ? (
                  <button
                    type="button"
                    onClick={() => void retryFailedSession(sessionId, { clearCodexSlot: true })}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25"
                  >
                    <RotateCcw className="size-3" />
                    Use System ~/.codex &amp; Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void openPlainShellFromFailure(sessionId)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] text-foreground hover:bg-accent"
                >
                  <TerminalSquare className="size-3" />
                  Open in plain shell
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void writeClipboardText(formatDiagnosticsText(diagnostics, renderer)).then((ok) => {
                      if (ok) toast.success('Diagnostics copied to clipboard.');
                    });
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] text-foreground hover:bg-accent"
                >
                  <ClipboardCopy className="size-3" />
                  Copy diagnostics
                </button>
                <button
                  type="button"
                  onClick={() => void openTerminalDiagnostics(sessionId)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <Activity className="size-3" />
                  Details
                </button>
              </div>
            </div>
          );
        })()
      ) : null}
    </div>
  );
}
