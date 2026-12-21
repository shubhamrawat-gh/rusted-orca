import { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { ArrowUp, ChevronDown, Folder, MessageSquarePlus, Plus, Square, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import logo from '../../assets/keel-logo.png';
import { useAppStore } from '../../store/useAppStore';
import { ModelPicker, recall, remember, type Selection } from './ModelPicker';
import './chat.css';

type Message = { role: 'user' | 'assistant'; content: string; label: string };

export function KeelChat() {
  const workspace = useAppStore(s => s.worktrees.find(w => w.id === s.activeWorktreeId));
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState<'providers' | 'models' | null>(null);
  const [choice, setChoice] = useState<Selection | null>(() => recall('selected', null));
  const [effort, setEffort] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [answer, setAnswer] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const request = useRef('');
  const viewport = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => {
    if (request.current) void invoke('chat_stop', { id: request.current });
  }, []);
  useEffect(() => {
    const div = viewport.current;
    if (div) div.scrollTop = div.scrollHeight;
  }, [messages, answer, open, running]);
  useEffect(() => {
    if (open && !picker && !running) input.current?.focus();
  }, [open, picker, running]);

  function select(item: Selection | null) {
    if (choice && messages.length && item?.service.url !== choice.service.url) {
      // Avoid forwarding prior messages to a different service.
      setMessages([]);
    }
    setChoice(item);
    remember('selected', item);
    setEffort('');
    setError('');
  }

  async function send() {
    const prompt = draft.trim();
    if (!prompt || request.current) return;
    if (!choice) { setPicker('providers'); return; }
    const id = crypto.randomUUID();
    request.current = id;
    const list: Message[] = [...messages, { role: 'user', label: 'You', content: prompt }];
    setDraft('');
    setMessages(list);
    setError('');
    setRunning(true);
    let response = '';
    const output = new Channel<string>();
    output.onmessage = chunk => {
      if (request.current !== id) return;
      response += chunk;
      setAnswer(response);
    };
    try {
      await invoke('chat_send', {
        request: {
          id, target: choice.service, model: choice.model.id, effort: effort || null,
          messages: list.map(({ role, content }) => ({ role, content }))
        }, output
      });
      if (response) setMessages([...list, { role: 'assistant', label: choice.model.name, content: response }]);
      else { setMessages(messages); setDraft(prompt); }
    } catch (e) {
      setMessages(messages);
      setDraft(prompt);
      setError(String(e));
    } finally {
      request.current = '';
      setRunning(false);
      setAnswer('');
    }
  }

  return <Dialog.Root open={open} onOpenChange={value => { setOpen(value); if (!value) setPicker(null); }}>
    <Dialog.Trigger className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-orange-500/25 bg-orange-500/10 px-2 text-[11.5px] font-medium text-foreground hover:bg-orange-500/20">
      <MessageSquarePlus className="size-3.5 text-orange-500" /> Keel Chat
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="kc-shade" />
      <Dialog.Content className="kc-chat" aria-describedby={undefined} onKeyDown={e => e.stopPropagation()}>
        <div className="kc-bar">
          <img src={logo} alt="" className="size-5" />
          <Dialog.Title className="flex-1 font-semibold">Keel Chat</Dialog.Title>
          <button disabled={running} onClick={() => { setMessages([]); setError(''); setDraft(''); input.current?.focus(); }}>
            <MessageSquarePlus /> New chat
          </button>
          <Dialog.Close aria-label="Back to workspace"><X /></Dialog.Close>
        </div>
        <div className={'kc-main' + (messages.length ? '' : ' kc-empty')}>
          {!messages.length ? <div className="kc-brand"><img alt="" src={logo} />Keel</div> :
            <div ref={viewport} className="kc-thread">
              {messages.map((message, i) =>
                <article key={i} data-role={message.role}>
                  <strong>{message.label}</strong>
                  <div>{message.content}</div>
                </article>)}
              {running && <article><strong>{choice?.model.name}</strong><div>{answer || 'Thinking…'}</div></article>}
            </div>}
          <div className="kc-bottom">
            {error && <div role="alert" className="kc-error">{error}</div>}
            <div className="kc-composer">
              <textarea ref={input} value={draft} onChange={e => setDraft(e.target.value)}
                placeholder="Ask anything…" aria-label="Message" rows={2} disabled={running}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }} />
              <div className="flex items-center gap-1">
                <button disabled={running} onClick={() => setPicker('providers')} title="Providers" aria-label="Providers"><Plus /></button>
                <button disabled={running} className="min-w-0" onClick={() => setPicker('models')}>
                  {choice ? <span className="truncate"><span className="text-muted-foreground">{choice.service.name} / </span>{choice.model.name}</span> : 'Choose model'}
                  <ChevronDown />
                </button>
                {choice?.model.reasoning && <select disabled={running} aria-label="Reasoning effort" value={effort}
                  onChange={e => setEffort(e.target.value)}>
                  <option value="">Default</option><option value="low">Low</option>
                  <option value="medium">Medium</option><option value="high">High</option>
                </select>}
                {running ? <button className="kc-cta ml-auto" aria-label="Stop reply" onClick={() => void invoke('chat_stop', { id: request.current })}>
                  <Square fill="currentColor" />
                </button> : <button className="kc-cta ml-auto" aria-label="Send message" disabled={!draft.trim()} onClick={() => void send()}>
                  <ArrowUp />
                </button>}
              </div>
            </div>
            <div className="kc-footer"><Folder /><span className="truncate" title={workspace?.path}>{workspace?.label ?? 'Keel'}</span>
              <span className="ml-auto">Only chat messages are shared{messages.length > 0 && ' · Changing providers starts a new chat'}</span>
            </div>
          </div>
        </div>
        {picker && <ModelPicker selected={choice} providers={picker === 'providers'} choose={select} close={() => setPicker(null)} />}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
