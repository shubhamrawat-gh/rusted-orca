import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Ellipsis } from 'lucide-react';
import { engineClient } from '../../engine/client';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../store/useAppStore';
import { KeelTitlebarGlyph, SidebarToggleIcon } from '../icons/KeelIcons';

export function WindowControls(): React.JSX.Element {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void engineClient.windowControls.isMaximized().then((v) => {
      if (!cancelled) setMaximized(v);
    });
    const unlistenPromise = engineClient.windowControls.onResized(() => {
      void engineClient.windowControls.isMaximized().then((v) => {
        if (!cancelled) setMaximized(v);
      });
    });
    return () => {
      cancelled = true;
      void unlistenPromise.then((u) => u());
    };
  }, []);

  return (
    <div className="window-controls">
      <button
        type="button"
        className="window-controls-btn"
        aria-label="Minimize"
        onClick={() => void engineClient.windowControls.minimize()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0 5h10v1H0z" fill="currentColor" />
        </svg>
      </button>
      <button
        type="button"
        className="window-controls-btn"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void engineClient.windowControls.toggleMaximize()}
      >
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path
              d="M2 0v2H0v8h8V8h2V0H2zm6 9H1V3h7v6zM9 7H8V2H3V1h6v6z"
              fill="currentColor"
            />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M0 0v10h10V0H0zm9 9H1V1h8v8z" fill="currentColor" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="window-controls-btn window-controls-close"
        aria-label="Close"
        onClick={() => void engineClient.windowControls.close()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path
            d="M1 0L0 1l4 4-4 4 1 1 4-4 4 4 1-1-4-4 4-4-1-1-4 4-4-4z"
            fill="currentColor"
          />
        </svg>
      </button>
    </div>
  );
}

export function TitlebarLeftControls({
  floating = false,
  showHistory = true
}: {
  floating?: boolean;
  showHistory?: boolean;
}): React.JSX.Element {
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const goBackWorktree = useAppStore((s) => s.goBackWorktree);
  const goForwardWorktree = useAppStore((s) => s.goForwardWorktree);
  const canBack = useAppStore((s) => s.worktreeHistoryIdx > 0);
  const canForward = useAppStore(
    (s) => s.worktreeHistoryIdx >= 0 && s.worktreeHistoryIdx < s.worktreeHistory.length - 1
  );

  return (
    <div
      data-tauri-drag-region
      className={cn(
        'titlebar-left shrink-0',
        floating
          ? 'titlebar-left-floating absolute top-0 left-0 z-20 w-max border-r border-border pr-1'
          : 'w-full'
      )}
    >
      <div data-tauri-drag-region className="flex h-full items-center pl-2.5">
        <KeelTitlebarGlyph className="size-[18px] shrink-0" />
        {!floating && <button className="sidebar-toggle sidebar-toggle-compact" title="Settings" aria-label="Workspace settings"
          onClick={() => useAppStore.getState().openSettings()}><Ellipsis className="size-3.5" /></button>}
        <button
          type="button"
          className="sidebar-toggle"
          aria-label="Toggle left sidebar"
          title="Toggle left sidebar (Ctrl+B)"
          onClick={toggleSidebar}
        >
          <SidebarToggleIcon side="left" size={16} />
        </button>
      </div>
      {showHistory && (
        <div className="ml-auto mr-2 flex items-center pl-1">
          <button
            type="button"
            className="sidebar-toggle sidebar-toggle-compact"
            aria-label="Go back"
            title="Go back (Alt+Left)"
            disabled={!canBack}
            onClick={goBackWorktree}
          >
            <ArrowLeft className="size-3" />
          </button>
          <button
            type="button"
            className="sidebar-toggle sidebar-toggle-compact"
            aria-label="Go forward"
            title="Go forward (Alt+Right)"
            disabled={!canForward}
            onClick={goForwardWorktree}
          >
            <ArrowRight className="size-3" />
          </button>
        </div>
      )}
    </div>
  );
}

export function RightSidebarToggle({ className }: { className?: string }): React.JSX.Element {
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  return (
    <button
      type="button"
      className={cn('sidebar-toggle', className)}
      aria-label="Toggle right sidebar"
      title="Toggle inspector (Ctrl+L)"
      onClick={() => toggleRightSidebar()}
    >
      <SidebarToggleIcon side="right" size={16} />
    </button>
  );
}
