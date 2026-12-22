import './chat.css';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Check, Copy } from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export type Message = { role: 'user' | 'assistant'; content: string; expanded?: string; label: string; modelKey: string };

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  return <button type="button" title={copied ? 'Copied' : 'Copy message'} aria-label={copied ? 'Copied' : 'Copy message'}
    onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>
    {copied ? <Check /> : <Copy />}
  </button>;
}

// Treat provider output as untrusted. Never fetch remote media or navigate the app.
const Reply = memo(function Reply({ text }: { text: string }) {
  return <div className="kc-prose">
    <Markdown remarkPlugins={[remarkGfm]} components={{
      img: ({alt}) => <span>{alt || 'Image'}</span>,
      a: ({href, children}) => <span title={href} className="kc-link">{children}{href && href !== children && <> ({href})</>}</span>,
      table: ({children}) => <div className="kc-table"><table>{children}</table></div>
    }}>{text}</Markdown>
  </div>;
});

const Entry = memo(function Entry({ message, switched, pending = false }: {
  message: Message; switched?: boolean; pending?: boolean;
}) {
  const user = message.role === 'user';
  return <>
    {switched && <div className="kc-switch">Switched to {message.label}</div>}
    <article data-role={message.role} aria-label={user ? 'You' : message.label}>
      {user ? <div className="kc-bubble">{message.content}</div> :
        message.content && <Reply text={message.content} />}
      {pending ? <div role="status" className="kc-working"><i />{message.content ? 'Writing' : 'Thinking'}…</div> :
        <div className="kc-actions"><CopyText text={message.content} />{!user && <span>{message.label}</span>}</div>}
    </article>
  </>;
});

// Streaming changes only the pending reply. Keep the completed list stable per frame.
const HistoryEntries = memo(function HistoryEntries({ messages }: { messages: Message[] }) {
  return messages.map((message, i) => <Entry key={i} message={message}
    switched={message.role === 'user' && i > 0 && message.modelKey !== messages[i - 1].modelKey} />);
});

export const ChatThread = memo(function ChatThread({ messages, answer, running, open }: {
  messages: Message[]; answer: string; running: boolean; open: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const jump = useRef(() => {});
  const last = messages.at(-1)!;

  useLayoutEffect(() => {
    if (!open) return;
    const box = viewport.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let previous = box.scrollTop;
    let time = 0;
    const tick = (now: number) => {
      frame = 0;
      if (!following.current) return;
      const bottom = box.scrollHeight - box.clientHeight;
      const distance = bottom - box.scrollTop;
      const dt = time ? now - time : 16;
      time = now;
      if (distance <= 2 || reduced.matches) {
        box.scrollTop = bottom;
        time = 0;
      } else {
        // Time-based easing follows a moving target without restarting a smooth scroll per token.
        box.scrollTop += Math.max(1, distance * (1 - Math.exp(-dt / 52)));
        frame = requestAnimationFrame(tick);
      }
      previous = box.scrollTop;
    };
    function schedule() {
      if (following.current && !frame) frame = requestAnimationFrame(tick);
    }
    function onScroll() {
      const gap = box.scrollHeight - box.clientHeight - box.scrollTop;
      if (box.scrollTop < previous - 1 && gap > 4) following.current = false;
      if (gap <= 4) following.current = true;
      previous = box.scrollTop;
      setShowJump(!following.current);
    }
    jump.current = () => {
      following.current = true;
      setShowJump(false);
      schedule();
    };
    box.addEventListener('scroll', onScroll);
    const observer = new ResizeObserver(schedule);
    observer.observe(box);
    observer.observe(content.current!);
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      box.removeEventListener('scroll', onScroll);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (running) jump.current();
  }, [running]);

  return <div className="kc-feed">
    <div ref={viewport} className="kc-thread" tabIndex={0} aria-label="Conversation">
      <div ref={content} className="kc-messages">
        <HistoryEntries messages={messages} />
        {running && <Entry message={{ ...last, role: 'assistant', content: answer }} pending />}
      </div>
    </div>
    {showJump && <button className="kc-jump" aria-label="Jump to latest" onClick={() => jump.current()}><ArrowDown /></button>}
  </div>;
});
