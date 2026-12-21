import type { TerminalSessionInfo } from './types';

// A terminal title is a display hint only. Never use it for permissions or launching.
export function sessionAgent(session?: TerminalSessionInfo): string | null {
  if (!session || session.agent_status === 'exited') return session?.agent_preset ?? null;
  if (session.agent_preset && session.agent_preset !== 'shell') return session.agent_preset;
  const title = session.title.trim().replace(/^[^\p{L}\p{N}\\/]+/u, '');
  if (/^claude code(?:$|\s+v?\d| [\u00b7\u2014|:-])/i.test(title)) return 'claude';
  if (/^(?:openai )?codex(?: cli)?(?:$| [\u00b7\u2014|:-])/i.test(title)) return 'codex';
  if (/^antigravity cli(?:$| [\u00b7\u2014|:-])/i.test(title)) return 'antigravity';
  if (/^opencode(?:$| [\u00b7\u2014|:-])/i.test(title)) return 'opencode';
  return null;
}
