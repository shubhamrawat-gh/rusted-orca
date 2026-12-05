<script lang="ts">
  import { onMount } from 'svelte';
  import { Compartment, EditorState, type Extension } from '@codemirror/state';
  import {
    EditorView,
    highlightActiveLine,
    keymap,
    lineNumbers
  } from '@codemirror/view';
  import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
  import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
  import { oneDark } from '@codemirror/theme-one-dark';
  import { css } from '@codemirror/lang-css';
  import { html } from '@codemirror/lang-html';
  import { javascript } from '@codemirror/lang-javascript';
  import { json } from '@codemirror/lang-json';
  import { markdown } from '@codemirror/lang-markdown';
  import { python } from '@codemirror/lang-python';
  import { rust } from '@codemirror/lang-rust';
  import type { FileDocument } from './types';

  interface Props {
    document: FileDocument;
    theme: 'dark' | 'light';
    saving: boolean;
    onSave: (relPath: string, content: string) => Promise<void>;
    onClose: () => void;
  }

  let { document: fileDoc, theme, saving, onSave, onClose }: Props = $props();

  let editorHost: HTMLDivElement | undefined = $state();
  let dirty = $state(false);
  let draftContent = '';
  let loadedPath = '';

  let view: EditorView | null = null;
  const themeCompartment = new Compartment();
  const langCompartment = new Compartment();

  function languageExtensionFor(path: string): Extension {
    const lower = path.toLowerCase();
    if (lower.endsWith('.rs')) return rust();
    if (lower.endsWith('.ts') || lower.endsWith('.tsx')) {
      return javascript({ typescript: true, jsx: lower.endsWith('.tsx') });
    }
    if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.jsx')) {
      return javascript({ jsx: lower.endsWith('.jsx') });
    }
    if (lower.endsWith('.json')) return json();
    if (lower.endsWith('.md') || lower.endsWith('.markdown')) return markdown();
    if (lower.endsWith('.css')) return css();
    if (lower.endsWith('.html') || lower.endsWith('.svelte')) return html();
    if (lower.endsWith('.py')) return python();
    return [];
  }

  function themeExtensionFor(mode: 'dark' | 'light'): Extension {
    const base = EditorView.theme(
      {
        '&': {
          height: '100%',
          fontSize: '13px',
          backgroundColor: 'var(--bg-terminal)',
          color: 'var(--text-primary)'
        },
        '.cm-scroller': {
          fontFamily: 'var(--font-mono)',
          lineHeight: '1.45'
        },
        '.cm-gutters': {
          backgroundColor: 'var(--bg-surface)',
          borderRight: '1px solid var(--border-subtle)',
          color: 'var(--text-muted)'
        }
      },
      { dark: mode === 'dark' }
    );
    return mode === 'dark' ? [base, oneDark] : [base, syntaxHighlighting(defaultHighlightStyle)];
  }

  async function triggerSave(): Promise<void> {
    if (fileDoc.is_binary || fileDoc.truncated || saving) return;
    const text = view ? view.state.doc.toString() : draftContent;
    await onSave(fileDoc.path, text);
    dirty = false;
  }

  $effect(() => {
    if (view) {
      view.dispatch({
        effects: themeCompartment.reconfigure(themeExtensionFor(theme))
      });
    }
  });

  $effect(() => {
    const nextPath = fileDoc.path;
    const nextContent = fileDoc.content;
    if (view && (nextPath !== loadedPath || (nextContent !== view.state.doc.toString() && !dirty))) {
      loadedPath = nextPath;
      draftContent = nextContent;
      dirty = false;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: nextContent },
        effects: langCompartment.reconfigure(languageExtensionFor(nextPath))
      });
    }
  });

  onMount(() => {
    const host = editorHost;
    if (!host || fileDoc.is_binary) return;
    loadedPath = fileDoc.path;
    draftContent = fileDoc.content;

    const state = EditorState.create({
      doc: fileDoc.content,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
          {
            key: 'Mod-s',
            run: () => {
              void triggerSave();
              return true;
            }
          }
        ]),
        EditorView.editable.of(!fileDoc.truncated),
        langCompartment.of(languageExtensionFor(fileDoc.path)),
        themeCompartment.of(themeExtensionFor(theme)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            draftContent = update.state.doc.toString();
            dirty = draftContent !== fileDoc.content;
          }
        })
      ]
    });

    view = new EditorView({ state, parent: host });
    return () => {
      view?.destroy();
      view = null;
    };
  });
</script>

<div class="editor-shell">
  <header class="editor-bar">
    <div class="editor-meta">
      <span class="editor-path" title={fileDoc.abs_path}>{fileDoc.path}</span>
      {#if dirty}
        <span class="dirty-pill">Modified</span>
      {/if}
      {#if fileDoc.truncated}
        <span class="warn-pill">Read-only (truncated &gt; 2 MiB)</span>
      {/if}
    </div>
    <div class="editor-actions">
      <button
        type="button"
        class="primary-btn"
        disabled={!dirty || saving || fileDoc.is_binary || fileDoc.truncated}
        onclick={() => void triggerSave()}
      >
        {saving ? 'Saving...' : 'Save (Ctrl+S)'}
      </button>
      <button type="button" class="icon-btn" onclick={onClose}>Back to Terminals</button>
    </div>
  </header>

  {#if fileDoc.is_binary}
    <div class="binary-notice">Binary file ({fileDoc.size} bytes) — preview omitted.</div>
  {:else}
    <div class="editor-host" bind:this={editorHost}></div>
  {/if}
</div>

<style>
  .editor-shell {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-terminal);
  }

  .editor-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
  }

  .editor-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .editor-path {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dirty-pill {
    font-size: var(--text-2xs);
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--status-needs-input) 18%, transparent);
    color: var(--status-needs-input);
  }

  .warn-pill {
    font-size: var(--text-2xs);
    padding: 1px 6px;
    border-radius: var(--radius-pill);
    background: var(--bg-elevated);
    color: var(--text-secondary);
  }

  .editor-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .editor-host {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .binary-notice {
    flex: 1;
    display: grid;
    place-items: center;
    color: var(--text-muted);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }

  .primary-btn {
    background: var(--accent);
    color: var(--text-inverse);
    border: none;
    border-radius: var(--radius-sm);
    padding: 3px 10px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }

  .primary-btn:disabled {
    opacity: 0.45;
    cursor: default;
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

  .icon-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
</style>
