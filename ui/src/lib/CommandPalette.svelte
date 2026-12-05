<script module lang="ts">
  export interface PaletteItem {
    id: string;
    category: 'Command' | 'Worktree' | 'Terminal' | 'Agent' | 'File';
    label: string;
    detail?: string;
    shortcut?: string;
    run: () => void | Promise<void>;
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { fuzzyScore } from './fuzzy';

  interface Props {
    items: PaletteItem[];
    loadingFiles?: boolean;
    onClose: () => void;
  }

  let { items, loadingFiles = false, onClose }: Props = $props();

  let query = $state('');
  let selectedIdx = $state(0);
  let inputEl: HTMLInputElement | undefined = $state();

  const ranked = $derived(
    (() => {
      const q = query.trim();
      if (!q) {
        return items.slice(0, 80).map((item) => ({ item, indices: [] as number[], score: 0 }));
      }
      const matches: Array<{ item: PaletteItem; indices: number[]; score: number }> = [];
      for (const item of items) {
        const labelHit = fuzzyScore(q, item.label);
        const detailHit = item.detail ? fuzzyScore(q, item.detail) : null;
        if (labelHit || detailHit) {
          const score =
            (labelHit ? labelHit.score + 10 : 0) +
            (detailHit ? Math.floor(detailHit.score * 0.5) : 0);
          matches.push({
            item,
            indices: labelHit?.indices ?? [],
            score
          });
        }
      }
      matches.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
      return matches.slice(0, 80);
    })()
  );

  $effect(() => {
    if (selectedIdx >= ranked.length) {
      selectedIdx = Math.max(0, ranked.length - 1);
    }
  });

  function executeSelected(): void {
    const entry = ranked[selectedIdx];
    if (!entry) return;
    onClose();
    void entry.item.run();
  }

  function renderLabelSegments(
    label: string,
    indices: number[]
  ): Array<{ text: string; hit: boolean }> {
    if (indices.length === 0) return [{ text: label, hit: false }];
    const hitSet = new Set(indices);
    const out: Array<{ text: string; hit: boolean }> = [];
    let cur = '';
    let curHit = hitSet.has(0);
    for (let i = 0; i < label.length; i += 1) {
      const h = hitSet.has(i);
      if (h !== curHit && cur.length > 0) {
        out.push({ text: cur, hit: curHit });
        cur = '';
      }
      curHit = h;
      cur += label[i];
    }
    if (cur.length > 0) out.push({ text: cur, hit: curHit });
    return out;
  }

  onMount(() => {
    inputEl?.focus();
  });
</script>

<div
  class="palette-backdrop"
  role="presentation"
  onclick={(ev) => {
    if (ev.target === ev.currentTarget) onClose();
  }}
>
  <div class="palette-card" role="dialog" aria-modal="true" aria-label="Command Palette">
    <div class="palette-input-row">
      <input
        bind:this={inputEl}
        bind:value={query}
        class="palette-input"
        type="text"
        placeholder="Search worktrees, terminals, agents, files, or commands..."
        oninput={() => (selectedIdx = 0)}
        onkeydown={(ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault();
            onClose();
          } else if (ev.key === 'ArrowDown') {
            ev.preventDefault();
            if (ranked.length > 0) selectedIdx = (selectedIdx + 1) % ranked.length;
          } else if (ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (ranked.length > 0) selectedIdx = (selectedIdx - 1 + ranked.length) % ranked.length;
          } else if (ev.key === 'Enter') {
            ev.preventDefault();
            executeSelected();
          }
        }}
      />
      {#if loadingFiles}
        <span class="palette-loading">Indexing...</span>
      {/if}
    </div>

    <ul class="palette-list" role="listbox">
      {#if ranked.length === 0}
        <li class="palette-empty">No matching worktrees, terminals, agents, files, or commands.</li>
      {:else}
        {#each ranked as row, idx (row.item.id)}
          <li role="option" aria-selected={idx === selectedIdx}>
            <button
              type="button"
              class="palette-row"
              class:selected={idx === selectedIdx}
              onmouseenter={() => (selectedIdx = idx)}
              onclick={() => {
                selectedIdx = idx;
                executeSelected();
              }}
            >
              <span class={`cat-badge cat-${row.item.category.toLowerCase()}`}>
                {row.item.category}
              </span>
              <span class="row-text">
                <span class="row-label">
                  {#each renderLabelSegments(row.item.label, row.indices) as seg, sIdx (sIdx)}
                    {#if seg.hit}
                      <mark class="match-hit">{seg.text}</mark>
                    {:else}
                      {seg.text}
                    {/if}
                  {/each}
                </span>
                {#if row.item.detail}
                  <span class="row-detail">{row.item.detail}</span>
                {/if}
              </span>
              {#if row.item.shortcut}
                <kbd class="row-kbd">{row.item.shortcut}</kbd>
              {/if}
            </button>
          </li>
        {/each}
      {/if}
    </ul>
  </div>
</div>

<style>
  .palette-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 10vh;
  }

  .palette-card {
    width: min(620px, 94vw);
    max-height: 70vh;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-floating);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .palette-input-row {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border-subtle);
    padding: 8px 12px;
    gap: 8px;
  }

  .palette-input {
    flex: 1;
    background: transparent;
    border: none;
    color: var(--text-primary);
    font-size: var(--text-md);
    font-family: var(--font-sans);
    outline: none;
  }

  .palette-loading {
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .palette-list {
    list-style: none;
    margin: 0;
    padding: 6px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .palette-empty {
    padding: 16px;
    text-align: center;
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  .palette-row {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    text-align: left;
    cursor: pointer;
    font-size: var(--text-sm);
  }

  .palette-row.selected {
    background: var(--bg-active);
    color: var(--text-primary);
  }

  .cat-badge {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    padding: 1px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-muted);
    width: 64px;
    text-align: center;
    flex-shrink: 0;
  }

  .cat-badge.cat-worktree {
    color: var(--accent);
  }

  .cat-badge.cat-agent {
    color: var(--status-working);
  }

  .cat-badge.cat-terminal {
    color: var(--status-done);
  }

  .row-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .row-label {
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-detail {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .match-hit {
    background: transparent;
    color: var(--accent);
    font-weight: 700;
  }

  .row-kbd {
    font-family: var(--font-mono);
    font-size: var(--text-2xs);
    color: var(--text-muted);
    background: var(--bg-canvas);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 1px 5px;
    flex-shrink: 0;
  }
</style>
