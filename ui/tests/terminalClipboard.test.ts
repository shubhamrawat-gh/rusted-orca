import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChunkedPasteFrames,
  classifyTerminalClipboardShortcut,
  isTerminalQueryResponse,
  normalizePasteText,
  shouldConfirmMultilinePaste
} from '../src/lib/terminalClipboard.ts';

function key(
  overrides: Partial<{
    type: string;
    key: string;
    code: string;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    metaKey: boolean;
  }>
) {
  return {
    type: 'keydown',
    key: '',
    code: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...overrides
  };
}

test('Windows Terminal copy/paste key semantics: Ctrl+C copies selection or sends SIGINT when empty', () => {
  assert.equal(
    classifyTerminalClipboardShortcut(key({ key: 'c', code: 'KeyC', ctrlKey: true }), true, false),
    'copy'
  );
  assert.equal(
    classifyTerminalClipboardShortcut(key({ key: 'c', code: 'KeyC', ctrlKey: true }), false, false),
    'passthrough'
  );
  assert.equal(
    classifyTerminalClipboardShortcut(
      key({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true }),
      false,
      false
    ),
    'copy'
  );
  assert.equal(
    classifyTerminalClipboardShortcut(key({ key: 'Insert', code: 'Insert', ctrlKey: true }), false, false),
    'copy'
  );
});

test('Windows Terminal paste shortcuts handle Ctrl+V, Ctrl+Shift+V, and Shift+Insert', () => {
  assert.equal(
    classifyTerminalClipboardShortcut(key({ key: 'v', code: 'KeyV', ctrlKey: true }), false, false),
    'paste'
  );
  assert.equal(
    classifyTerminalClipboardShortcut(
      key({ key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true }),
      false,
      false
    ),
    'paste'
  );
  assert.equal(
    classifyTerminalClipboardShortcut(key({ key: 'Insert', code: 'Insert', shiftKey: true }), false, false),
    'paste'
  );
});

test('normalizePasteText, multiline confirmation, and bracketed chunking preserve Unicode and order', () => {
  const normalized = normalizePasteText('echo "héllo 🚀"\r\npwd\r');
  assert.equal(normalized, 'echo "héllo 🚀"\npwd\n');
  assert.equal(shouldConfirmMultilinePaste(normalized, true), true);
  assert.equal(shouldConfirmMultilinePaste(normalized, false), false);
  assert.equal(shouldConfirmMultilinePaste('single line', true), false);

  const frames = buildChunkedPasteFrames('abcdef\nghijkl', true, 4);
  assert.equal(frames.join(''), '\x1b[200~abcdef\rghijkl\x1b[201~');
  assert.ok(frames.length > 1);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  assert.equal(
    buildChunkedPasteFrames('a🚀b', false, 2)
      .map((frame) => decoder.decode(encoder.encode(frame)))
      .join(''),
    'a🚀b'
  );
});

test('isTerminalQueryResponse detects stale CPR/DA/Kitty/OSC color replies without blocking user input', () => {
  assert.equal(isTerminalQueryResponse('\x1b[1;1R'), true);
  assert.equal(isTerminalQueryResponse('\x1b[?61;4c'), true);
  assert.equal(isTerminalQueryResponse('\x1b[?0u'), true);
  assert.equal(isTerminalQueryResponse('\x1b]11;rgb:2828/2c2c/3434\x07'), true);
  assert.equal(isTerminalQueryResponse('hello'), false);
  assert.equal(isTerminalQueryResponse('\x1b[A'), false); // Up arrow must pass through!
});
