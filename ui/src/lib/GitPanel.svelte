<script lang="ts">
  import type { GitFileChange, GitWorktreeDetails } from './types';

  interface Props {
    details: GitWorktreeDetails | null;
    busy: boolean;
    onRefresh: () => Promise<void>;
    onOpenDiff: (change: GitFileChange, staged: boolean) => Promise<void>;
    onStageFile: (relPath: string) => Promise<void>;
    onUnstageFile: (relPath: string) => Promise<void>;
    onDiscardFile: (change: GitFileChange) => Promise<void>;
    onCommit: (message: string) => Promise<void>;
  }

  let {
    details,
    busy,
    onRefresh,
    onOpenDiff,
    onStageFile,
    onUnstageFile,
    onDiscardFile,
    onCommit
  }: Props = $props();

  let commitMessage = $state('');
  let pendingDiscard = $state<GitFileChange | null>(null);

  const stagedChanges = $derived(details ? details.changes.filter((c) => c.staged) : []);
  const unstagedChanges = $derived(details ? details.changes.filter((c) => c.unstaged) : []);

  function kindBadge(change: GitFileChange): string {
    switch (change.kind) {
      case 'added':
        return 'A';
      case 'deleted':
        return 'D';
      case 'renamed':
        return 'R';
      case 'copied':
        return 'C';
      case 'untracked':
        return 'U';
      case 'conflicted':
        return '!';
      default:
        return 'M';
    }
  }
</script>

<div class="git-panel">
  {#if !details}
    <div class="empty-hint">Select a project worktree to inspect git status and diffs.</div>
  {:else}
    <div class="branch-bar">
      <div class="branch-info">
        <span class="branch-name">{details.branch}</span>
        {#if details.upstream}
          <span class="upstream-name">→ {details.upstream}</span>
        {/if}
        {#if details.ahead > 0 || details.behind > 0}
          <span class="sync-counts">
            {details.ahead > 0 ? `↑${details.ahead}` : ''}
            {details.behind > 0 ? `↓${details.behind}` : ''}
          </span>
        {/if}
      </div>
      <button type="button" class="mini-btn" disabled={busy} onclick={() => void onRefresh()} title="Refresh git status">
        ↻
      </button>
    </div>

    <form
      class="commit-box"
      onsubmit={async (ev) => {
        ev.preventDefault();
        if (!commitMessage.trim() || stagedChanges.length === 0 || busy) return;
        const msg = commitMessage.trim();
        await onCommit(msg);
        commitMessage = '';
      }}
    >
      <textarea
        class="commit-input"
        rows="3"
        placeholder="Commit message for staged changes..."
        bind:value={commitMessage}
      ></textarea>
      <button
        type="submit"
        class="commit-btn"
        disabled={busy || !commitMessage.trim() || stagedChanges.length === 0}
      >
        Commit ({stagedChanges.length} staged)
      </button>
    </form>

    <div class="change-section">
      <div class="section-head">
        <span>Staged Changes</span>
        <span class="count-pill">{stagedChanges.length}</span>
      </div>
      {#if stagedChanges.length === 0}
        <div class="empty-sub">No staged changes.</div>
      {:else}
        <ul class="change-list">
          {#each stagedChanges as ch ('staged:' + ch.path)}
            <li class="change-row">
              <button
                type="button"
                class="change-open"
                title={ch.path}
                onclick={() => void onOpenDiff(ch, true)}
              >
                <span class={`kind-tag kind-${ch.kind}`}>{kindBadge(ch)}</span>
                <span class="change-path">{ch.path}</span>
              </button>
              <button
                type="button"
                class="mini-btn"
                title="Unstage file"
                disabled={busy}
                onclick={() => void onUnstageFile(ch.path)}
              >
                −
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <div class="change-section">
      <div class="section-head">
        <span>Changes</span>
        <span class="count-pill">{unstagedChanges.length}</span>
      </div>
      {#if unstagedChanges.length === 0}
        <div class="empty-sub">Working tree clean.</div>
      {:else}
        <ul class="change-list">
          {#each unstagedChanges as ch ('unstaged:' + ch.path)}
            <li class="change-row">
              <button
                type="button"
                class="change-open"
                title={ch.path}
                onclick={() => void onOpenDiff(ch, false)}
              >
                <span class={`kind-tag kind-${ch.kind}`}>{kindBadge(ch)}</span>
                <span class="change-path">{ch.path}</span>
              </button>
              <button
                type="button"
                class="mini-btn"
                title="Stage file"
                disabled={busy}
                onclick={() => void onStageFile(ch.path)}
              >
                +
              </button>
              <button
                type="button"
                class="mini-btn danger"
                title="Discard changes"
                disabled={busy}
                onclick={() => (pendingDiscard = ch)}
              >
                ↺
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>

{#if pendingDiscard}
  {@const target = pendingDiscard}
  <div class="confirm-backdrop" role="presentation">
    <div class="confirm-card" role="alertdialog" aria-modal="true">
      <h3>Discard Changes?</h3>
      <p>
        Permanently discard {target.kind === 'untracked' ? 'and delete untracked file' : 'unstaged edits to'}
        <code>{target.path}</code>?
      </p>
      <div class="confirm-actions">
        <button type="button" class="mini-btn" onclick={() => (pendingDiscard = null)}>Cancel</button>
        <button
          type="button"
          class="danger-btn"
          onclick={async () => {
            pendingDiscard = null;
            await onDiscardFile(target);
          }}
        >
          Discard
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .git-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .branch-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 8px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .branch-info {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .branch-name {
    color: var(--accent);
    font-weight: 600;
  }

  .upstream-name,
  .sync-counts {
    color: var(--text-muted);
  }

  .commit-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .commit-input {
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    font-size: var(--text-xs);
    font-family: var(--font-sans);
    resize: vertical;
  }

  .commit-btn {
    background: var(--accent);
    color: var(--text-inverse);
    border: none;
    border-radius: var(--radius-sm);
    padding: 5px 10px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .commit-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .change-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    font-weight: 600;
  }

  .count-pill {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    background: var(--bg-elevated);
    padding: 0 5px;
    border-radius: var(--radius-pill);
  }

  .change-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .change-row {
    display: flex;
    align-items: center;
    gap: 3px;
    border-radius: var(--radius-sm);
  }

  .change-row:hover {
    background: var(--bg-hover);
  }

  .change-open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 4px 5px;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    text-align: left;
    cursor: pointer;
  }

  .change-open:hover {
    color: var(--text-primary);
  }

  .change-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kind-tag {
    font-weight: 700;
    width: 12px;
    text-align: center;
    flex-shrink: 0;
  }

  .kind-added,
  .kind-untracked {
    color: var(--git-added);
  }

  .kind-modified {
    color: var(--git-modified);
  }

  .kind-deleted,
  .kind-conflicted {
    color: var(--git-deleted);
  }

  .kind-renamed,
  .kind-copied {
    color: var(--git-renamed);
  }

  .mini-btn {
    background: transparent;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    padding: 1px 6px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .mini-btn:hover:not(:disabled) {
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .mini-btn.danger:hover:not(:disabled) {
    color: var(--status-error);
    border-color: var(--status-error);
  }

  .empty-hint,
  .empty-sub {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .confirm-backdrop {
    position: fixed;
    inset: 0;
    z-index: 45;
    background: rgba(0, 0, 0, 0.5);
    display: grid;
    place-items: center;
  }

  .confirm-card {
    width: min(360px, 90vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .confirm-card h3 {
    margin: 0;
    font-size: var(--text-md);
  }

  .confirm-card p {
    margin: 0;
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .danger-btn {
    background: var(--status-error);
    color: #ffffff;
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 10px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }
</style>
