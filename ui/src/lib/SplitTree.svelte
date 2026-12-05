<script lang="ts">
  import Self from './SplitTree.svelte';
  import TerminalPane from './TerminalPane.svelte';
  import { clampSplitRatio, type SplitDirection, type SplitNode } from './layout';
  import type { AgentStatus, TerminalSessionInfo, WorktreeInfo } from './types';

  interface Props {
    node: SplitNode;
    sessionsById: ReadonlyMap<string, TerminalSessionInfo>;
    worktreesById?: ReadonlyMap<string, WorktreeInfo>;
    showWorktreeBadge?: boolean;
    focusedPaneId: string;
    isSplitRoot?: boolean;
    theme: 'dark' | 'light';
    fontSize?: number;
    fontFamily?: string;
    onFocusPane: (paneId: string) => void;
    onSplitPane: (paneId: string, direction: SplitDirection) => void;
    onClosePane: (paneId: string) => void;
    onToggleZoom: (paneId: string) => void;
    onRatioChange: (splitId: string, ratio: number) => void;
    onTitleChange: (sessionId: string, title: string) => void;
  }

  let {
    node,
    sessionsById,
    worktreesById,
    showWorktreeBadge = false,
    focusedPaneId,
    isSplitRoot = false,
    theme,
    fontSize = 13,
    fontFamily = "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, monospace",
    onFocusPane,
    onSplitPane,
    onClosePane,
    onToggleZoom,
    onRatioChange,
    onTitleChange
  }: Props = $props();

  function statusLabel(status: AgentStatus): string {
    switch (status) {
      case 'working':
        return 'Working';
      case 'needs-input':
        return 'Needs input';
      case 'done':
        return 'Done';
      case 'exited':
        return 'Exited';
      default:
        return 'Idle';
    }
  }

  let splitContainerEl: HTMLDivElement | undefined = $state();
  let dragging = $state(false);

  function startResizeDrag(ev: PointerEvent, splitId: string, direction: SplitDirection): void {
    const container = splitContainerEl;
    if (!container) return;
    ev.preventDefault();
    dragging = true;
    const target = ev.currentTarget as HTMLElement | null;
    target?.setPointerCapture(ev.pointerId);

    const updateFromPointer = (clientX: number, clientY: number) => {
      const rect = container.getBoundingClientRect();
      if (direction === 'horizontal' && rect.width > 0) {
        onRatioChange(splitId, clampSplitRatio((clientX - rect.left) / rect.width));
      } else if (direction === 'vertical' && rect.height > 0) {
        onRatioChange(splitId, clampSplitRatio((clientY - rect.top) / rect.height));
      }
    };

    const onMove = (moveEv: PointerEvent) => {
      updateFromPointer(moveEv.clientX, moveEv.clientY);
    };

    const onUp = () => {
      dragging = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }
</script>

{#if node.kind === 'leaf'}
  {@const session = sessionsById.get(node.sessionId)}
  {@const wt = session ? worktreesById?.get(session.worktree_id) : undefined}
  {@const isFocused = node.paneId === focusedPaneId}
  <div
    class="split-leaf"
    class:focused={isFocused && isSplitRoot}
    class:multi={isSplitRoot}
  >
    {#if session && (session.agent_preset || showWorktreeBadge || isSplitRoot)}
      <div class="pane-header-bar">
        <span class={`agent-pill status-${session.agent_status}`}>
          <span class="agent-dot" aria-hidden="true"></span>
          <span>{statusLabel(session.agent_status)}</span>
        </span>
        <span class="pane-title">{session.title}</span>
        {#if showWorktreeBadge && wt}
          <span class="pane-branch" title={wt.path}>{wt.branch}</span>
        {/if}
      </div>
    {/if}

    <div class="pane-toolbar" role="toolbar" aria-label="Pane actions">
      <button
        type="button"
        class="pane-btn"
        title="Split Right (Ctrl+Shift+D)"
        aria-label="Split right"
        onclick={() => onSplitPane(node.paneId, 'horizontal')}
      >
        ◫
      </button>
      <button
        type="button"
        class="pane-btn"
        title="Split Down (Ctrl+Shift+E)"
        aria-label="Split down"
        onclick={() => onSplitPane(node.paneId, 'vertical')}
      >
        ⊟
      </button>
      {#if isSplitRoot}
        <button
          type="button"
          class="pane-btn"
          title="Zoom Pane (Ctrl+Shift+Z)"
          aria-label="Zoom pane"
          onclick={() => onToggleZoom(node.paneId)}
        >
          ⤢
        </button>
      {/if}
      <button
        type="button"
        class="pane-btn close"
        title="Close Pane (Ctrl+Shift+W)"
        aria-label="Close pane"
        onclick={() => onClosePane(node.paneId)}
      >
        ×
      </button>
    </div>

    {#if session}
      <TerminalPane
        sessionId={session.id}
        {theme}
        {fontSize}
        {fontFamily}
        status={session.agent_status}
        visible={true}
        focused={isFocused}
        onFocus={() => onFocusPane(node.paneId)}
        {onTitleChange}
      />
    {:else}
      <div class="missing-session">Terminal session disconnected.</div>
    {/if}
  </div>
{:else}
  {@const firstPct = `${(clampSplitRatio(node.ratio) * 100).toFixed(3)}%`}
  {@const secondPct = `${((1 - clampSplitRatio(node.ratio)) * 100).toFixed(3)}%`}
  <div
    class="split-node"
    class:horizontal={node.direction === 'horizontal'}
    class:vertical={node.direction === 'vertical'}
    class:dragging
    bind:this={splitContainerEl}
  >
    <div class="split-child" style="flex: 0 0 calc({firstPct} - 2px);">
      <Self
        node={node.first}
        {sessionsById}
        {worktreesById}
        {showWorktreeBadge}
        {focusedPaneId}
        isSplitRoot={true}
        {theme}
        {fontSize}
        {fontFamily}
        {onFocusPane}
        {onSplitPane}
        {onClosePane}
        {onToggleZoom}
        {onRatioChange}
        {onTitleChange}
      />
    </div>
    <div
      class="split-sash"
      class:horizontal={node.direction === 'horizontal'}
      class:vertical={node.direction === 'vertical'}
      role="separator"
      aria-orientation={node.direction === 'horizontal' ? 'vertical' : 'horizontal'}
      onpointerdown={(ev) => startResizeDrag(ev, node.splitId, node.direction)}
    ></div>
    <div class="split-child" style="flex: 0 0 calc({secondPct} - 2px);">
      <Self
        node={node.second}
        {sessionsById}
        {worktreesById}
        {showWorktreeBadge}
        {focusedPaneId}
        isSplitRoot={true}
        {theme}
        {fontSize}
        {fontFamily}
        {onFocusPane}
        {onSplitPane}
        {onClosePane}
        {onToggleZoom}
        {onRatioChange}
        {onTitleChange}
      />
    </div>
  </div>
{/if}

<style>
  .split-node {
    display: flex;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .split-node.horizontal {
    flex-direction: row;
  }

  .split-node.vertical {
    flex-direction: column;
  }

  .split-node.dragging {
    user-select: none;
  }

  .split-child {
    min-width: 0;
    min-height: 0;
    display: flex;
  }

  .split-sash {
    flex: 0 0 4px;
    background: var(--border-subtle);
    transition: background-color 120ms ease;
    touch-action: none;
  }

  .split-sash:hover,
  .split-node.dragging > .split-sash {
    background: var(--accent);
  }

  .split-sash.horizontal {
    cursor: col-resize;
  }

  .split-sash.vertical {
    cursor: row-resize;
  }

  .split-leaf {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-top: 2px solid transparent;
    box-sizing: border-box;
  }

  .split-leaf.multi {
    opacity: 0.92;
  }

  .split-leaf.focused {
    opacity: 1;
    border-top-color: var(--accent);
  }

  .pane-toolbar {
    position: absolute;
    top: 4px;
    right: 8px;
    z-index: 12;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px 4px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--bg-elevated) 88%, transparent);
    border: 1px solid var(--border-subtle);
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .split-leaf:hover .pane-toolbar,
  .split-leaf.focused .pane-toolbar {
    opacity: 1;
  }

  .pane-btn {
    background: transparent;
    border: none;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 1px 5px;
    font-size: var(--text-xs);
    line-height: 1.2;
    border-radius: var(--radius-sm);
  }

  .pane-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .pane-btn.close:hover {
    color: var(--status-error);
  }

  .missing-session {
    flex: 1;
    display: grid;
    place-items: center;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .pane-header-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    font-size: var(--text-2xs);
    font-family: var(--font-mono);
    color: var(--text-secondary);
    min-height: 20px;
    padding-right: 78px;
  }

  .pane-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-primary);
  }

  .pane-branch {
    color: var(--accent);
    background: var(--accent-muted);
    padding: 0 5px;
    border-radius: var(--radius-sm);
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .agent-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 5px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    font-size: var(--text-2xs);
    flex-shrink: 0;
  }

  .agent-dot {
    width: 6px;
    height: 6px;
    border-radius: var(--radius-pill);
    background: var(--status-idle);
  }

  .agent-pill.status-working {
    color: var(--status-working);
    border-color: color-mix(in srgb, var(--status-working) 45%, transparent);
  }

  .agent-pill.status-working .agent-dot {
    background: var(--status-working);
  }

  .agent-pill.status-needs-input {
    color: var(--status-needs-input);
    border-color: color-mix(in srgb, var(--status-needs-input) 55%, transparent);
  }

  .agent-pill.status-needs-input .agent-dot {
    background: var(--status-needs-input);
  }

  .agent-pill.status-done {
    color: var(--status-done);
    border-color: color-mix(in srgb, var(--status-done) 50%, transparent);
  }

  .agent-pill.status-done .agent-dot {
    background: var(--status-done);
  }

  .agent-pill.status-exited {
    color: var(--text-muted);
  }
</style>
