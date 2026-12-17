import React, { useEffect, useRef, useState } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { Save, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { FileLockButton, blocksEditor, useFileLock } from '../inspector/FileLocks';
import type { FileDocument } from '../../lib/types';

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
  if (lower.endsWith('.html')) return html();
  if (lower.endsWith('.py')) return python();
  return [];
}

function themeExtensionFor(mode: 'dark' | 'light'): Extension {
  const base = EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: '13px',
        backgroundColor: 'var(--editor-surface)',
        color: 'var(--foreground)'
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.5'
      },
      '.cm-gutters': {
        backgroundColor: 'var(--editor-surface)',
        borderRight: '1px solid var(--border)',
        color: 'var(--muted-foreground)'
      }
    },
    { dark: mode === 'dark' }
  );
  return mode === 'dark' ? [base, oneDark] : [base, syntaxHighlighting(defaultHighlightStyle)];
}

export function CodeEditor({
  document: fileDoc,
  targetLine,
  theme,
  saving,
  onSave,
  onClose
}: {
  document: FileDocument;
  targetLine: number | null;
  theme: 'dark' | 'light';
  saving: boolean;
  onSave: (relPath: string, content: string) => Promise<boolean>;
  onClose: () => void;
}): React.JSX.Element {
  const lock = useFileLock(fileDoc.path);
  const blocked = blocksEditor(lock, useAppStore(s => s.activeWorktreeId));
  const readOnly = blocked || fileDoc.truncated;
  const access = useRef(new Compartment());
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompRef = useRef(new Compartment());
  const langCompRef = useRef(new Compartment());
  const [dirty, setDirty] = useState(false);

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const docRef = useRef(fileDoc);
  docRef.current = fileDoc;

  function saveCommand() {
    const view = viewRef.current;
    if (!view || view.state.readOnly) return true;
    const snapshot = view.state.doc;
    void onSaveRef.current(docRef.current.path, snapshot.toString()).then(saved => {
      if (saved && viewRef.current === view && view.state.doc === snapshot) setDirty(false);
    });
    return true;
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host || fileDoc.is_binary) return;

    const state = EditorState.create({
      doc: fileDoc.content,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        access.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        keymap.of([
          { key: 'Mod-s', run: saveCommand },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap
        ]),
        themeCompRef.current.of(themeExtensionFor(theme)),
        langCompRef.current.of(languageExtensionFor(fileDoc.path)),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) setDirty(true);
        })
      ]
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    setDirty(false);

    if (targetLine && targetLine >= 1 && targetLine <= view.state.doc.lines) {
      const line = view.state.doc.line(targetLine);
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' })
      });
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Rebuild editor when fileDoc.path changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileDoc.abs_path, fileDoc.is_binary]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: access.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)])
    });
  }, [readOnly]);

  useEffect(() => {
    if (viewRef.current) {
      viewRef.current.dispatch({
        effects: themeCompRef.current.reconfigure(themeExtensionFor(theme))
      });
    }
  }, [theme]);

  useEffect(() => {
    if (viewRef.current && targetLine && targetLine >= 1 && targetLine <= viewRef.current.state.doc.lines) {
      const line = viewRef.current.state.doc.line(targetLine);
      viewRef.current.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' })
      });
      viewRef.current.focus();
    }
  }, [targetLine]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--editor-surface)]">
      <header className="editor-header">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate font-mono text-xs text-foreground">{fileDoc.path}</span>
          {dirty ? (
            <span className="size-2 shrink-0 rounded-full bg-amber-500" title="Unsaved changes" />
          ) : null}
          {fileDoc.truncated ? (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
              Read-only (truncated &gt; 2 MiB)
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <FileLockButton mode="editor" path={fileDoc.path} />
          {!fileDoc.is_binary && !fileDoc.truncated ? (
            <button
              type="button"
              disabled={!dirty || saving || blocked}
              onClick={saveCommand}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2 text-xs font-medium text-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Save className="size-3" />
              {saving ? 'Saving...' : 'Save'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3" />
            Terminals
          </button>
        </div>
      </header>

      {fileDoc.is_binary ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          Binary file ({fileDoc.size} bytes) — preview unavailable.
        </div>
      ) : (
        <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
      )}
    </div>
  );
}
