// Standalone Vite preview has no native IPC or OS credential manager.
// Read the same packed catalog and routes as the desktop. Never persist a browser key.
import snapshot from '../../../crates/keel-registry/snapshot/models-dev.kreg?url';
import routes from '../../../crates/keel-providers/routes.json';
import type { Turn } from './chat';
import type { Service } from '../components/workspace/ModelPicker';

type Entry = { provider: { id: string; name: string; api?: string; npm: string }; offset: number; bytes: number };
const keys = new Map<string, string>();
const pending = new Map<string, AbortController>();
const account = (target: Service) => JSON.stringify([target.id, target.url]);
async function unpack<T>(bytes: ArrayBuffer): Promise<T> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}
async function read() {
  const data = await (await fetch(snapshot)).arrayBuffer();
  if (new TextDecoder().decode(data.slice(0, 8)) !== 'KREG0001') throw Error('Invalid bundled provider list');
  const offset = 12 + new DataView(data).getUint32(8, true);
  const entries = await unpack<Entry[]>(data.slice(12, offset));
  return { entries, data, offset };
}
let cache: ReturnType<typeof read> | undefined;
const catalog = () => cache ??= read();

function check(target: Service) {
  const url = new URL(target.url);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw Error('Use an HTTPS API base URL or a local address.');
  }
  return local;
}

export async function command(cmd: string, args: Record<string, unknown>) {
  if (cmd === 'chat_stop') return pending.get(String(args.id))?.abort();
  const { entries, data, offset } = await catalog();
  if (cmd === 'chat_catalog') return entries.map(({provider: p}) => {
    const url = (routes.urls as Record<string, string>)[p.id] ??
      (routes.adapters.includes(p.npm) && p.api && !/[{}$]/.test(p.api) ? p.api : '');
    const service = { id: p.id, name: p.name, url, saved: false, ready: false };
    service.ready = service.saved = keys.has(account(service));
    return service;
  });
  const target = args.target as Service;
  const local = check(target);
  const id = account(target);
  if (cmd === 'chat_credentials') {
    if (args.forget) keys.delete(id);
    else if (args.key) keys.set(id, String(args.key));
    return { ...target, name: args.name, ready: local || keys.has(id), saved: keys.has(id) };
  }
  if (cmd !== 'chat_models') throw Error('Unknown chat command');
  const item = entries.find(e => e.provider.id === target.id);
  if (!item) return [];
  const start = offset + item.offset;
  const models = await unpack<Record<string, { name: string; limit?: { context: number }; reasoning: boolean }>>(data.slice(start, start + item.bytes));
  return Object.entries(models).map(([id, m]) => ({
    id, name: m.name, context: m.limit?.context ?? 0, reasoning: m.reasoning && item.provider.npm !== '@ai-sdk/anthropic'
  }));
}

export async function send(turn: Turn, receive: (text: string) => void) {
  const { target, model, messages } = turn;
  const key = keys.get(account(target));
  if (!check(target) && !key) throw Error('Reconnect this provider for this browser session.');
  const controller = new AbortController();
  pending.set(turn.id, controller);
  try {
    const entry = (await catalog()).entries.find(e => e.provider.id === target.id);
    const anthropic = entry?.provider.npm === '@ai-sdk/anthropic';
    const headers = new Headers({ 'content-type': 'application/json' });
    if (anthropic) {
      headers.set('x-api-key', key!);
      headers.set('anthropic-version', '2023-06-01');
      headers.set('anthropic-dangerous-direct-browser-access', 'true');
    } else if (key) headers.set('Authorization', 'Bearer ' + key);
    const res = await fetch(target.url.replace(/\/$/, '') + (anthropic ? '/messages' : '/chat/completions'), {
      method: 'POST', headers, redirect: 'error', credentials: 'omit', signal: controller.signal,
      body: JSON.stringify({ model, messages, stream: false, ...(anthropic ? { max_tokens: 4096 } : { reasoning_effort: turn.effort ?? undefined }) })
    });
    if (!res.ok) throw Error('Provider request failed (HTTP ' + res.status + ')');
    const body = await res.json();
    const text = anthropic ? body.content?.find((part: {type: string}) => part.type === 'text')?.text : body.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw Error('Provider returned no text.');
    receive(key ? text.replaceAll(key, '[REDACTED]') : text);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof TypeError) throw Error('Cannot reach this provider from the browser. Try Keel for Windows.');
    throw error;
  } finally { pending.delete(turn.id); }
}
