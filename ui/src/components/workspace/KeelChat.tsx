import { useEffect, useRef, useState } from 'react';
import { chatCommand, streamChat, desktopChat } from '../../engine/chat';
import { ArrowUp, ChevronDown, Folder, MessageSquarePlus, Plus, Square } from 'lucide-react';
import logo from '../../assets/keel-logo.png';
import { useAppStore } from '../../store/useAppStore';
import { ProviderIcon, ModelPicker, ThinkingLevel, recall, remember, type Selection } from './ModelPicker';
import './chat.css';
import { ChatThread, type Message } from './ChatThread';

export function ChatLauncher() {
  const launch = useAppStore(s => s.openChat);
  return <button onClick={() => launch()} className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background/80 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-accent/60">
    <MessageSquarePlus className="size-3.5 text-foreground" /> Keel Chat
  </button>;
}

export function KeelChat({ id: chatId, workspaceId, open }: { id: string; workspaceId: string; open: boolean }) {
  const workspace = useAppStore(s => s.worktrees.find(w => w.id === workspaceId));

  const project = useAppStore(s => s.projects.find(p => p.id === workspace?.project_id));
  const [linked, setLinked] = useState(true);
  const canLink = !!(project && workspace && desktopChat());
  const [picker, setPicker] = useState<'providers' | 'models' | null>(null);
  const [choice, setChoice] = useState<Selection | null>(() => desktopChat() ? recall('selected', null) : null);
  const effort = choice?.effort ?? '';
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [answer, setAnswer] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const request = useRef('');
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => {
    if (request.current) void chatCommand('chat_stop', { id: request.current });
  }, []);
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
    setError('');
  }

  async function send() {
    const prompt = draft.trim();
    if (!prompt || request.current) return;
    if (!choice) { setPicker('providers'); return; }
    const id = crypto.randomUUID();
    request.current = id;
    const label = choice.model.name + (effort ? ' \u00b7 ' + effort[0].toUpperCase() + effort.slice(1) : '');
    const modelKey = JSON.stringify([choice.service.id, choice.model.id, effort]);
    const list: Message[] = [...messages, { role: 'user', label, modelKey, content: prompt }];
    setDraft('');
    setMessages(list);
    setError('');
    setRunning(true);
    let response = '';
    let frame = 0;
    let painted = 0;
    const paint = (now: number) => {
      if (request.current !== id) return;
      // Coalesce token bursts. Leave extra frames for scrolling on large Markdown replies.
      if (painted && now - painted < (response.length > 4000 ? 64 : 30)) {
        frame = requestAnimationFrame(paint);
        return;
      }
      frame = 0;
      painted = now;
      setAnswer(response);
    };
    const receive = (chunk: string) => {
      if (request.current !== id) return;
      response += chunk;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    try {
      await streamChat({
          id, target: choice.service, model: choice.model.id, effort: effort || null,
          context: linked && canLink && project && workspace
            ? { project_id: project.id, worktree_id: workspace.id } : undefined,
          messages: list.map(({ role, content }) => ({ role, content }))
      }, receive);
      if (response) setMessages([...list, { role: 'assistant', label, modelKey, content: response }]);
      else { setMessages(messages); setDraft(prompt); }
    } catch (e) {
      setMessages(messages);
      setDraft(prompt);
      setError(String(e));
    } finally {
      cancelAnimationFrame(frame);
      request.current = '';
      setRunning(false);
      setAnswer('');
    }
  }

  return <section className="kc-chat" aria-label="Keel Chat" hidden={!open}>
        <div className={'kc-main' + (messages.length ? '' : ' kc-empty')}>
          {!messages.length ? <div className="kc-brand"><img alt="" src={logo} />Keel</div> :
            <ChatThread messages={messages} answer={answer} running={running} open={open} />}
          <div className="kc-bottom">
            {error && <div role="alert" className="kc-error">{error}</div>}
            <div className="kc-composer">
              <textarea ref={input} value={draft} onChange={e => setDraft(e.target.value)}
                placeholder="Ask anything…" aria-label="Message" rows={1} disabled={running}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }} />
              <div className="flex items-center gap-1">
                <button disabled={running} onClick={() => setPicker('providers')} title="Providers" aria-label="Providers"><Plus /></button>
                <button ref={trigger} disabled={running} className="min-w-0" aria-haspopup="dialog" aria-expanded={picker === 'models'} title={choice?.service.name} onClick={() => setPicker('models')}>
                  {choice && <ProviderIcon service={choice.service} />}
                  {choice ? <span className="truncate">{choice.model.name}</span> : 'Choose model'}
                  <ChevronDown />
                </button>
                {open && choice?.model.reasoning && <ThinkingLevel selection={choice} disabled={running} change={select}
                  models={() => setPicker('models')} />}
                {running ? <button className="kc-cta ml-auto" aria-label="Stop reply" onClick={() => void chatCommand('chat_stop', { id: request.current })}>
                  <Square fill="currentColor" />
                </button> : <button className="kc-cta ml-auto" aria-label="Send message" disabled={!draft.trim()} onClick={() => void send()}>
                  <ArrowUp />
                </button>}
              </div>
            </div>
            {canLink && workspace && project ? <div className="kc-footer">
              <button type="button" className="kc-project" disabled={running} aria-pressed={linked}
                aria-label="Share project context" title={workspace.path + '\n' + (linked
                  ? 'Click to stop attaching file excerpts. Earlier replies stay in this chat.'
                  : 'Click to include relevant project files with each question.')}
                onClick={() => setLinked(value => !value)}>
                <Folder /><span className="truncate">{project.name} / {workspace.branch || workspace.label}</span>
                <i />
              </button>
              <span className="ml-auto">{linked
                ? 'Shares file paths and excerpts with ' + (choice?.service.name || 'your provider')
                : 'Project context off'}</span>
            </div> : !messages.length && <div className="kc-footer">
              <Folder /><span className="truncate">{workspace?.label ?? 'Keel'}</span>
              <span className="ml-auto">Only chat messages are shared</span>
            </div>}
          </div>
        </div>
        {open && picker && <ModelPicker anchor={trigger.current} hasHistory={!!messages.length} selected={choice} providers={picker === 'providers'} choose={select} close={() => setPicker(null)} />}
  </section>;
}
