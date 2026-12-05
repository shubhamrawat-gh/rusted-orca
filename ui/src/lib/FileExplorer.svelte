<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import type { FileTreeEntry } from './types';

  interface Props {
    worktreeId: string;
    activeFilePath: string | null;
    refreshSignal?: number;
    onOpenFile: (relPath: string) => void;
  }

  let { worktreeId, activeFilePath, refreshSignal = 0, onOpenFile }: Props = $props();

  let childrenByDir = $state<Record<string, FileTreeEntry[]>>({});
  let expandedDirs = $state<Record<string, boolean>>({ '': true });
  let loadingDir = $state<string | null>(null);
  let loadError = $state<string | null>(null);

  async function loadDir(relDir: string): Promise<void> {
    loadingDir = relDir;
    loadError = null;
    try {
      const items = await invoke<FileTreeEntry[]>('list_worktree_dir', {
        worktreeId,
        relDir
      });
      childrenByDir = { ...childrenByDir, [relDir]: items };
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingDir = null;
    }
  }

  async function toggleDir(entry: FileTreeEntry): Promise<void> {
    const currentlyExpanded = Boolean(expandedDirs[entry.path]);
    expandedDirs = { ...expandedDirs, [entry.path]: !currentlyExpanded };
    if (!currentlyExpanded && !childrenByDir[entry.path]) {
      await loadDir(entry.path);
    }
  }

  function handleDragStart(ev: DragEvent, entry: FileTreeEntry): void {
    if (!ev.dataTransfer) return;
    ev.dataTransfer.setData('text/x-keel-path', entry.abs_path);
    ev.dataTransfer.setData('text/plain', entry.abs_path);
    ev.dataTransfer.effectAllowed = 'copy';
  }

  $effect(() => {
    const _wt = worktreeId;
    const _sig = refreshSignal;
    void _wt;
    void _sig;
    childrenByDir = {};
    expandedDirs = { '': true };
    void loadDir('');
  });

  function flattenTree(
    dirPath: string,
    depth: number
  ): Array<{ entry: FileTreeEntry; depth: number }> {
    const items = childrenByDir[dirPath] ?? [];
    const out: Array<{ entry: FileTreeEntry; depth: number }> = [];
    for (const entry of items) {
      out.push({ entry, depth });
      if (entry.is_dir && expandedDirs[entry.path]) {
        out.push(...flattenTree(entry.path, depth + 1));
      }
    }
    return out;
  }

  const visibleNodes = $derived(flattenTree('', 0));
</script>

<div class="explorer">
  <div class="explorer-head">
    <span class="explorer-hint">Drag any path into a terminal</span>
    <button
      type="button"
      class="refresh-btn"
      title="Refresh files"
      onclick={() => {
        childrenByDir = {};
        void loadDir('');
      }}
    >
      ↻
    </button>
  </div>

  {#if loadError}
    <div class="explorer-error">{loadError}</div>
  {:else if loadingDir === '' && visibleNodes.length === 0}
    <div class="explorer-empty">Loading files...</div>
  {:else if visibleNodes.length === 0}
    <div class="explorer-empty">Empty directory.</div>
  {:else}
    <ul class="tree-list" role="tree" aria-label="Worktree files">
      {#each visibleNodes as row (row.entry.path)}
        {@const isExpanded = row.entry.is_dir && Boolean(expandedDirs[row.entry.path])}
        <li
          class="tree-row"
          class:active={!row.entry.is_dir && row.entry.path === activeFilePath}
          style="padding-left: {8 + row.depth * 14}px;"
        >
          <button
            type="button"
            class="tree-btn"
            draggable="true"
            ondragstart={(ev) => handleDragStart(ev, row.entry)}
            title={row.entry.abs_path}
            onclick={() => {
              if (row.entry.is_dir) {
                void toggleDir(row.entry);
              } else {
                onOpenFile(row.entry.path);
              }
            }}
          >
            <span class="tree-glyph" aria-hidden="true">
              {#if row.entry.is_dir}
                {isExpanded ? '▾' : '▸'}
              {:else}
                ·
              {/if}
            </span>
            <span class="tree-name" class:is-dir={row.entry.is_dir}>{row.entry.name}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .explorer {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }

  .explorer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 6px;
  }

  .explorer-hint {
    font-size: var(--text-2xs);
    color: var(--text-muted);
  }

  .refresh-btn {
    background: transparent;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
    color: var(--text-secondary);
    cursor: pointer;
    font-size: var(--text-xs);
    padding: 0 5px;
  }

  .refresh-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tree-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .tree-row {
    border-radius: var(--radius-sm);
  }

  .tree-row:hover {
    background: var(--bg-hover);
  }

  .tree-row.active {
    background: var(--bg-active);
  }

  .tree-btn {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 5px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 3px 6px 3px 0;
    font-size: var(--text-xs);
    font-family: var(--font-mono);
    text-align: left;
    cursor: pointer;
    min-width: 0;
  }

  .tree-row.active .tree-btn {
    color: var(--text-primary);
  }

  .tree-glyph {
    width: 10px;
    text-align: center;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .tree-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tree-name.is-dir {
    color: var(--text-primary);
    font-weight: 500;
  }

  .explorer-empty,
  .explorer-error {
    font-size: var(--text-xs);
    color: var(--text-muted);
    padding: 4px 0;
  }

  .explorer-error {
    color: var(--status-error);
  }
</style>
