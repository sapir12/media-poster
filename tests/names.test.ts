import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGroupName, groupIdFor } from '../src/plan/names.ts';

test('valid name without prefix or slug', () => {
  const n = parseGroupName('2026-12-15_143005-01');
  assert.deepEqual(n, { id: '2026-12-15_143005-01', prefix: '', slug: '', date: '2026-12-15', time: '143005', counter: '01' });
});

test('each prefix', () => {
  for (const prefix of ['LIVE-IG', 'LIVE-YT', 'LIVE'] as const) {
    const n = parseGroupName(`${prefix}_2026-12-15_143005-02`);
    assert.equal(n.prefix, prefix);
    assert.equal(n.id, '2026-12-15_143005-02');
  }
});

test('Hebrew slug; group ID excludes prefix and slug', () => {
  const n = parseGroupName('LIVE-IG_2026-12-15_143005-03_יום-בים-2');
  assert.equal(n.slug, 'יום-בים-2');
  assert.equal(n.id, '2026-12-15_143005-03');
});

test('Arabic and Latin slugs', () => {
  assert.equal(parseGroupName('2026-12-15_143005-01_يوم').slug, 'يوم');
  assert.equal(parseGroupName('2026-12-15_143005-01_beach-day').slug, 'beach-day');
});

test('invalid names', () => {
  for (const name of [
    'beach',
    '2026-12-15_143005',
    '2026-12-15_143005-1',
    '2026-13-15_143005-01',
    '2026-02-30_143005-01',
    '2026-12-15_246005-01',
    '2026-12-15_143005-00',
    'LIVE-XX_2026-12-15_143005-01',
    'live_2026-12-15_143005-01',
    '2026-12-15_143005-01_',
    '2026-12-15_143005-01_a b',
    '2026-12-15_143005-01_a_b',
  ]) {
    assert.throws(() => parseGroupName(name), Error, name);
  }
});

test('groupIdFor uses local time', () => {
  assert.equal(groupIdFor(new Date(2026, 11, 5, 9, 3, 7), 4), '2026-12-05_090307-04');
});
