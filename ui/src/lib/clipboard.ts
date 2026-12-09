import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { isTauriRuntime } from '../engine/client';

function legacyCopyText(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const el = document.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'fixed';
  el.style.opacity = '0';
  el.style.pointerEvents = 'none';
  document.body.appendChild(el);
  el.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(el);
  return ok;
}

export async function writeClipboardText(text: string): Promise<boolean> {
  if (!text) return false;
  if (isTauriRuntime()) {
    try {
      await writeText(text);
      return true;
    } catch {
      // Fall through to browser clipboard API if plugin call fails
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy copy
    }
  }
  return legacyCopyText(text);
}

export async function readClipboardText(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const value = await readText();
      if (typeof value === 'string') return value;
    } catch {
      // Fall through to browser clipboard API
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const value = await navigator.clipboard.readText();
      return typeof value === 'string' ? value : '';
    } catch {
      return '';
    }
  }
  return '';
}
