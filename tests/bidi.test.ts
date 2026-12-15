import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderParts, ltrText } from '../src/web/client/bidi.ts';

test('ltrText isolates a token left-to-right', () => {
  assert.equal(ltrText('720×1280'), '⁦720×1280⁩');
  assert.equal(ltrText(15.6), '⁦15.6⁩');
});

test('folder names break only before the slug', () => {
  assert.deepEqual(folderParts('2026-12-15_115908-01_חוף-ים'), ['2026-12-15_115908-01', '_חוף-ים']);
  assert.deepEqual(folderParts('LIVE-IG_2026-12-15_115908-02'), ['LIVE-IG_2026-12-15_115908-02', '']);
  assert.deepEqual(folderParts('bad-name'), ['bad-name', '']);
});
