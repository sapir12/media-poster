import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { open, type PostKey } from '../src/store/store.ts';
import { tempDir } from './helpers.ts';

test('tables created', (t) => {
  const store = open(join(tempDir(t), 'data', 'state.sqlite'));
  const key: PostKey = { profile: 'p', groupId: 'g', platform: 'instagram' };
  assert.equal(store.getPost(key), undefined);
  assert.deepEqual(store.listEvents(), []);
  store.close();
});

test('upsert and state change with event', (t) => {
  const store = open(':memory:');
  t.after(() => store.close());
  const key: PostKey = { profile: 'p', groupId: '2026-12-15_143005-01', platform: 'youtube' };
  store.setState(key, 'invalid', 'bad', { level: 'error', message: 'bad' });
  assert.equal(store.getPost(key)?.state, 'invalid');
  assert.equal(store.getPost(key)?.error, 'bad');
  store.setState(key, 'pending', null, { level: 'info', message: 'planned' });
  const row = store.getPost(key);
  assert.equal(row?.state, 'pending');
  assert.equal(row?.error, null);
  assert.equal(row?.attempts, 0);
  assert.equal(store.listPosts('p', key.groupId).length, 1);
  assert.deepEqual(store.listEvents().map((e) => [e.level, e.message, e.platform]), [['error', 'bad', 'youtube'], ['info', 'planned', 'youtube']]);
  store.deletePost(key);
  assert.equal(store.getPost(key), undefined);
});

test('transaction rolls back', (t) => {
  const store = open(':memory:');
  t.after(() => store.close());
  assert.throws(() => store.transaction(() => {
    store.logEvent({}, 'info', 'x');
    throw new Error('stop');
  }));
  assert.deepEqual(store.listEvents(), []);
});
