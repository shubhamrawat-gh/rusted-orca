<script lang="ts">
  import type { DiffHunk, DiffLine, FileDiff } from './types';

  interface Props {
    diff: FileDiff;
    isUntracked: boolean;
    busy: boolean;
    onStageHunk: (patch: string) => Promise<void>;
    onUnstageHunk: (patch: string) => Promise<void>;
    onDiscardHunk: (patch: string) => Promise<void>;
    onStageFile: () => Promise<void>;
    onUnstageFile: () => Promise<void>;
    onClose: () => void;
  }

  let {
    diff,
    isUntracked,
    busy,
    onStageHunk,
    onUnstageHunk,
    onDiscardHunk,
    onStageFile,
    onUnstageFile,
    onClose
  }: Props = $props();

  let viewMode = $state<'unified' | 'split'>('unified');
  let confirmingDiscardPatch = $state<string | null>(null);

  interface SplitRow {
    left: DiffLine | null;
    right: DiffLine | null;
  }

  function toSplitRows(lines: DiffLine[]): SplitRow[] {
    const rows: SplitRow[] = [];
    let i = 0;
    while (i < lines.length) {
      const cur = lines[i];
      if (cur.kind === 'context') {
        rows.push({ left: cur, right: cur });
        i += 1;
        continue;
      }
      if (cur.kind === 'delete') {
        const dels: DiffLine[] = [];
        const adds: DiffLine[] = [];
        while (i < lines.length && lines[i].kind === 'delete') {
          dels.push(lines[i]);
          i += 1;
        }
        while (i < lines.length && lines[i].kind === 'add') {
          adds.push(lines[i]);
          i += 1;
        }
        const count = Math.max(dels.length, adds.length);
        for (let k = 0; k < count; k += 1) {
          rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
        }
        continue;
      }
      rows.push({ left: null, right: cur });
      i += 1;
    }
    return rows;
  }
</script>

<div class="diff-shell">
  <header class="diff-bar">
    <div class="diff-title-group">
      <span class="diff-badge" class:staged={diff.staged}>
        {diff.staged ? 'Staged' : isUntracked ? 'Untracked' : 'Unstaged'}
      </span>
      <span class="diff-path">{diff.path}</span>
      {#if diff.old_path}
        <span class="diff-rename">from {diff.old_path}</span>
      {/if}
      {#if diff.truncated}
        <span class="diff-warn">Truncated to render budget</span>
      {/if}
    </div>

    <div class="diff-controls">
      <div class="segmented" role="group" aria-label="Diff view mode">
        <button
          type="button"
          class="seg-btn"
          class:active={viewMode === 'unified'}
          onclick={() => (viewMode = 'unified')}
        >
          Unified
        </button>
        <button
          type="button"
          class="seg-btn"
          class:active={viewMode === 'split'}
          onclick={() => (viewMode = 'split')}
        >
          Split
        </button>
      </div>
      {#if diff.staged}
        <button type="button" class="icon-btn" disabled={busy} onclick={() => void onUnstageFile()}>
          Unstage File
        </button>
      {:else}
        <button type="button" class="icon-btn" disabled={busy} onclick={() => void onStageFile()}>
          Stage File
        </button>
      {/if}
      <button type="button" class="icon-btn" onclick={onClose}>Back to Terminals</button>
    </div>
  </header>

  <div class="diff-scroll">
    {#if diff.is_binary}
      <div class="diff-empty">Binary file changed — textual diff unavailable.</div>
    {:else if diff.hunks.length === 0}
      <div class="diff-empty">No textual diff lines in this selection.</div>
    {:else}
      {#each diff.hunks as hunk, idx (hunk.header + ':' + idx)}
        <section class="hunk-card">
          <div class="hunk-header">
            <code class="hunk-range">{hunk.header}</code>
            <div class="hunk-actions">
              {#if diff.staged}
                <button
                  type="button"
                  class="hunk-btn"
                  disabled={busy}
                  onclick={() => void onUnstageHunk(hunk.patch)}
                >
                  Unstage Hunk
                </button>
              {:else if !isUntracked}
                <button
                  type="button"
                  class="hunk-btn"
                  disabled={busy}
                  onclick={() => void onStageHunk(hunk.patch)}
                >
                  Stage Hunk
                </button>
                <button
                  type="button"
                  class="hunk-btn danger"
                  disabled={busy}
                  onclick={() => (confirmingDiscardPatch = hunk.patch)}
                >
                  Discard Hunk
                </button>
              {/if}
            </div>
          </div>

          {#if viewMode === 'unified'}
            <table class="diff-table">
              <tbody>
                {#each hunk.lines as line, lineIdx (lineIdx)}
                  <tr class={`line-row kind-${line.kind}`}>
                    <td class="ln">{line.old_line ?? ''}</td>
                    <td class="ln">{line.new_line ?? ''}</td>
                    <td class="sig">
                      {line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : ' '}
                    </td>
                    <td class="code"><pre>{line.text}</pre></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else}
            <table class="diff-table split-table">
              <tbody>
                {#each toSplitRows(hunk.lines) as row, rowIdx (rowIdx)}
                  <tr>
                    <td class="ln">{row.left?.old_line ?? ''}</td>
                    <td class={`code split-cell ${row.left ? 'kind-' + row.left.kind : 'empty-side'}`}>
                      <pre>{row.left?.text ?? ''}</pre>
                    </td>
                    <td class="ln">{row.right?.new_line ?? ''}</td>
                    <td class={`code split-cell ${row.right ? 'kind-' + row.right.kind : 'empty-side'}`}>
                      <pre>{row.right?.text ?? ''}</pre>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </section>
      {/each}
    {/if}
  </div>
</div>

{#if confirmingDiscardPatch}
  {@const targetPatch = confirmingDiscardPatch}
  <div class="confirm-backdrop" role="presentation">
    <div class="confirm-card" role="alertdialog" aria-modal="true">
      <h3>Discard Hunk?</h3>
      <p>This permanently reverts the selected hunk in your working tree.</p>
      <div class="confirm-actions">
        <button type="button" class="icon-btn" onclick={() => (confirmingDiscardPatch = null)}>
          Cancel
        </button>
        <button
          type="button"
          class="danger-btn"
          onclick={async () => {
            confirmingDiscardPatch = null;
            await onDiscardHunk(targetPatch);
          }}
        >
          Discard Hunk
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .diff-shell {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-terminal);
  }

  .diff-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    flex-wrap: wrap;
  }

  .diff-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .diff-badge {
    font-size: var(--text-2xs);
    font-family: var(--font-mono);
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--git-modified) 18%, transparent);
    color: var(--git-modified);
  }

  .diff-badge.staged {
    background: color-mix(in srgb, var(--git-added) 18%, transparent);
    color: var(--git-added);
  }

  .diff-path {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    color: var(--text-primary);
  }

  .diff-rename,
  .diff-warn {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  .diff-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .segmented {
    display: inline-flex;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .seg-btn {
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 2px 8px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .seg-btn.active {
    background: var(--bg-active);
    color: var(--accent);
    font-weight: 600;
  }

  .diff-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .diff-empty {
    color: var(--text-muted);
    font-size: var(--text-sm);
    padding: 24px;
    text-align: center;
  }

  .hunk-card {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-canvas);
  }

  .hunk-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 10px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
  }

  .hunk-range {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .hunk-actions {
    display: flex;
    gap: 6px;
  }

  .hunk-btn {
    background: var(--bg-elevated);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 1px 7px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .hunk-btn:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .hunk-btn.danger:hover:not(:disabled) {
    color: var(--status-error);
    border-color: var(--status-error);
  }

  .diff-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .diff-table pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-all;
    font-family: inherit;
  }

  .ln {
    width: 40px;
    padding: 0 6px;
    text-align: right;
    color: var(--text-muted);
    user-select: none;
    border-right: 1px solid var(--border-subtle);
    vertical-align: top;
  }

  .sig {
    width: 16px;
    text-align: center;
    user-select: none;
    vertical-align: top;
  }

  .code {
    padding: 0 8px;
    vertical-align: top;
  }

  .split-cell {
    width: 46%;
  }

  .kind-add {
    background: color-mix(in srgb, var(--git-added) 13%, transparent);
  }

  .kind-delete {
    background: color-mix(in srgb, var(--git-deleted) 14%, transparent);
  }

  .empty-side {
    background: color-mix(in srgb, var(--bg-surface) 50%, transparent);
  }

  .icon-btn {
    background: transparent;
    color: var(--text-secondary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 3px 8px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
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
</style>
