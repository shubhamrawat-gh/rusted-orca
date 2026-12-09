export interface TerminalKeyEventLike {
  type: string;
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export type TerminalClipboardAction = 'copy' | 'paste' | 'passthrough';

export function isMacPlatform(platform = typeof navigator !== 'undefined' ? navigator.platform : ''): boolean {
  return platform.toLowerCase().includes('mac');
}

export function classifyTerminalClipboardShortcut(
  ev: TerminalKeyEventLike,
  hasSelection: boolean,
  isMac = isMacPlatform()
): TerminalClipboardAction {
  const keyLower = ev.key.toLowerCase();
  const isC = ev.code === 'KeyC' || keyLower === 'c';
  const isV = ev.code === 'KeyV' || keyLower === 'v';
  const isInsert = ev.code === 'Insert' || ev.key === 'Insert';

  if (isMac) {
    if (ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (isC) return hasSelection ? 'copy' : 'passthrough';
      if (isV) return 'paste';
    }
    return 'passthrough';
  }

  // Windows / Linux Windows-Terminal semantics
  if (ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    if (isC && ev.shiftKey) {
      return 'copy';
    }
    if (isC && !ev.shiftKey) {
      return hasSelection ? 'copy' : 'passthrough';
    }
    if (isV) {
      return 'paste';
    }
    if (isInsert && !ev.shiftKey) {
      return 'copy';
    }
  }

  if (!ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.shiftKey && isInsert) {
    return 'paste';
  }

  return 'passthrough';
}

export function normalizePasteText(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function countPasteLines(normalized: string): number {
  if (!normalized) return 0;
  return normalized.split('\n').length;
}

export function shouldConfirmMultilinePaste(normalized: string, confirmEnabled: boolean): boolean {
  if (!confirmEnabled || !normalized) return false;
  return normalized.includes('\n');
}

export const LARGE_PASTE_THRESHOLD_CHARS = 4096;
export const PASTE_CHUNK_CHARS = 2048;

export function buildChunkedPasteFrames(
  normalized: string,
  bracketedPasteMode: boolean,
  chunkSize = PASTE_CHUNK_CHARS
): string[] {
  const converted = normalized.replace(/\n/g, '\r');
  if (!converted) return [];
  const rawChunks: string[] = [];
  const size = Math.max(1, chunkSize);
  for (let start = 0; start < converted.length;) {
    let end = Math.min(start + size, converted.length);
    const trailing = converted.charCodeAt(end - 1);
    const next = converted.charCodeAt(end);
    if (trailing >= 0xd800 && trailing <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      end += 1;
    }
    rawChunks.push(converted.slice(start, end));
    start = end;
  }
  if (!bracketedPasteMode) {
    return rawChunks;
  }
  if (rawChunks.length === 1) {
    return [`\x1b[200~${rawChunks[0]}\x1b[201~`];
  }
  rawChunks[0] = `\x1b[200~${rawChunks[0]}`;
  rawChunks[rawChunks.length - 1] = `${rawChunks[rawChunks.length - 1]}\x1b[201~`;
  return rawChunks;
}

const QUERY_RESPONSE_PATTERNS = [
  /^\x1b\[\??\d+(?:;\d+)*R$/, // CPR reply
  /^\x1b\[\?\d+(?:;\d+)*c$/, // DA1 reply
  /^\x1b\[>\d+(?:;\d+)*c$/, // DA2 reply
  /^\x1bP>\|[\s\S]*?\x1b\\$/, // XTVERSION reply
  /^\x1b\[\?\d+u$/, // Kitty keyboard protocol reply
  /^\x1b\](?:10|11);rgb:[^\x07\x1b]*(?:\x07|\x1b\\)$/, // OSC 10/11 color query reply
  /^\x1b\[\??\d+;\d+\$y$/ // DECRPM reply
];

export function isTerminalQueryResponse(data: string): boolean {
  if (!data.startsWith('\x1b')) return false;
  return QUERY_RESPONSE_PATTERNS.some((re) => re.test(data));
}
