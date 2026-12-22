import { useEffect, useState } from 'react';
import { chatCommand, desktopChat } from '../../engine/chat';

export type Command = { name: string; description: string; template?: string; project?: boolean; arguments?: boolean };
export const builtins: Command[] = [
  { name: 'new', description: 'Open a new chat in this project' },
  { name: 'model', description: 'Choose a model' },
  { name: 'connect', description: 'Connect a provider' },
  { name: 'context', description: 'Toggle project context' },
  { name: 'rename', description: 'Rename this chat', arguments: true },
  { name: 'copy', description: 'Copy the last reply' },
  { name: 'export', description: 'Copy this chat as Markdown' },
  { name: 'undo', description: 'Restore the last prompt for editing' },
  { name: 'redo', description: 'Restore the last undone turn' },
  { name: 'compact', description: 'Summarize and shorten this chat',
    template: 'Write a concise continuation summary of this conversation. Preserve requirements, decisions, file paths and unresolved tasks.' },
  { name: 'summarize', description: 'Summarize the conversation', template: 'Summarize the conversation so far.' },
  { name: 'review', description: 'Review code or attached files', template: 'Review the supplied code for bugs and suggest fixes. $ARGUMENTS' },
  { name: 'explain', description: 'Explain a topic or file', template: 'Explain in plain language: $ARGUMENTS' },
  { name: 'compare', description: 'Compare options and tradeoffs', template: 'Compare these options and their tradeoffs: $ARGUMENTS' },
  { name: 'tasks', description: 'Make a prioritized task list', template: 'Turn this into a prioritized task list: $ARGUMENTS' },
];

export function useChatCommands(worktreeId: string | undefined, open: boolean) {
  const [commands, setCommands] = useState(builtins);
  useEffect(() => {
    let live = true;
    if (!worktreeId || !open || !desktopChat()) return;
    void chatCommand<Command[]>('chat_commands', { worktreeId }).then(items => {
      if (!live || !items) return;
      const merged = new Map(builtins.map(item => [item.name, item]));
      for (const item of items) {
        if (!merged.has(item.name)) merged.set(item.name, { ...item, project: true });
      }
      setCommands([...merged.values()]);
    }).catch(() => { if (live) setCommands(builtins); });
    return () => { live = false; };
  }, [worktreeId, open]);
  return commands;
}

// OpenCode-style slash triggers start at the beginning of the composer only.
export function matchCommands(items: Command[], input: string) {
  const query = input.toLowerCase();
  const rank = (item: Command) => item.name === query ? 0 : item.name.startsWith(query) ? 1
    : item.name.includes(query) ? 2 : item.description.toLowerCase().includes(query) ? 3 : 4;
  return items.filter(item => rank(item) < 4).sort((a, b) => rank(a) - rank(b));
}

export function expandPrompt(template: string, args: string) {
  const words = args.match(/"[^"]*"|'[^']*'|\S+/g)?.map(s => s.replace(/^(['"])(.*)\1$/, '$2')) ?? [];
  const slots = Array.from(template.matchAll(/\$(\d+)/g), m => Number(m[1]));
  const last = Math.max(0, ...slots);
  if (!last && !template.includes('$ARGUMENTS')) return [template, args].filter(Boolean).join('\n');
  return template.replace(/\$(ARGUMENTS|\d+)/g, (_, key: string) => {
    if (key === 'ARGUMENTS') return args;
    return Number(key) === last ? words.slice(last - 1).join(' ') : words[Number(key) - 1] ?? '';
  }).trim();
}
