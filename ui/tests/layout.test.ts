import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachCreatedSessionTab,
  buildBalancedSplitTree,
  clampSplitRatio,
  closePane,
  collectPaneRects,
  createSinglePaneTab,
  findSpatialNeighbor,
  reconcileLayoutWithSessions,
  splitPane,
  updateSplitRatio
} from '../src/lib/layout.ts';
import type { TerminalSessionInfo } from '../src/lib/types.ts';

function fakeSession(id: string, title = 'Shell'): TerminalSessionInfo {
  return {
    id,
    worktree_id: 'wt-1',
    title,
    shell: 'pwsh',
    cols: 100,
    rows: 30,
    buffer_bytes: 0,
    buffer_capacity: 4_194_304,
    agent_preset: null,
    agent_status: 'idle'
  };
}

test('infinite splits, spatial navigation, clamping, and collapse-on-close', () => {
  const tab = createSinglePaneTab('s1', 'Main', 't1', 'p1');
  let root = splitPane(tab.root, 'p1', 'horizontal', 's2', 'p2', 'sp1');
  root = splitPane(root, 'p2', 'vertical', 's3', 'p3', 'sp2');
  root = splitPane(root, 'p3', 'horizontal', 's4', 'p4', 'sp3');

  const rects = collectPaneRects(root);
  assert.equal(rects.length, 4);

  const rightFromP1 = findSpatialNeighbor(root, 'p1', 'right');
  assert.ok(rightFromP1 === 'p2' || rightFromP1 === 'p3');
  assert.equal(findSpatialNeighbor(root, 'p2', 'down'), 'p3');
  assert.equal(findSpatialNeighbor(root, 'p3', 'right'), 'p4');
  assert.equal(findSpatialNeighbor(root, 'p4', 'left'), 'p3');
  assert.equal(findSpatialNeighbor(root, 'p4', 'up'), 'p2');
  assert.equal(findSpatialNeighbor(root, 'p1', 'left'), null);

  root = updateSplitRatio(root, 'sp1', 0.99);
  const clampedRects = collectPaneRects(root);
  const p1Rect = clampedRects.find((r) => r.paneId === 'p1');
  assert.ok(p1Rect && Math.abs(p1Rect.x1 - clampSplitRatio(0.99)) < 1e-9);

  const collapsed = closePane(root, 'p3');
  assert.ok(collapsed);
  assert.deepEqual(
    collectPaneRects(collapsed).map((r) => r.paneId),
    ['p1', 'p2', 'p4']
  );
});

test('reconcileLayoutWithSessions preserves live splits on reload and prunes dead sessions', () => {
  let root = createSinglePaneTab('s1', 'Main', 't1', 'p1').root;
  root = splitPane(root, 'p1', 'horizontal', 's2', 'p2', 'sp1');
  root = splitPane(root, 'p2', 'vertical', 's3', 'p3', 'sp2');

  const savedJson = JSON.stringify({
    tabs: [{ id: 't1', title: 'Workspace', root, focusedPaneId: 'p2' }],
    activeTabId: 't1',
    zoomedPaneId: 'p2'
  });

  const reconciled = reconcileLayoutWithSessions(savedJson, [
    fakeSession('s1', 'One'),
    fakeSession('s3', 'Three'),
    fakeSession('s4', 'Four')
  ]);

  assert.equal(reconciled.tabs.length, 2);
  assert.deepEqual(
    collectPaneRects(reconciled.tabs[0].root).map((r) => r.sessionId),
    ['s1', 's3']
  );
  assert.equal(reconciled.tabs[0].focusedPaneId, 'p1');
  assert.equal(reconciled.zoomedPaneId, null);
  assert.deepEqual(
    collectPaneRects(reconciled.tabs[1].root).map((r) => r.sessionId),
    ['s4']
  );
});

test('buildBalancedSplitTree creates equal side-by-side panes for N agents', () => {
  assert.equal(buildBalancedSplitTree([]), null);

  const three = buildBalancedSplitTree(['a1', 'a2', 'a3']);
  assert.ok(three);
  const rects3 = collectPaneRects(three);
  assert.equal(rects3.length, 3);
  assert.deepEqual(
    rects3.map((r) => r.sessionId),
    ['a1', 'a2', 'a3']
  );
  // Each column spans full height and roughly 1/3 width.
  for (const r of rects3) {
    assert.equal(r.y0, 0);
    assert.equal(r.y1, 1);
    assert.ok(Math.abs((r.x1 - r.x0) - 1 / 3) < 0.02);
  }

  const five = buildBalancedSplitTree(['a1', 'a2', 'a3', 'a4', 'a5']);
  assert.ok(five);
  assert.equal(collectPaneRects(five).length, 5);
});

test('attachCreatedSessionTab does not duplicate a session already adopted by syncLayout', () => {
  const s1 = fakeSession('s-agent-1', 'Claude Code');
  const reconciled = reconcileLayoutWithSessions(undefined, [s1]);
  assert.equal(reconciled.tabs.length, 1);

  const updated = attachCreatedSessionTab(reconciled, s1, 'Claude Code');
  assert.equal(updated.tabs.length, 1);
  assert.equal(updated.activeTabId, reconciled.tabs[0].id);

  const s2 = fakeSession('s-agent-2', 'Codex');
  const withSecond = attachCreatedSessionTab(updated, s2, 'Codex');
  assert.equal(withSecond.tabs.length, 2);
  assert.equal(withSecond.activeTabId, withSecond.tabs[1].id);
});
