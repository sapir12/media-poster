import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstPickable, moveToEnd, ordered, setOrder } from '../src/publish/queue.ts';
import { change, setFields } from '../src/store/posts.ts';
import { open } from '../src/store/store.ts';

const IDS = ['2026-12-15_143005-03', '2026-12-15_143005-01', '2026-12-16_090000-01', '2026-12-15_143005-02'];

function store(t: { after: (fn: () => void) => void }) {
  const s = open(':memory:');
  t.after(() => s.close());
  for (const id of IDS) s.setState({ profile: 'p', groupId: id, platform: 'instagram' }, 'pending', null);
  s.setState({ profile: 'p', groupId: IDS[0], platform: 'youtube' }, 'pending', null);
  return s;
}
const ids = (s: ReturnType<typeof open>) => ordered(s, 'p', 'instagram').map((r) => r.group_id);
const key = (groupId: string) => ({ profile: 'p', groupId, platform: 'instagram' as const });

test('queue order: group ID order by default', (t) => {
  const s = store(t);
  assert.deepEqual(ids(s), [...IDS].sort());
  assert.deepEqual(ordered(s, 'p', 'youtube').map((r) => r.group_id), [IDS[0]]);
});

test('queue order: queue_pos first, then the rest by group ID; a new group goes to the end', (t) => {
  const s = store(t);
  setOrder(s, 'p', 'instagram', ['2026-12-16_090000-01', '2026-12-15_143005-02']);
  assert.deepEqual(ids(s), ['2026-12-16_090000-01', '2026-12-15_143005-02', '2026-12-15_143005-01', '2026-12-15_143005-03']);
  s.setState(key('2026-12-14_080000-01'), 'pending', null);
  assert.equal(ids(s).at(-1), '2026-12-14_080000-01');
});

test('queue pick: paused and not pending are skipped; skip moves to the end', (t) => {
  const s = store(t);
  setFields(s, key('2026-12-15_143005-01'), { paused: 1 });
  change(s, key('2026-12-15_143005-02'), 'pending', { state: 'failed' }, new Date());
  assert.equal(firstPickable(s, 'p', 'instagram')?.group_id, '2026-12-15_143005-03');
  moveToEnd(s, 'p', 'instagram', '2026-12-15_143005-03');
  assert.equal(ids(s).at(-1), '2026-12-15_143005-03');
  assert.equal(firstPickable(s, 'p', 'instagram')?.group_id, '2026-12-16_090000-01');
  change(s, key('2026-12-16_090000-01'), 'pending', { state: 'published' }, new Date());
  assert.ok(!ids(s).includes('2026-12-16_090000-01'));
});
