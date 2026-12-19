// DESIGN §12 "Errors the user sees": error text outside the Log only when final.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FakePlatform } from '../src/platforms/fake.ts';
import { shownError } from '../src/shared/shownError.ts';
import { change } from '../src/store/posts.ts';
import { fakeProbe, video, write } from './helpers.ts';
import { A, fakeConvert, local, profileYaml, TZ } from './publish.helpers.ts';
import { start } from './web.helpers.ts';

test('shownError: only failed, invalid and plan errors keep their text', () => {
  for (const s of ['failed', 'invalid', 'error']) assert.equal(shownError(s, 'x'), 'x', s);
  for (const s of ['pending', 'converting', 'uploading', 'processing', 'published']) assert.equal(shownError(s, 'x'), null, s);
});

async function setup(t: Parameters<typeof start>[0]) {
  const now = new Date(local(2026, 12, 15, 10));
  const s = await start(t, fakeProbe({ 'a.mp4': video(1080, 1920, 20) }),
    { adapters: () => new FakePlatform(), tz: TZ, now: () => now, convert: fakeConvert, sleep: async () => undefined });
  s.web.ctx.now = () => now;
  const profile = join(s.media, 'cooking');
  write(join(profile, 'profile.yaml'), profileYaml('{ every: 8h }'));
  write(join(profile, A, 'a.mp4'), 'x');
  assert.equal((await s.api('POST', '/api/library/rescan')).status, 200);
  const key = { profile: 'cooking', groupId: A, platform: 'instagram' as const };
  const queue = async () => (await s.api('GET', '/api/queue')).json.queues
    .find((q: { platform: string }) => q.platform === 'instagram').groups.find((g: { id: string }) => g.id === A);
  const library = async () => (await s.api('GET', '/api/library')).json[0].groups
    .find((g: { id: string }) => g.id === A).platforms.instagram;
  const log = async () => (await s.api('GET', '/api/events')).json.map((e: { message: string }) => e.message);
  return { s, key, now, queue, library, log };
}

test('pending after a failed attempt: no error on Queue or Library; the Log has it', async (t) => {
  const { s, key, now, queue, library, log } = await setup(t);
  change(s.web.ctx.store, key, 'pending', { attempts: 1, error: 'boom' }, now,
    { level: 'error', message: 'error on attempt 1 of 3: boom' });
  const q = await queue();
  assert.deepEqual([q.state, q.attempts, q.error], ['pending', 1, null]);
  assert.deepEqual([(await library()).state, (await library()).error], ['pending', null]);
  assert.ok((await log()).includes('error on attempt 1 of 3: boom'));
});

test('published after a failed attempt: success only', async (t) => {
  const { s, key, now, library, log } = await setup(t);
  change(s.web.ctx.store, key, 'pending', { attempts: 1, error: 'boom' }, now,
    { level: 'error', message: 'error on attempt 1 of 3: boom' });
  // error left on the row on purpose: the view must not pass it on.
  change(s.web.ctx.store, key, 'pending', { state: 'published', url: 'https://fake.invalid/p/1' }, now);
  const l = await library();
  assert.deepEqual([l.state, l.error, l.url], ['published', null, 'https://fake.invalid/p/1']);
  assert.ok((await log()).includes('error on attempt 1 of 3: boom'));
});

test('failed: the error is shown on Queue and Library', async (t) => {
  const { s, key, now, queue, library } = await setup(t);
  change(s.web.ctx.store, key, 'pending', { state: 'failed', attempts: 3, error: 'boom' }, now);
  assert.deepEqual([(await queue()).state, (await queue()).error], ['failed', 'boom']);
  assert.deepEqual([(await library()).state, (await library()).error], ['failed', 'boom']);
});
