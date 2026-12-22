import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './client';
import type { Service, Model } from '../components/workspace/ModelPicker';

export const desktopChat = () => isTauriRuntime() &&
  typeof (window as any).__TAURI_INTERNALS__?.invoke === 'function';

export async function chatCommand<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (desktopChat()) return invoke<T>(command, args);
  const preview = await import('./previewChat');
  return preview.command(command, args) as Promise<T>;
}

export type Turn = {
  id: string; window?: number; target: Service; model: Model['id']; effort: string | null;
  context?: { project_id: string; worktree_id: string };
  messages: { role: string; content: string }[];
};

export async function streamChat(request: Turn, receive: (text: string) => void) {
  if (!desktopChat()) return (await import('./previewChat')).send(request, receive);
  const output = new Channel<string>();
  output.onmessage = receive;
  await invoke('chat_send', { request, output });
}
