import { useEffect, useRef, useState } from 'react';
import { chatCommand, streamChat, desktopChat } from '../../engine/chat';
import { ArrowUp, ChevronDown, Folder, MessageSquarePlus, Plus, Square } from 'lucide-react';
import logo from '../../assets/keel-logo.png';
import { useAppStore } from '../../store/useAppStore';
import { ProviderIcon, ModelPicker, recall, remember, type Selection } from './ModelPicker';
import './chat.css';

type Message = { role: 'user' | 'assistant'; content: string; label: string };

export function ChatLauncher() {
  const launch = useAppStore(s => s.openChat);
  return <button onClick={() => launch()} className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background/80 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-accent/60">
    <MessageSquarePlus className="size-3.5 text-foreground" /> Keel Chat
  </button>;
}

export function KeelChat({ id: chatId, workspaceId, open }: { id: string; workspaceId: string; open: boolean }) {
  const workspace = useAppStore(s => s.worktrees.find(w => w.id === workspaceId));

  const [picker, setPicker] = useState<'providers' | 'models' | null>(null);
  const [choice, setChoice] = useState<Selection | null>(() => desktopChat() ? recall('selected', null) : null);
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
    if (request.current) void chatCommand('chat_stop', { id: request.current });
  }, []);
  useEffect(() => {
    const div = viewport.current;
    if (div) div.scrollTop = div.scrollHeight;
  }, [messages, answer, open, running]);
  useEffect(() => {
    if (open && !picker && !running) input.current?.focus();
  }, [open, picker, running]);

  const title = messages[0]?.content.slice(0, 42) || 'Keel Chat';
  useEffect(() => {
    useAppStore.setState(s => ({
      chats: s.chats.map(c => c.id === chatId ? { ...c, title, running } : c)
    }));
  }, [chatId, title, running]);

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
    const receive = (chunk: string) => {
      if (request.current !== id) return;
      response += chunk;
      setAnswer(response);
    };
    try {
      await streamChat({
          id, target: choice.service, model: choice.model.id, effort: effort || null,
          messages: list.map(({ role, content }) => ({ role, content }))
      }, receive);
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

  return <section className="kc-chat" aria-label="Keel Chat" hidden={!open}>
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
                  {choice && <ProviderIcon service={choice.service} />}
                  {choice ? <span className="truncate"><span className="text-muted-foreground">{choice.service.name} / </span>{choice.model.name}</span> : 'Choose model'}
                  <ChevronDown />
                </button>
                {choice?.model.reasoning && <select disabled={running} aria-label="Reasoning effort" value={effort}
                  onChange={e => setEffort(e.target.value)}>
                  <option value="">Default</option><option value="low">Low</option>
                  <option value="medium">Medium</option><option value="high">High</option>
                </select>}
                {running ? <button className="kc-cta ml-auto" aria-label="Stop reply" onClick={() => void chatCommand('chat_stop', { id: request.current })}>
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
        {open && picker && <ModelPicker selected={choice} providers={picker === 'providers'} choose={select} close={() => setPicker(null)} />}
  </section>;
}
