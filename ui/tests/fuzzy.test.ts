import assert from 'node:assert/strict';
import test from 'node:test';
import { fuzzyScore, matchesShortcut } from '../src/lib/fuzzy.ts';

test('fuzzyScore ranks boundary and consecutive matches above scattered hits', () => {
  const boundary = fuzzyScore('gc', 'git_commit');
  const scattered = fuzzyScore('gc', 'agent_doc_check');
  assert.ok(boundary && scattered);
  assert.ok(boundary.score > scattered.score);
  assert.deepEqual(boundary.indices, [0, 4]);
  assert.equal(fuzzyScore('xyz', 'engine-core/src/lib.rs'), null);
});

test('matchesShortcut parses Mod+Shift and punctuation specs accurately', () => {
  const mk = (overrides: Partial<KeyboardEvent>): KeyboardEvent =>
    ({
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      key: '',
      code: '',
      ...overrides
    }) as KeyboardEvent;

  assert.ok(matchesShortcut(mk({ ctrlKey: true, key: 'k', code: 'KeyK' }), 'Mod+K'));
  assert.ok(!matchesShortcut(mk({ ctrlKey: true, shiftKey: true, key: 'K', code: 'KeyK' }), 'Mod+K'));
  assert.ok(
    matchesShortcut(
      mk({ ctrlKey: true, shiftKey: true, key: 'T', code: 'KeyT' }),
      'Mod+Shift+T'
    )
  );
  assert.ok(matchesShortcut(mk({ metaKey: true, key: ',', code: 'Comma' }), 'Mod+,'));
});
