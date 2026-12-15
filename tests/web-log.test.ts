import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './web.helpers.ts';

test('log API filters and lists newest first', async (t) => {
  const s = await start(t);
  const store = s.web.ctx.store;
  store.logEvent({ profile: 'cooking', platform: 'instagram' }, 'info', 'one');
  store.logEvent({ profile: 'cooking', platform: 'youtube' }, 'error', 'two');
  store.logEvent({ profile: 'travel', platform: 'instagram' }, 'error', 'three');
  store.logEvent({ profile: 'travel' }, 'warn', 'four');

  const messages = async (q: string) =>
    (await s.api('GET', `/api/events${q}`)).json.map((e: { message: string }) => e.message);
  assert.deepEqual(await messages(''), ['four', 'three', 'two', 'one']);
  assert.deepEqual(await messages('?level=error'), ['three', 'two']);
  assert.deepEqual(await messages('?profile=cooking'), ['two', 'one']);
  assert.deepEqual(await messages('?platform=instagram&level=error'), ['three']);
  assert.deepEqual(await messages('?profile=cooking&platform=&level='), ['two', 'one']);
  assert.deepEqual(await messages('?limit=1'), ['four']);
});
