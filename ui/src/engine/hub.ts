import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { desktopChat } from './chat';
import { useAppStore } from '../store/useAppStore';
import type { Message } from '../components/workspace/ChatThread';
import type { Selection } from '../components/workspace/ModelPicker';

export type RecordRow = [id:string, title:string, updated:number, body:string];
export type Transcript = { native?: boolean; thread?: string | null; messages: Message[]; choice?: Selection | null; draft?: string; linked?: boolean; title?: string };
export async function hub<T = void>(worktreeId: string, action: Record<string, unknown>): Promise<T> {
  const result = await invoke<T>('hub', { worktreeId, action });
  if (['save','delete','snapshot','restore'].includes(String(action.op))) {
    window.dispatchEvent(new CustomEvent('keel-record', {detail:action.kind ?? 'snapshot'}));
  }
  return result;
}

export function openTranscript(wt:string, data: Transcript, savedId?:string) {
  const state = useAppStore.getState();
  if (state.activeWorktreeId !== wt) return;
  if (savedId && state.chats.some(c => c.id === savedId)) return state.openChat(savedId);
  const id = savedId ?? crypto.randomUUID();
  useAppStore.setState({ chats:[...state.chats, { id, workspace:wt, native:data.native, running:false,
    title:data.title || (data.native ? 'Codex' : 'Keel Chat'), seed:data }],
    activeChat:id, centerMode:'chat', showFanOutActive:false });
}

export function useTranscript(id:string) {
  // The tab initializes its state on mount. Don't retain a second snapshot after compaction.
  const seed = useAppStore(s => s.chats.find(c => c.id === id)?.seed);
  useEffect(() => {
    if (seed) useAppStore.setState(s => ({chats:s.chats.map(c => c.id===id ? {...c,seed:undefined}: c)}));
  }, [id,seed]);
  return seed;
}

export function useHistory(wt:string, id:string, data:Transcript, busy:boolean) {
  const latest = useRef(data);
  latest.current=data;
  const pending=useRef(Promise.resolve());
  useEffect(() => {
    if (!desktopChat() || !wt || wt==='default' || busy || !data.messages.length) return;
    const snapshot=latest.current;
    pending.current=pending.current.then(async () => {
      const title=snapshot.title || snapshot.messages[0].content.slice(0,60);
      await hub(wt,{op:'save',kind:'history',id,title,body:JSON.stringify(snapshot)});
    }).catch(e=>{ toast.error('History could not be saved: '+String(e)); });
  }, [wt,id,data.messages,busy,data.title]);
}

export function estimatedTokens(text:string) {
  return Math.ceil(new TextEncoder().encode(text).length/4);
}
