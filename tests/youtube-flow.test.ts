import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ytSecret } from '../src/config/secrets.ts';
import { pacificDay, nextReset, QuotaLedger } from '../src/platforms/ytQuota.ts';
import { queueViews } from '../src/publish/view.ts';
import { apiErrorBody } from './fakeGoogle.ts';
import { A, B, TZ } from './publish.helpers.ts';
import { allText, CHUNK, chunks, HOUR, REFRESH, ytFixture } from './youtube.helpers.ts';

const vid = (title: string, bytes = 2 * CHUNK + 1000, thumbnail = false) =>
  ({ bytes, thumbnail, youtube: ['type: video', `title: "${title}"`, 'privacy: unlisted', 'category: 26', 'made_for_kids: true', 'tags: [a, b]'] });

test('upload in chunks of 256 KiB multiples, session saved first, then thumbnail; one video; URL youtu.be', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Soup', 2 * CHUNK + 1000, true) });
  const saved: string[] = [];
  f.hook({ onSave: () => { saved.push(f.row(A)!.container_id ?? ''); } });
  await f.run();
  const row = f.row(A)!;
  assert.equal(row.state, 'published', f.lines.join('\n'));
  const v = f.google.videos[0];
  assert.equal(f.google.videos.length, 1);
  assert.equal(row.url, `https://youtu.be/${v.id}`);
  assert.deepEqual([v.title, v.privacy, v.categoryId, v.madeForKids, v.tags, v.bytes], ['Soup', 'unlisted', '26', true, ['a', 'b'], 2 * CHUNK + 1000]);
  assert.ok(saved[0].includes('upload_id='), 'session URI saved before the first byte');
  assert.deepEqual(chunks(f.google), [[0, CHUNK - 1], [CHUNK, 2 * CHUNK - 1], [2 * CHUNK, 2 * CHUNK + 999]]);
  assert.equal(f.google.inserts(), 1);
  assert.deepEqual(f.google.thumbnails, [v.id]);
  assert.ok(row.publish_sent_at, 'publish_sent_at written before the final chunk');
  const sentAt = Date.parse(row.publish_sent_at!);
  assert.ok(sentAt <= Date.parse(v.publishedAt));
  const q = new QuotaLedger(f.store, f.settings.youtube, () => new Date(f.clock.t)).use();
  assert.deepEqual([q.uploads, q.units], [1, 50]);
  assert.ok(readdirSync(join(f.settings.paths.media, 'cooking')).some((n) => n.startsWith(`LIVE_${A}`) || n.startsWith(`LIVE-YT_${A}`)));
  for (const r of f.google.requests.filter((x) => x.path !== '/token')) assert.match(r.auth ?? '', /^Bearer ya29\./);
});

test('a file smaller than one chunk goes in one PUT, the final one', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Tiny', 5000) });
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.deepEqual(chunks(f.google), [[0, 4999]]);
});

test('thumbnail refused (channel not verified) → still published, attempts 0, one warn event', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Pie', 3000, true) });
  f.google.opts.errors.push({ match: /^POST \/upload\/youtube\/v3\/thumbnails\/set$/, status: 403, times: 1,
    body: apiErrorBody(403, 'forbidden', 'The authenticated user doesnt have permissions to upload and set custom video thumbnails.') });
  await f.run();
  const row = f.row(A)!;
  assert.deepEqual([row.state, row.attempts, row.error], ['published', 0, null]);
  const warn = f.store.listEvents().filter((e) => e.level === 'warn');
  assert.equal(warn.length, 1);
  assert.match(warn[0].message, /^YouTube thumbnail not set: YouTube error \(403 forbidden\)/);
  assert.equal(f.google.videos.length, 1);
});

test('access token refused mid-upload → one refresh, the upload goes on in the same session', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Bread', 3 * CHUNK + 10) });
  f.hook({ onSave: (n) => { if (n === 2) f.google.accessTokens.clear(); } });
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.google.inserts(), 1);
  assert.equal(f.google.sessions.size, 1);
  assert.equal(f.google.requests.filter((r) => r.path === '/token').length, 2);
});

test('a connected profile posts with no youtube block in settings.yaml', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Plain') }, { settings: '' });
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.google.videos.length, 1);
  assert.equal(f.store.listEvents().filter((e) => e.level === 'warn').length, 0);
  const [view] = queueViews(f.settings.paths.media, f.store, f.real, f.clock.t, TZ);
  assert.equal(view.blocked, null);
});

test('an old youtube.audit_approved: false key is ignored: no error, no warning, the post goes out', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Old key') }, { settings: 'youtube:\n  audit_approved: false\n' });
  assert.equal('audit_approved' in f.settings.youtube, false);
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.store.listEvents().filter((e) => e.level !== 'info').length, 0);
});

test('quota: uploads per day reached → queue stops with the reset time; after Pacific midnight it posts', async (t) => {
  const f = await ytFixture(t, { [A]: vid('One'), [B]: vid('Two') }, { settings: 'youtube:\n  uploads_per_day: 1\n' });
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  f.clock.t += 8 * HOUR + 60_000;
  await f.run();
  assert.equal(f.row(B)!.state, 'pending');
  const msg = f.events().find((m) => m.startsWith('YouTube daily quota reached'));
  const reset = new Date(nextReset(f.clock.t)).toISOString();
  assert.equal(msg, `YouTube daily quota reached; resets at midnight Pacific Time (${new Intl.DateTimeFormat('sv-SE', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(reset))})`);
  assert.deepEqual(await f.post(B), { status: 'refused', reason: msg });
  assert.equal(f.google.inserts(), 1);
  f.clock.t = nextReset(f.clock.t) + 60_000;
  await f.run();
  assert.equal(f.row(B)!.state, 'published');
});

test('Google quotaExceeded on insert → not counted, the uploads bucket is full until the reset', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Q') });
  f.google.opts.errors.push({ match: /^POST \/upload\/youtube\/v3\/videos$/, status: 403, times: 1,
    body: apiErrorBody(403, 'quotaExceeded', 'The request cannot be completed because you have exceeded your quota.') });
  await f.run();
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts, f.row(A)!.container_id], ['pending', 0, null]);
  const q = new QuotaLedger(f.store, f.settings.youtube, () => new Date(f.clock.t)).use();
  assert.equal(q.uploads, q.uploadsMax);
  f.clock.t += 10 * 60_000;
  await f.run();
  const posts = f.google.requests.filter((r) => r.method === 'POST' && r.path === '/upload/youtube/v3/videos').length;
  assert.equal(posts, 1, 'no second try before the reset');
  assert.equal(f.google.inserts(), 0);
});

test('Pacific day: rollover at midnight Pacific Time, not at local midnight', () => {
  const before = Date.parse('2026-12-16T07:59:00Z'); // 23:59 PST Dec 15
  const after = Date.parse('2026-12-16T08:01:00Z');
  assert.equal(pacificDay(before), '2026-12-15');
  assert.equal(pacificDay(after), '2026-12-16');
  assert.equal(new Date(nextReset(before)).toISOString(), '2026-12-16T08:00:00.000Z');
  assert.equal(new Date(nextReset(Date.parse('2026-07-01T12:00:00Z'))).toISOString(), '2026-07-02T07:00:00.000Z');
});

test('tokens never reach events, row errors or run lines', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Secret') });
  f.google.opts.errors.push({ match: /^POST \/upload\/youtube\/v3\/videos$/, status: 400, times: 3,
    body: apiErrorBody(400, 'invalidTitle', `bad ${REFRESH} and ya29.leaked-access-token and ${f.google.client.secret}`) });
  for (let i = 0; i < 3; i++) {
    await f.run();
    f.clock.t += 10 * 60_000;
  }
  assert.equal(f.row(A)!.state, 'failed');
  const text = allText(f);
  assert.ok(text.includes('YouTube error (400 invalidTitle)'));
  for (const secret of [REFRESH, 'ya29.leaked', f.google.client.secret, ...f.google.accessTokens]) assert.ok(!text.includes(secret), secret);
  assert.ok(ytSecret(f.settings.paths.data, 'cooking')!.refresh_token === REFRESH);
});

test('images and groups of 2+ files never reach YouTube: plan leaves them off, the adapter refuses them', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Only video') });
  const dir = join(f.settings.paths.media, 'cooking');
  const { write, fakeProbe, image, video } = await import('./helpers.ts');
  const { planAll } = await import('../src/plan/plan.ts');
  write(join(dir, B, 'p.jpg'), 'img');
  write(join(dir, '2026-12-15_143005-03', 'a.mp4'), 'v');
  write(join(dir, '2026-12-15_143005-03', 'b.mp4'), 'v');
  await planAll({ settings: f.settings, settingsBytes: Buffer.alloc(0), store: f.store,
    probe: fakeProbe({ 'p.jpg': image(1080, 1080), 'a.mp4': video(1920, 1080, 30), 'b.mp4': video(1920, 1080, 30) }) });
  assert.equal(f.store.getPost({ profile: 'cooking', groupId: B, platform: 'youtube' }), undefined);
  assert.equal(f.store.getPost({ profile: 'cooking', groupId: '2026-12-15_143005-03', platform: 'youtube' }), undefined);
  const adapter = f.real('youtube', 'cooking')!;
  const job = {
    profile: 'cooking', groupId: B, platform: 'youtube' as const, account: f.google.channel.id, dir: join(dir, B), containerId: null,
    config: { version: 1, profile: 'cooking', group: B, platform: 'youtube' as const, type: 'video', items: [
      { src: 'a.mp4', upload: 'a.mp4', fit: 'none', target: '', loss: 0 }, { src: 'b.mp4', upload: 'b.mp4', fit: 'none', target: '', loss: 0 }] },
  };
  await assert.rejects(adapter.start(job as never, () => undefined), /one video per group/);
  assert.equal(f.google.inserts(), 0);
});

test('chunk size 512 KiB: every chunk but the final one has that size', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Big', 5 * CHUNK + 77) });
  const { registry } = await import('../src/platforms/registry.ts');
  f.deps.adapters = registry(f.settings, { googleBase: f.google.url, sleep: async () => undefined, store: f.store, tz: TZ, now: () => new Date(f.clock.t), ytChunkBytes: 2 * CHUNK });
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.deepEqual(chunks(f.google), [[0, 2 * CHUNK - 1], [2 * CHUNK, 4 * CHUNK - 1], [4 * CHUNK, 5 * CHUNK + 76]]);
});
