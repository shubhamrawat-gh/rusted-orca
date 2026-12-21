import type { TerminalSessionInfo } from './types';

export type SplitDirection = 'horizontal' | 'vertical';
export type NavDirection = 'left' | 'right' | 'up' | 'down';

export type SplitNode =
  | {
      kind: 'leaf';
      paneId: string;
      sessionId: string;
    }
  | {
      kind: 'split';
      splitId: string;
      direction: SplitDirection;
      ratio: number;
      first: SplitNode;
      second: SplitNode;
    };

export interface WorkspaceTab {
  id: string;
  title: string;
  customTitle?: boolean;
  root: SplitNode;
  focusedPaneId: string;
}

export interface WorktreeLayout {
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  zoomedPaneId: string | null;
}

export interface PaneRect {
  paneId: string;
  sessionId: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function nextLayoutId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(0.88, Math.max(0.12, ratio));
}

export function createSinglePaneTab(
  sessionId: string,
  title: string,
  tabId = nextLayoutId('tab'),
  paneId = nextLayoutId('pane')
): WorkspaceTab {
  return {
    id: tabId,
    title,
    root: { kind: 'leaf', paneId, sessionId },
    focusedPaneId: paneId
  };
}

export function splitPane(
  node: SplitNode,
  targetPaneId: string,
  direction: SplitDirection,
  newSessionId: string,
  newPaneId = nextLayoutId('pane'),
  splitId = nextLayoutId('split')
): SplitNode {
  if (node.kind === 'leaf') {
    if (node.paneId !== targetPaneId) {
      return node;
    }
    return {
      kind: 'split',
      splitId,
      direction,
      ratio: 0.5,
      first: node,
      second: { kind: 'leaf', paneId: newPaneId, sessionId: newSessionId }
    };
  }
  return {
    ...node,
    first: splitPane(node.first, targetPaneId, direction, newSessionId, newPaneId, splitId),
    second: splitPane(node.second, targetPaneId, direction, newSessionId, newPaneId, splitId)
  };
}

export function closePane(node: SplitNode, targetPaneId: string): SplitNode | null {
  if (node.kind === 'leaf') {
    return node.paneId === targetPaneId ? null : node;
  }
  const first = closePane(node.first, targetPaneId);
  const second = closePane(node.second, targetPaneId);
  if (!first && !second) return null;
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

export function pruneDeadSessions(
  node: SplitNode,
  liveSessionIds: ReadonlySet<string>
): SplitNode | null {
  if (node.kind === 'leaf') {
    return liveSessionIds.has(node.sessionId) ? node : null;
  }
  const first = pruneDeadSessions(node.first, liveSessionIds);
  const second = pruneDeadSessions(node.second, liveSessionIds);
  if (!first && !second) return null;
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

export function updateSplitRatio(
  node: SplitNode,
  splitId: string,
  ratio: number
): SplitNode {
  if (node.kind === 'leaf') return node;
  if (node.splitId === splitId) {
    return { ...node, ratio: clampSplitRatio(ratio) };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, ratio),
    second: updateSplitRatio(node.second, splitId, ratio)
  };
}

export function collectPaneRects(
  node: SplitNode,
  x0 = 0,
  y0 = 0,
  x1 = 1,
  y1 = 1
): PaneRect[] {
  if (node.kind === 'leaf') {
    return [{ paneId: node.paneId, sessionId: node.sessionId, x0, y0, x1, y1 }];
  }
  const r = clampSplitRatio(node.ratio);
  if (node.direction === 'horizontal') {
    const midX = x0 + (x1 - x0) * r;
    return [
      ...collectPaneRects(node.first, x0, y0, midX, y1),
      ...collectPaneRects(node.second, midX, y0, x1, y1)
    ];
  }
  const midY = y0 + (y1 - y0) * r;
  return [
    ...collectPaneRects(node.first, x0, y0, x1, midY),
    ...collectPaneRects(node.second, x0, midY, x1, y1)
  ];
}

export function collectSessionIds(node: SplitNode): string[] {
  return collectPaneRects(node).map((p) => p.sessionId);
}

export function findSpatialNeighbor(
  node: SplitNode,
  focusedPaneId: string,
  direction: NavDirection
): string | null {
  const rects = collectPaneRects(node);
  if (rects.length <= 1) return null;
  const current = rects.find((r) => r.paneId === focusedPaneId);
  if (!current) return rects[0]?.paneId ?? null;

  const curCx = (current.x0 + current.x1) / 2;
  const curCy = (current.y0 + current.y1) / 2;
  const eps = 1e-5;

  const scored = rects
    .filter((cand) => cand.paneId !== current.paneId)
    .map((cand) => {
      const cx = (cand.x0 + cand.x1) / 2;
      const cy = (cand.y0 + cand.y1) / 2;

      let primary = Infinity;
      let crossOverlap = 0;

      if (direction === 'right' && cand.x0 >= current.x1 - eps) {
        primary = cand.x0 - current.x1;
        crossOverlap = Math.max(0, Math.min(cand.y1, current.y1) - Math.max(cand.y0, current.y0));
      } else if (direction === 'left' && cand.x1 <= current.x0 + eps) {
        primary = current.x0 - cand.x1;
        crossOverlap = Math.max(0, Math.min(cand.y1, current.y1) - Math.max(cand.y0, current.y0));
      } else if (direction === 'down' && cand.y0 >= current.y1 - eps) {
        primary = cand.y0 - current.y1;
        crossOverlap = Math.max(0, Math.min(cand.x1, current.x1) - Math.max(cand.x0, current.x0));
      } else if (direction === 'up' && cand.y1 <= current.y0 + eps) {
        primary = current.y0 - cand.y1;
        crossOverlap = Math.max(0, Math.min(cand.x1, current.x1) - Math.max(cand.x0, current.x0));
      } else {
        return null;
      }

      const centerDist = Math.hypot(cx - curCx, cy - curCy);
      return {
        paneId: cand.paneId,
        primary: Math.max(0, primary),
        hasOverlap: crossOverlap > eps ? 0 : 1,
        centerDist
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (scored.length === 0) return null;
  scored.sort(
    (a, b) =>
      a.hasOverlap - b.hasOverlap ||
      a.primary - b.primary ||
      a.centerDist - b.centerDist
  );
  return scored[0]?.paneId ?? null;
}

export function reconcileLayoutWithSessions(
  rawJson: string | undefined,
  liveSessions: TerminalSessionInfo[]
): WorktreeLayout {
  const liveMap = new Map(liveSessions.map((s) => [s.id, s]));
  const liveIds = new Set(liveMap.keys());
  let parsed: Partial<WorktreeLayout> | null = null;
  if (rawJson) {
    try {
      parsed = JSON.parse(rawJson) as Partial<WorktreeLayout>;
    } catch {
      parsed = null;
    }
  }

  const tabs: WorkspaceTab[] = [];
  const coveredSessionIds = new Set<string>();

  if (parsed && Array.isArray(parsed.tabs)) {
    for (const rawTab of parsed.tabs) {
      if (!rawTab || !rawTab.root) continue;
      const pruned = pruneDeadSessions(rawTab.root, liveIds);
      if (!pruned) continue;
      const leaves = collectPaneRects(pruned);
      for (const leaf of leaves) {
        coveredSessionIds.add(leaf.sessionId);
      }
      const focusedStillExists = leaves.some((l) => l.paneId === rawTab.focusedPaneId);
      tabs.push({
        id: rawTab.id || nextLayoutId('tab'),
        title: rawTab.title || liveMap.get(leaves[0].sessionId)?.title || 'Shell',
        customTitle: rawTab.customTitle,
        root: pruned,
        focusedPaneId: focusedStillExists ? rawTab.focusedPaneId : leaves[0].paneId
      });
    }
  }

  for (const session of liveSessions) {
    if (!coveredSessionIds.has(session.id)) {
      tabs.push(createSinglePaneTab(session.id, session.title));
    }
  }

  const activeExists = tabs.some((t) => t.id === parsed?.activeTabId);
  const activeTabId = activeExists ? (parsed?.activeTabId ?? null) : (tabs[0]?.id ?? null);
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const zoomedValid =
    parsed?.zoomedPaneId &&
    activeTab &&
    collectPaneRects(activeTab.root).some((l) => l.paneId === parsed.zoomedPaneId);

  return {
    tabs,
    activeTabId,
    zoomedPaneId: zoomedValid ? (parsed?.zoomedPaneId ?? null) : null
  };
}

/**
 * Ensures a newly created terminal/agent session appears in exactly one tab and becomes active.
 * Prevents duplicate tabs when `session_created` event arrives before the RPC promise resolves.
 */
export function attachCreatedSessionTab(
  reconciled: WorktreeLayout,
  session: Pick<TerminalSessionInfo, 'id' | 'title'>,
  fallbackTitle = 'Shell'
): WorktreeLayout {
  const existingTab = reconciled.tabs.find((t) =>
    collectSessionIds(t.root).includes(session.id)
  );
  if (existingTab) {
    return {
      ...reconciled,
      activeTabId: existingTab.id,
      zoomedPaneId: null
    };
  }
  const newTab = createSinglePaneTab(session.id, session.title || fallbackTitle);
  return {
    tabs: [...reconciled.tabs, newTab],
    activeTabId: newTab.id,
    zoomedPaneId: null
  };
}

function buildRowSplit(sessionIds: string[]): SplitNode {
  if (sessionIds.length === 1) {
    return {
      kind: 'leaf',
      paneId: nextLayoutId('pane'),
      sessionId: sessionIds[0]
    };
  }
  const splitIdx = Math.floor(sessionIds.length / 2);
  const left = sessionIds.slice(0, splitIdx);
  const right = sessionIds.slice(splitIdx);
  return {
    kind: 'split',
    splitId: nextLayoutId('split'),
    direction: 'horizontal',
    ratio: clampSplitRatio(left.length / sessionIds.length),
    first: buildRowSplit(left),
    second: buildRowSplit(right)
  };
}

/**
 * Builds a balanced side-by-side split tree for N fan-out sessions.
 * Up to 4 agents render as equal-width columns; 5+ wrap into 2 side-by-side rows.
 */
export function buildBalancedSplitTree(sessionIds: string[]): SplitNode | null {
  if (sessionIds.length === 0) return null;
  if (sessionIds.length <= 4) {
    return buildRowSplit(sessionIds);
  }
  const mid = Math.ceil(sessionIds.length / 2);
  const top = sessionIds.slice(0, mid);
  const bottom = sessionIds.slice(mid);
  return {
    kind: 'split',
    splitId: nextLayoutId('split'),
    direction: 'vertical',
    ratio: 0.5,
    first: buildRowSplit(top),
    second: buildRowSplit(bottom)
  };
}
