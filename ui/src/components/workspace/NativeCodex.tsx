import { useEffect, useRef, useState } from 'react';
import { useTranscript, useHistory } from '../../engine/hub';
import { Channel, invoke } from '@tauri-apps/api/core';
import { ArrowUp, CornerDownRight, Folder, Square, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';
import { ChatThread, type Message } from './ChatThread';

type Approval = { type: 'approval'; id: string | number; command?: string; reason?: string; cwd?: string; method: string };
type Event = Approval | {type:'usage';used:number;limit?:number} | { type: 'thread' | 'started' | 'message' | 'delta' | 'steered' | 'rejected' | 'notice' | 'activity'; text: string; id: string };
type Props = { id: string; workspaceId: string; open: boolean };
const entry = (role: Message['role'], content: string): Message => ({ role, content, label: 'Codex', modelKey: 'codex' });

export default function NativeCodex({ id, workspaceId, open }: Props) {
  const tree = useAppStore(s => s.worktrees.find(w => w.id === workspaceId));
  const seed = useTranscript(id);
  const thread = useRef<string | null>(seed?.thread ?? null);
  const [usage, setUsage] = useState('');
  const alive = useRef(true);
  const current = useRef<string | null>(null);
  const steering = useRef('');
  const [draft, edit] = useState(seed?.draft ?? '');
  const [messages, setMessages] = useState<Message[]>(seed?.messages ?? []);
  const [answer, setAnswer] = useState('');
  const [queue, setQueue] = useState<string[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(false);
  const [sending, setSending] = useState(false);
  const [paused, pause] = useState(false);
  const [notice, show] = useState('');
  const [activity, setActivity] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  useHistory(workspaceId,id,{native:true,thread:thread.current,messages},busy);
  const control = (action: string, value?: unknown) => invoke('codex_control', { id: current.current, action, value });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (current.current) void control('close').catch(() => {});
    };
  }, []);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => {
    const running = active && !approvals.length;
    useAppStore.setState(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, running } : c) }));
  }, [active, approvals.length, id]);

  // One outstanding request per tab. Failure and interruption leave the remaining drafts paused.
  useEffect(() => {
    if (!queue.length || paused || busy || current.current) return;
    const [text, ...rest] = queue;
    setQueue(rest);
    void start(text);
  }, [queue, paused, busy]);

  function recoverSteer() {
    const text = steering.current;
    if (text) edit(d => [text, d].filter(Boolean).join('\n'));
    steering.current = '';
    setSending(false);
  }

  async function start(text: string) {
    const request = crypto.randomUUID();
    current.current = request;
    setBusy(true);
    setActivity('Starting Codex…');
    show('');
    setMessages(m => [...m, entry('user', text)]);
    const chunks = new Map<string, string>();
    const reply = () => [...chunks.values()].join('\n\n');
    let frame = 0;
    const output = new Channel<Event>();
    output.onmessage = e => {
      if (!alive.current || current.current !== request) return;
      switch (e.type) {
        case 'usage': if (Number.isFinite(e.used)) setUsage(e.used.toLocaleString() + (e.limit ? ' / ' + e.limit.toLocaleString() : '') + ' tokens'); break;
        case 'thread': thread.current = e.id; break;
        case 'started': setActive(true); setActivity('Working'); break;
        case 'activity': setActivity(e.text === 'commandExecution' ? 'Running command' : e.text === 'fileChange' ? 'Editing files' : 'Working'); break;
        case 'delta':
        case 'message':
          chunks.set(e.id, e.type === 'message' ? e.text : (chunks.get(e.id) ?? '') + e.text);
          if (!frame) frame = requestAnimationFrame(() => { frame = 0; setAnswer(reply()); });
          break;
        case 'approval': setApprovals(a => [...a, e]); break;
        case 'steered': {
          const instruction = steering.current;
          const partial = reply();
          chunks.clear();
          setAnswer('');
          setMessages(m => [...m, ...(partial ? [entry('assistant', partial)] : []), entry('user', instruction)]);
          steering.current = '';
          setSending(false);
          break;
        }
        case 'rejected': recoverSteer(); show(e.text); break;
        case 'notice': show(e.text); break;
      }
    };
    try {
      await invoke('codex_turn', { id: request, worktreeId: workspaceId, thread: thread.current, text, output });
    } catch (err) {
      if (alive.current) { pause(true); show(String(err)); }
    } finally {
      cancelAnimationFrame(frame);
      current.current = null;
      if (alive.current) {
        const final = reply();
        if (final) setMessages(m => [...m, entry('assistant', final)]);
        recoverSteer();
        setApprovals([]);
        setAnswer('');
        setActive(false);
        setActivity('');
        setBusy(false);
      }
    }
  }

  function submit(steer = false) {
    const text = draft.trim();
    if (!text || !tree) return;
    if (steer && active) {
      if (steering.current) return;
      steering.current = text;
      setSending(true);
      void control('steer', text).catch(err => { recoverSteer(); show(String(err)); });
    } else {
      setQueue(q => [...q, text]);
      if (!queue.length) pause(false);
    }
    edit('');
    input.current?.focus();
  }
  const approval = approvals[0];
  const decide = (action: string) => void control(action, approval.id)
    .then(() => setApprovals(a => a.filter(v => v.id !== approval.id))).catch(err => show(String(err)));

  return <section className="kc-chat" aria-label="Codex Native Chat" hidden={!open}>
    <div className={'kc-main' + (messages.length ? '' : ' kc-empty')}>
      {messages.length ? <ChatThread messages={messages} answer={answer} running={active && !approval} open={open} /> :
        <div className="flex items-center gap-3 text-2xl font-medium"><AgentPresetIcon presetId="codex" size={26} />Codex</div>}
      <div className="kc-bottom">
        {notice && <div role="alert" className="kc-error">{notice}</div>}
        {queue.length > 0 && <div className="mb-2 max-h-28 overflow-auto rounded-xl border border-border px-3 text-xs">
          <div className="flex items-center justify-between py-1 text-muted-foreground">{queue.length} queued
            {paused && !busy && <button onClick={() => pause(false)}>Resume queue</button>}</div>
          {queue.map((q, i) => <div key={i} className="flex items-center justify-between gap-2">
            <span className="truncate" title={q}>{q}</span>
            <button aria-label="Remove queued prompt" onClick={() => setQueue(a => a.filter((_, j) => i !== j))}><X /></button>
          </div>)}
        </div>}
        {approval && <div role="group" aria-label="Codex approval" className="mb-2 rounded-xl border border-border bg-card p-3 text-sm">
          {approval.method.includes('fileChange') ? 'Allow file changes?' : 'Allow this command?'}
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap py-2 text-xs">{[approval.cwd, approval.command, approval.reason].filter(Boolean).join('\n')}</pre>
          <button onClick={() => decide('decline')}>Decline</button>
          <button className="bg-accent" onClick={() => decide('approve')}>Allow once</button>
        </div>}
        <div className="kc-composer">
          <textarea ref={input} rows={2} aria-label="Message Codex" value={draft} placeholder={busy ? 'Queue a follow-up or steer this task…' : 'Ask Codex to work on this project…'}
            onChange={e => edit(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(e.ctrlKey); }
            }} />
          <div className="kc-tools flex items-center gap-2 text-xs">
            <AgentPresetIcon presetId="codex" size={16} />{approval ? 'Needs approval' : activity || 'Native Chat'}
            <div className="flex-1" />
            {active && <button title="Send into current task (Ctrl+Enter)" disabled={!draft.trim() || sending} onClick={() => submit(true)}>Steer</button>}
            {busy && <button aria-label="Stop task" onClick={() => { pause(true); void control('stop').catch(err => show(String(err))); }}><Square /></button>}
            <button aria-label={busy ? 'Queue prompt' : 'Send prompt'} className="bg-accent text-foreground" disabled={!draft.trim() || !tree} onClick={() => submit()}>
              {busy ? <><CornerDownRight /> Queue</> : <ArrowUp />}
            </button>
          </div>
        </div>
        <div className="kc-footer"><Folder /><span className="truncate" title={tree?.path}>{tree?.label ?? 'Select a worktree'}</span>
          <span className="ml-auto">{usage || 'Workspace write · Ask on request'}</span></div>
      </div>
    </div>
  </section>;
}
