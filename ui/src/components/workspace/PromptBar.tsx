import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AtSign, FileText, Mic, Paperclip, Plus, Settings2, X } from 'lucide-react';
import { matchCommands, type Command } from './chatCommands';
import { PromptLight } from './PromptLight';
import { engineClient } from '../../engine/client';
import type { FileTreeEntry } from '../../lib/types';

export type Attachment = { name: string; text: string };
type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  workspaceId?: string;
  open: boolean; running: boolean; high: boolean;
  draft: string; edit: (draft: string) => void;
  files: Attachment[]; attach: (files: Attachment[]) => void;
  error: (text: string) => void;
  commands: Command[];
  providers: () => void; submit: (value?: string) => void; stop: () => void;
  children: ReactNode;
};
type Speech = {
  start(): void; abort(): void; stop(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void; onerror: () => void;
};
type Action = { name: string; hint?: string; icon: ReactNode; run: () => void };

export function PromptBar({ commands, high, input, workspaceId, open, running, draft, edit, files, attach, error,
  providers, submit, stop, children }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const sendIcon = useRef<SVGSVGElement>(null);
  const previousRunning = useRef(running);
  useEffect(() => {
    if (previousRunning.current === running) return;
    previousRunning.current = running;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const motion = sendIcon.current?.animate([
      { transform: 'none' },
      { transform: 'rotate(' + (running ? 8 : -8) + 'deg) scale(.88,1.135)' },
      { transform: 'none' }
    ], { duration: 240, easing: 'cubic-bezier(.77,0,.175,1)' });
    return () => motion?.cancel();
  }, [running]);
  const browse = useRef<HTMLInputElement>(null);
  const voice = useRef<Speech | null>(null);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<'tools' | 'files' | 'commands' | null>(null);
  const [entries, setEntries] = useState<FileTreeEntry[] | null>(null);
  const [highlight, setHighlight] = useState(0);
  const token = /(?:^|\s)([@/])([^\s]*)$/.exec(draft);
  const inline = /^\/[\w-]*$/.test(draft);
  const query = menu === 'commands' ? (inline ? draft.slice(1) : '') : token?.[2].toLowerCase() ?? '';
  const prefix = token ? draft.slice(0, -query.length - 1) : draft;
  const locked = running || busy || listening;
  const limit = 32 * 1024;

  useEffect(() => {
    if (!open) { setMenu(null); setListening(false); }
    return () => { voice.current?.abort(); voice.current = null; };
  }, [open]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menu]);
  useEffect(() => {
    if (menu !== 'files' || !workspaceId) return;
    let alive = true;
    setEntries(null);
    void engineClient.listWorktreeFiles(workspaceId, 2500).then(items => {
      if (alive) setEntries(items.filter(f => !f.is_dir && f.size <= limit &&
        !/(^|\/)\.|credential|secret|password|\.(pem|key|pfx)$/i.test(f.path)));
    }).catch(() => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, [menu, workspaceId]);

  function change(value: string) {
    edit(value);
    const match = /(?:^|\s)@[\w./-]*$/.test(value);
    setMenu(/^\/[\w-]*$/.test(value) ? 'commands' : match && workspaceId ? 'files' : null);
    setHighlight(0);
  }
  function insert(value: string) {
    setMenu(null);
    edit(value);
    input.current?.focus();
  }
  async function add(name: string, load: () => Promise<string>, source: boolean) {
    setMenu(null);
    if (files.length >= 3) return error('Attach up to three text files.');
    if (files.some(file => file.name === name)) return error('That file is already attached.');
    setBusy(true);
    try {
      const text = await load();
      if (!text || text.includes('\0') || text.includes('\uFFFD') || text.length > limit) throw Error();
      attach([...files, { name, text }]);
      if (source) edit(prefix);
      error('');
    } catch { error('Choose a readable text file up to 32 KB.'); }
    finally { setBusy(false); requestAnimationFrame(() => input.current?.focus()); }
  }
  function dictate() {
    if (voice.current) { voice.current.stop(); return; }
    setMenu(null);
    input.current?.focus();
    const host = window as Window & { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
    const SpeechAPI = host.SpeechRecognition ?? host.webkitSpeechRecognition;
    const fallback = () => error('Press Windows + H in the message box to use Windows voice typing.');
    if (!SpeechAPI) return fallback();
    let speech: Speech;
    try { speech = new SpeechAPI(); } catch { fallback(); return; }
    speech.onresult = e => {
      if (voice.current === speech) edit((draft ? draft + ' ' : '') + e.results[0][0].transcript);
    };
    speech.onend = () => { if (voice.current === speech) { voice.current = null; setListening(false); } };
    speech.onerror = fallback;
    try { speech.start(); voice.current = speech; setListening(true); error(''); }
    catch { fallback(); }
  }

  const actions: Action[] = menu === 'commands' ? matchCommands(commands, query)
    .map(command => ({
      name: '/' + command.name,
      hint: command.description || 'Project command',
      icon: null,
      run: () => {
        setMenu(null);
        const name = '/' + command.name;
        if (command.project || command.arguments || (command.template && command.template.includes('$ARGUMENTS'))) {
          insert(name + ' ' + (inline ? '' : draft.trim()));
          return;
        }
        submit(name);
      },
    }))
    : menu === 'files' ? (entries ?? []).filter(f => f.path.toLowerCase().includes(query)).slice(0, 7)
      .map(f => ({ name: f.path, icon: <FileText />, run: () => void add(f.path, async () => {
        const doc = await engineClient.readWorktreeFile(workspaceId!, f.path);
        return doc.is_binary || doc.truncated || doc.size > limit ? '' : doc.content;
      }, true) }))
    : [
      { name: 'Attach text file', hint: 'Up to 32 KB', icon: <Paperclip />, run: () => { setMenu(null); browse.current?.click(); } },
      ...(workspaceId ? [{ name: 'Project files', hint: '@', icon: <AtSign />, run: () => change(draft.trimEnd() + (draft.trim() ? ' @' : '@')) }] : []),
      { name: 'Commands', hint: '/', icon: <span>/</span>, run: () => {
        if (!draft.trim()) edit('/');
        setHighlight(0);
        setMenu('commands');
        input.current?.focus();
      } },
      { name: 'Providers', icon: <Settings2 />, run: () => { setMenu(null); providers(); } }
    ];
  const cursor = Math.min(highlight, Math.max(0, actions.length - 1));
  function accept() {
    if (menu === 'commands' && actions[cursor]) actions[cursor].run();
    else { setMenu(null); submit(); }
  }
  useEffect(() => {
    const list = root.current?.querySelector('.kc-suggestions');
    if (list) list.scrollTop = 0;
  }, [menu, query]);
  return <div className="kc-composer" onClick={e => {
    if (e.target === e.currentTarget) input.current?.focus();
  }} ref={root} data-running={running}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(null); }}
    onPointerDownCapture={e => {
      if ((e.target as Element).closest('[aria-haspopup]')) setMenu(null);
    }}>
    {open && <PromptLight high={high} draft={draft} />}
    <input hidden type="file" ref={browse} onChange={e => {
      const file = e.currentTarget.files?.[0];
      e.currentTarget.value = '';
      if (file) void add(file.name, () => file.size > limit ? Promise.reject() : file.text(), false);
    }} />
    {menu && <div className="kc-suggestions" data-kind={menu} key={menu} aria-label="Prompt suggestions">
      {actions.length > 0 ? <>
        <div className="kc-cursor" style={{ transform: 'translateY(' + cursor * 38 + 'px)' }} />
        {actions.map((action, index) => <button key={action.name} type="button"
          data-active={index === cursor} onPointerMove={() => setHighlight(index)} onMouseDown={e => e.preventDefault()}
          onClick={action.run}>
          {action.icon}<span className="truncate">{action.name}</span>
          {action.hint && <small className="truncate">{action.hint}</small>}
          {menu === 'commands' && <kbd aria-hidden="true">Enter</kbd>}
        </button>)}
      </> : <p>{menu === 'files' && !entries ? 'Looking up files…' : 'No matches'}</p>}
    </div>}
    {!!files.length && <div className="kc-files">
      {files.map(file => <button key={file.name} disabled={locked} title={'Remove ' + file.name}
        onClick={() => attach(files.filter(f => f !== file))}>
        <FileText /><span className="truncate">{file.name}</span><X />
      </button>)}
    </div>}
    <textarea ref={input} value={draft} onChange={e => change(e.target.value)}
      placeholder={listening ? 'Listening…' : workspaceId ? 'Ask anything, @ for files, / for commands' : 'Ask anything, / for commands'}
      aria-label="Message" rows={1} readOnly={busy || listening}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (running && e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault(); setMenu(null); submit(); return;
        }
        if (e.key === 'Escape' && (menu || running)) {
          e.preventDefault();
          e.stopPropagation();
          if (menu) setMenu(null); else stop();
          return;
        }
        if (menu && actions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          const next = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length;
          setHighlight(next);
          root.current?.querySelectorAll('.kc-suggestions button')[next]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if ((e.key === 'Enter' || (menu && actions.length && e.key === 'Tab')) && !e.shiftKey) {
          e.preventDefault();
          if (menu && actions[cursor]) actions[cursor].run();
          else { setMenu(null); submit(); }
        }
      }} />
    <div className="kc-tools flex items-center gap-1">
      <button disabled={locked} aria-expanded={menu === 'tools'} title="Add context" aria-label="Add context"
        onClick={() => { setMenu(menu === 'tools' ? null : 'tools'); setHighlight(0); input.current?.focus(); }}><Plus /></button>
      {children}
      <button className="ml-auto" onClick={dictate} disabled={running || busy}
        aria-label={listening ? 'Stop dictation' : 'Dictate'} title="Voice typing">
        {listening ? <span className="kc-eq"><i /><i /><i /></span> : <Mic />}
      </button>
      <button className="kc-cta" aria-label={running ? 'Stop reply' : 'Send message'}
        disabled={!running && ((!draft.trim() && !files.length) || locked)} onMouseDown={e => e.preventDefault()} onClick={() => { if (running) stop(); else accept(); }}>
        <svg ref={sendIcon} viewBox="0 0 20 20" aria-hidden="true"><path /></svg>
      </button>
    </div>
  </div>;
}
