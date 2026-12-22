import React, { useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { clampSplitRatio, type SplitDirection, type SplitNode } from '../../lib/layout';
import type { TerminalSessionInfo } from '../../lib/types';

const TerminalPane = React.lazy(() => import('./TerminalPane').then(m => ({ default: m.TerminalPane })));

interface SplitTreeProps {
  node: SplitNode;
  sessionsById: Map<string, TerminalSessionInfo>;
  focusedPaneId: string;
  zoomedPaneId: string | null;
  flashPaneId: string | null;
  theme: 'dark' | 'light';
  fontSize: number;
  fontFamily: string;
  onFocusPane: (paneId: string) => void;
  onSplitPane: (paneId: string, dir: SplitDirection) => void;
  onClosePane: (paneId: string) => void;
  onToggleZoom: (paneId: string) => void;
  onUpdateRatio: (splitId: string, ratio: number, commit: boolean) => void;
  onTitleChange: (sessionId: string, title: string) => void;
}

export function SplitTree(props: SplitTreeProps): React.JSX.Element {
  const { node } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [draggingSplitId, setDraggingSplitId] = useState<string | null>(null);

  if (node.kind === 'leaf') {
    const session = props.sessionsById.get(node.sessionId);
    const isFocused = props.focusedPaneId === node.paneId;
    return (
      <div
        className={cn(
          'relative h-full w-full min-h-0 min-w-0 transition-opacity duration-150',
          !isFocused && !props.zoomedPaneId && 'opacity-95'
        )}
      >
        <React.Suspense fallback={<div role="status" className="p-2 text-xs text-muted-foreground">Opening terminal…</div>}>
          <TerminalPane
            paneId={node.paneId}
            sessionId={node.sessionId}
            title={session?.title ?? 'Terminal'}
            shell={session?.shell ?? 'shell'}
            status={session?.agent_status ?? 'idle'}
            theme={props.theme}
            fontSize={props.fontSize}
            fontFamily={props.fontFamily}
            focused={isFocused}
            zoomed={props.zoomedPaneId === node.paneId}
            flashFocus={props.flashPaneId === node.paneId}
            onFocus={() => props.onFocusPane(node.paneId)}
            onSplitRight={() => props.onSplitPane(node.paneId, 'horizontal')}
            onSplitDown={() => props.onSplitPane(node.paneId, 'vertical')}
            onToggleZoom={() => props.onToggleZoom(node.paneId)}
            onClose={() => props.onClosePane(node.paneId)}
            onTitleChange={(t) => props.onTitleChange(node.sessionId, t)}
          />
        </React.Suspense>
      </div>
    );
  }

  const isHorizontal = node.direction === 'horizontal';
  const ratio = clampSplitRatio(node.ratio);

  const handleDragStart = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    setDraggingSplitId(node.splitId);
    let latest = ratio;

    const computeRatio = (clientX: number, clientY: number) => {
      if (isHorizontal) {
        return clampSplitRatio((clientX - box.left) / Math.max(1, box.width));
      }
      return clampSplitRatio((clientY - box.top) / Math.max(1, box.height));
    };

    const onMove = (moveEv: PointerEvent) => {
      latest = computeRatio(moveEv.clientX, moveEv.clientY);
      props.onUpdateRatio(node.splitId, latest, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDraggingSplitId(null);
      props.onUpdateRatio(node.splitId, latest, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        'flex h-full w-full min-h-0 min-w-0',
        isHorizontal ? 'flex-row' : 'flex-col'
      )}
    >
      <div
        className="min-h-0 min-w-0 overflow-hidden"
        style={{
          flexGrow: ratio,
          flexShrink: 1,
          flexBasis: 0
        }}
      >
        <SplitTree {...props} node={node.first} />
      </div>

      <div
        role="separator"
        aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
        onPointerDown={handleDragStart}
        className={cn(
          'pane-divider',
          isHorizontal ? 'is-vertical' : 'is-horizontal',
          draggingSplitId === node.splitId && 'is-dragging'
        )}
      />

      <div
        className="min-h-0 min-w-0 overflow-hidden"
        style={{
          flexGrow: 1 - ratio,
          flexShrink: 1,
          flexBasis: 0
        }}
      >
        <SplitTree {...props} node={node.second} />
      </div>
    </div>
  );
}
