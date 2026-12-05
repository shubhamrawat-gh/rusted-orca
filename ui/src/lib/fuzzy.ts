export interface FuzzyMatch {
  score: number;
  indices: number[];
}

/**
 * Case-insensitive subsequence fuzzy scorer rewarding boundary hits,
 * consecutive character runs, and shorter matches.
 */
export function fuzzyScore(query: string, candidate: string): FuzzyMatch | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { score: 0, indices: [] };
  }
  const lower = candidate.toLowerCase();
  const indices: number[] = [];
  let score = 0;
  let qIdx = 0;
  let lastMatch = -1;

  for (let i = 0; i < lower.length && qIdx < q.length; i += 1) {
    if (lower[i] !== q[qIdx]) continue;
    indices.push(i);
    score += 10;

    if (lastMatch === i - 1) {
      score += 14;
    }
    if (i === 0) {
      score += 16;
    } else {
      const prev = candidate[i - 1];
      if (prev === '/' || prev === '\\' || prev === '-' || prev === '_' || prev === ' ' || prev === '.') {
        score += 12;
      } else if (candidate[i] >= 'A' && candidate[i] <= 'Z' && prev >= 'a' && prev <= 'z') {
        score += 10;
      }
    }
    lastMatch = i;
    qIdx += 1;
  }

  if (qIdx !== q.length) {
    return null;
  }

  score -= Math.min(20, Math.floor(candidate.length / 4));
  return { score, indices };
}

/**
 * Matches a keyboard event against a shortcut spec like `"Mod+Shift+T"` or `"Mod+,"`.
 */
export function matchesShortcut(ev: KeyboardEvent, spec: string): boolean {
  const parts = spec
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;

  const keyToken = parts[parts.length - 1].toLowerCase();
  const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));

  const wantMod = mods.has('mod') || mods.has('ctrl') || mods.has('cmd');
  const wantShift = mods.has('shift');
  const wantAlt = mods.has('alt');

  const hasMod = ev.ctrlKey || ev.metaKey;
  if (hasMod !== wantMod || ev.shiftKey !== wantShift || ev.altKey !== wantAlt) {
    return false;
  }

  const evKey = ev.key.toLowerCase();
  const evCode = ev.code.toLowerCase();
  if (keyToken.length === 1 && keyToken >= 'a' && keyToken <= 'z') {
    return evCode === `key${keyToken}` || evKey === keyToken;
  }
  if (keyToken === ',') {
    return evCode === 'comma' || evKey === ',';
  }
  return evKey === keyToken || evCode === keyToken;
}
