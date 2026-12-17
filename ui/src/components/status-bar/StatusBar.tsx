import React, { useMemo, useState } from 'react';
import { Bell, BellOff, Cpu, LockKeyhole, MemoryStick, Moon, MousePointerClick, Search, Settings, Sun, Terminal } from 'lucide-react';
import { Popover } from 'radix-ui';
import { cn } from '../../lib/cn';
import { collectPaneRects } from '../../lib/layout';
import { useAppStore } from '../../store/useAppStore';

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatKb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KiB`;
}

export function StatusBar(): React.JSX.Element {
  const engineOnline = useAppStore((s) => s.engineOnline);
  const hud = useAppStore((s) => s.hud);
  const theme = useAppStore((s) => s.config.theme);
  const muted = useAppStore((s) => s.config.notifications_muted);
  const activeWorktree = useAppStore((s) =>
    s.worktrees.find((w) => w.id === s.activeWorktreeId)
  );
  const layoutsByWorktree = useAppStore((s) => s.layoutsByWorktree);
  const mouseReportingBySession = useAppStore((s) => s.mouseReportingBySession);
  const terminalRendererBySession = useAppStore((s) => s.terminalRendererBySession);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const toggleNotificationsMuted = useAppStore((s) => s.toggleNotificationsMuted);
  const openModal = useAppStore((s) => s.openModal);
  const openSettings = useAppStore((s) => s.openSettings);
  const openTerminalDiagnostics = useAppStore((s) => s.openTerminalDiagnostics);
  const lockCount = useAppStore(s => s.fileLocks.length);
  const showInspector = useAppStore(s => s.setInspectorTab);
  const [hudOpen, setHudOpen] = useState(false);

  const focusedSessionId = useMemo(() => {
    const wtKey = activeWorktree?.id ?? 'default';
    const layout = layoutsByWorktree[wtKey];
    const activeTab = layout?.tabs.find((t) => t.id === layout.activeTabId) ?? layout?.tabs[0];
    if (!activeTab) return null;
    return collectPaneRects(activeTab.root).find((p) => p.paneId === activeTab.focusedPaneId)?.sessionId ?? null;
  }, [activeWorktree?.id, layoutsByWorktree]);
  const mouseReportingActive = focusedSessionId ? Boolean(mouseReportingBySession[focusedSessionId]) : false;
  const focusedRenderer = focusedSessionId ? terminalRendererBySession[focusedSessionId] : undefined;

  return (
    <footer
      data-keel-status-bar=""
      className="flex h-6 min-h-[24px] shrink-0 items-center justify-between gap-4 border-t border-border bg-card px-3 text-xs text-muted-foreground select-none"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-foreground/80">
          <span
            className={cn(
              'size-1.5 rounded-full',
              engineOnline ? 'bg-status-success' : 'bg-amber-500'
            )}
          />
          {engineOnline ? 'Rust Engine' : 'Preview'}
        </span>
        {activeWorktree ? (
          <span className="truncate font-mono text-[11px] text-muted-foreground">
            {activeWorktree.branch}
            {activeWorktree.status.ahead > 0 ? ` ↑${activeWorktree.status.ahead}` : ''}
            {activeWorktree.status.behind > 0 ? ` ↓${activeWorktree.status.behind}` : ''}
          </span>
        ) : null}
        {activeWorktree && (
          <button title="Open Files to manage project locks" onClick={() => showInspector('files')}
            className={cn('inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] tabular-nums transition-colors hover:bg-accent hover:text-foreground',
              lockCount > 0 && 'text-agent-question-text')}>
            <LockKeyhole size={12} />
            {lockCount ? lockCount + (lockCount === 1 ? ' lock' : ' locks') : 'File locks'}
          </button>
        )}
        {mouseReportingActive ? (
          <span
            data-keel-mouse-hint=""
            className="hidden md:inline-flex items-center gap-1 rounded bg-keel-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-keel-accent"
            title="Mouse reporting is active inside this TUI app. Hold Shift while dragging to select text."
          >
            <MousePointerClick className="size-3" />
            Mouse capture · Shift+drag to select
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {focusedSessionId ? (
          <button
            type="button"
            onClick={() => void openTerminalDiagnostics(focusedSessionId)}
            className="hidden sm:inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            title="Open Terminal Diagnostics"
          >
            <Terminal className="size-3" />
            {focusedRenderer === 'webgl' ? 'WebGL' : focusedRenderer === 'dom' ? 'DOM' : 'Diag'}
          </button>
        ) : null}
        <Popover.Root open={hudOpen} onOpenChange={setHudOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-[11px] tabular-nums transition-colors hover:bg-accent hover:text-foreground"
              title="Inspect Rust engine memory & PTY ring buffers"
            >
              <span className="inline-flex items-center gap-1">
                <MemoryStick className="size-3" />
                {formatMb(hud.process_rss_bytes)}
              </span>
              {hud.total_tree_rss_bytes > 0 ? (
                <span className="hidden sm:inline text-muted-foreground/80">
                  Tree {formatMb(hud.total_tree_rss_bytes)}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Cpu className="size-3" />
                {hud.process_cpu_percent.toFixed(1)}%
              </span>
              <span className="text-muted-foreground/80">
                {hud.session_count} {hud.session_count === 1 ? 'term' : 'terms'}
              </span>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="top"
              align="end"
              sideOffset={6}
              className="z-50 w-80 rounded-[12px] border border-menu-border bg-popover p-3 text-xs text-popover-foreground shadow-floating"
            >
              <div className="mb-2 flex items-center justify-between border-b border-border pb-1.5">
                <span className="font-semibold text-foreground">Engine Resource Telemetry</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {formatKb(hud.total_buffer_bytes)} rings
                </span>
              </div>
              <div className="mb-2 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-md bg-muted/50 px-2 py-1.5">
                  <div className="text-muted-foreground">Engine RSS</div>
                  <div className="font-mono font-medium text-foreground">
                    {formatMb(hud.process_rss_bytes)}
                  </div>
                </div>
                <div className="rounded-md bg-muted/50 px-2 py-1.5">
                  <div className="text-muted-foreground">Full Process Tree</div>
                  <div className="font-mono font-medium text-foreground">
                    {formatMb(hud.total_tree_rss_bytes)}
                  </div>
                </div>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto scrollbar-sleek">
                {hud.per_session_buffers.length === 0 ? (
                  <div className="py-2 text-center text-[11px] text-muted-foreground">
                    No active PTY buffers
                  </div>
                ) : (
                  hud.per_session_buffers.map((b) => (
                    <div
                      key={b.session_id}
                      className="flex items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-muted/40"
                    >
                      <span className="truncate text-[11px] text-foreground">{b.title}</span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {formatKb(b.buffer_bytes)} / {formatKb(b.buffer_capacity)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        <button
          type="button"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-accent hover:text-foreground"
          aria-label="Command palette"
          title="Search everything (Ctrl+K)"
          onClick={() => openModal('command-palette')}
        >
          <Search className="size-3" />
        </button>

        <button
          type="button"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-accent hover:text-foreground"
          aria-label={muted ? 'Unmute notifications' : 'Mute notifications'}
          title={muted ? 'Unmute notifications' : 'Mute notifications'}
          onClick={() => void toggleNotificationsMuted()}
        >
          {muted ? (
            <BellOff className="size-3 text-amber-500" />
          ) : (
            <Bell className="size-3" />
          )}
        </button>

        <button
          type="button"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-accent hover:text-foreground"
          aria-label="Toggle color theme"
          title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} theme`}
          onClick={toggleTheme}
        >
          {theme === 'dark' ? <Sun className="size-3" /> : <Moon className="size-3" />}
        </button>

        <button
          type="button"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-accent hover:text-foreground"
          aria-label="Open settings"
          title="Settings (Ctrl+,)"
          onClick={() => openSettings()}
        >
          <Settings className="size-3" />
        </button>
      </div>
    </footer>
  );
}
