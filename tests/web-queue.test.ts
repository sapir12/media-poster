import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { FakePlatform } from '../src/platforms/fake.ts';
import { acquireLock } from '../src/publish/lock.ts';
import { change } from '../src/store/posts.ts';
import { translateMessage } from '../src/web/client/messages.ts';
import { fakeProbe, image, video, write } from './helpers.ts';
import { A, B, C, fakeConvert, local, profileYaml, TZ } from './publish.helpers.ts';
import { start } from './web.helpers.ts';

async function setup(t: Parameters<typeof start>[0]) {
  const fake = new FakePlatform();
  const now = new Date(local(2026, 12, 15, 10));
  const s = await start(t, fakeProbe({ 'a.mp4': video(1080, 1920, 20), 'p.jpg': image(1080, 1080) }),
    { adapters: () => fake, tz: TZ, now: () => now, convert: fakeConvert, sleep: async () => undefined });
  s.web.ctx.now = () => now;
  const profile = join(s.media, 'cooking');
  write(join(profile, 'profile.yaml'), profileYaml('{ every: 8h }'));
  write(join(profile, A, 'a.mp4'), 'x');
  write(join(profile, B, 'a.mp4'), 'x');
  write(join(profile, C, 'p.jpg'), 'x');
  assert.equal((await s.api('POST', '/api/library/rescan')).status, 200);
  const ig = async () => (await s.api('GET', '/api/queue')).json.queues.find((q: { platform: string }) => q.platform === 'instagram');
  const ids = async () => (await ig()).groups.map((g: { id: string }) => g.id);
  return { s, fake, ig, ids, base: '/api/queue/cooking/instagram' };
}

test('queue list: order, times, state; reorder, skip, pause', async (t) => {
  const { s, ig, ids, base } = await setup(t);
  const q = await ig();
  assert.equal(q.adapter, true);
  assert.deepEqual(q.rule, { every: '8h' });
  assert.ok(q.due);
  assert.deepEqual(await ids(), [A, B, C]);
  const at = q.groups.map((g: { at: string }) => Date.parse(g.at));
  assert.deepEqual([at[1] - at[0], at[2] - at[1]], [8 * 3_600_000, 8 * 3_600_000]);

  assert.equal((await s.api('PUT', `${base}/order`, { groups: [C, A] })).status, 200);
  assert.deepEqual(await ids(), [C, A, B]);
  assert.equal((await s.api('POST', `${base}/${C}/skip`)).status, 200);
  assert.deepEqual(await ids(), [A, B, C]);

  assert.equal((await s.api('POST', `${base}/${A}/pause`, { paused: true })).status, 200);
  const paused = (await ig()).groups[0];
  assert.equal(paused.paused, true);
  assert.equal(paused.at, null);
  assert.ok((await ig()).groups[1].at);
  assert.equal((await s.api('POST', `${base}/${A}/pause`, { paused: false })).status, 200);
  assert.equal((await ig()).groups[0].paused, false);

  assert.equal((await s.api('PUT', `${base}/order`, { groups: 'x' })).status, 400);
  assert.equal((await s.api('POST', `${base}/nope/skip`)).status, 404);
  assert.equal((await s.api('POST', '/api/queue/cooking/tiktok/x/skip')).status, 400);
  const msgs = s.web.ctx.store.listEvents().map((e) => e.message);
  for (const m of ['queue order changed', 'moved to the end of the queue', 'paused', 'unpaused']) assert.ok(msgs.includes(m), m);
});

test('retry: failed → pending with attempts 0; other states refused', async (t) => {
  const { s, ig, base } = await setup(t);
  const key = { profile: 'cooking', groupId: A, platform: 'instagram' as const };
  assert.equal((await s.api('POST', `${base}/${A}/retry`)).json.code, 'notFailed');
  change(s.web.ctx.store, key, 'pending', { state: 'failed', attempts: 3, error: 'x' }, new Date());
  assert.equal((await s.api('POST', `${base}/${A}/retry`)).status, 200);
  const g = (await ig()).groups[0];
  assert.deepEqual([g.state, g.attempts, g.error], ['pending', 0, null]);
});

test('post now: refused under the lock; otherwise posts that group once', async (t) => {
  const { s, fake, ig, base } = await setup(t);
  const lock = acquireLock(join(s.home, 'data'), new Date())!;
  const refused = await s.api('POST', `${base}/${B}/post-now`);
  assert.deepEqual([refused.status, refused.json.code], [409, 'publishBusy']);
  lock.release();

  const res = await s.api('POST', `${base}/${B}/post-now`);
  assert.deepEqual([res.status, res.json], [200, { started: true }]);
  await s.web.ctx.publishing;
  s.web.ctx.publishing = Promise.resolve();
  assert.equal((await s.api('POST', `${base}/${A}/post-now`)).json.code, 'publishBusy');
  s.web.ctx.publishing = null;
  assert.equal(fake.published('cooking', B, 'instagram'), 1);
  assert.equal(fake.published('cooking', A, 'instagram'), 0);
  assert.equal(s.web.ctx.store.getPost({ profile: 'cooking', groupId: B, platform: 'instagram' })?.state, 'published');
  const url = s.web.ctx.store.getPost({ profile: 'cooking', groupId: B, platform: 'instagram' })?.url;
  assert.ok(url);
  assert.ok(!(await ig()).groups.some((g: { id: string }) => g.id === B), 'published groups leave the Queue page');
  const lib = (await s.api('GET', '/api/library')).json[0].groups.find((g: { id: string }) => g.id === B);
  assert.equal(lib.platforms.instagram.url, url, 'Library row carries the post link');
  assert.equal((await s.api('POST', `${base}/${B}/post-now`)).status, 404);
  await s.api('POST', `${base}/${A}/pause`, { paused: true });
  assert.equal((await s.api('POST', `${base}/${A}/post-now`)).json.code, 'paused');
});

test('every event text of publish and the Queue page has a translation', () => {
  const messages = [
    'converting', 'uploading', 'processing', 'published https://fake.invalid/instagram/m3',
    'error on attempt 1 of 3: run stopped during converting', 'failed after 3 attempts: fake start error',
    'slot 2026-12-15 18:00 used: published', 'slot 2026-12-15 18:00 used: queue empty',
    'slot 2026-12-14 18:00 skipped: first run of this queue', 'slot 2026-12-15 18:00 stays open; the next run tries again',
    'slot 2026-12-15 18:00 passes to the next group', 'limit reached; slot 2026-12-15 18:00 waits', 'limit check failed: x',
    'still processing after 10 min; the next run goes on', 'publish result unknown: x; the next run checks',
    'publish was sent but the post is not live; it is not sent again', 'recover failed: x; the next run tries again',
    'upload lost: x', 'run stopped during uploading', 'run stopped during processing',
    `renamed ${A} to LIVE_${A}`, `rename ${A} to LIVE_${A} failed: EBUSY; the next run tries again`,
    'paused', 'unpaused', 'moved to the end of the queue', 'queue order changed', 'retry: back to pending',
    'post now', 'post now refused: paused', 'group folder not found', 'config missing: .out/instagram.json',
    'convert a b.mkv failed: bad data', 'publish: database is locked',
  ];
  for (const m of messages) {
    assert.notEqual(translateMessage('he', m), m, m);
    assert.notEqual(translateMessage('ar', m), m, m);
  }
  assert.equal(translateMessage('he', 'error on attempt 1 of 3: run stopped during converting'),
    'שגיאה בניסיון 1 מתוך 3: ההרצה נעצרה בזמן ההמרה');
});

test('wizard Preview: next post time per platform, where each group lands in its queue', async (t) => {
  const { wizard, PROFILE, NOW } = await import('./wizard.helpers.ts');
  const w = await wizard(t, ['a.mp4', 'p1.jpg']);
  write(join(w.profileDir, 'profile.yaml'), PROFILE.replace('  account: "178"\n', '  account: "178"\n  slots: { every: 8h }\n'));
  const res = await w.s.api('POST', '/api/wizard/preview', { profile: 'cooking', batch: w.batch, groups: [w.group(['a.mp4']), w.group(['p1.jpg'])] });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.map((g: { nextSlot: unknown }) => g.nextSlot), [
    { instagram: NOW.toISOString(), youtube: null },
    { instagram: new Date(NOW.getTime() + 8 * 3_600_000).toISOString(), youtube: null },
  ]);
});
