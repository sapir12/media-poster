import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Abort } from '../src/platforms/platform.ts';
import { apiErrorBody } from './fakeGoogle.ts';
import { A } from './publish.helpers.ts';
import { CHUNK, chunks, crash, HOUR, ytFixture } from './youtube.helpers.ts';

const vid = (title: string, thumbnail = false) => ({ bytes: 3 * CHUNK + 500, thumbnail, youtube: ['type: video', `title: "${title}"`] });
const statusFails = { match: /^PUT \/upload\/youtube\/v3\/videos bytes \*\//, status: 503, times: 1, body: apiErrorBody(503, 'backendError', 'Backend Error') };

test('crash right after the session is saved → after 1 h the same session is used; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('S') });
  f.hook({ onSave: (n) => { if (n === 1) crash(); } });
  await assert.rejects(f.run(), Abort);
  const row = f.row(A)!;
  assert.equal(row.state, 'uploading');
  assert.match(row.container_id ?? '', /upload_id=/);
  assert.equal(chunks(f.google).length, 0, 'no byte sent before the crash');
  f.hook({});
  f.clock.t += 10 * 60_000;
  await f.run();
  assert.equal(f.row(A)!.state, 'uploading', 'younger than 1 h: queue skipped');
  f.clock.t += HOUR;
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.google.inserts(), 1);
  assert.equal(f.google.videos.length, 1);
  assert.equal(f.row(A)!.attempts, 0);
});

test('crash mid-upload → resume from the server offset, no byte sent twice; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('M') });
  f.hook({ onSave: (n) => { if (n === 3) crash(); } });
  await assert.rejects(f.run(), Abort);
  assert.deepEqual(chunks(f.google), [[0, CHUNK - 1], [CHUNK, 2 * CHUNK - 1]]);
  f.hook({});
  f.clock.t += HOUR + 60_000;
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  const starts = chunks(f.google).map((c) => c[0]);
  assert.deepEqual(starts, [0, CHUNK, 2 * CHUNK, 3 * CHUNK]);
  assert.equal(f.google.inserts(), 1);
  assert.equal(f.google.videos.length, 1);
});

test('crash after the last byte, before the answer is recorded → next run reads the session; one video, thumbnail set', async (t) => {
  const f = await ytFixture(t, { [A]: vid('L', true) });
  f.hook({ afterPublish: () => crash() });
  await assert.rejects(f.run(), Abort);
  const row = f.row(A)!;
  assert.equal(row.state, 'processing');
  assert.ok(row.publish_sent_at);
  assert.equal(f.google.videos.length, 1);
  f.hook({});
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.row(A)!.url, `https://youtu.be/${f.google.videos[0].id}`);
  assert.equal(f.google.videos.length, 1);
  assert.equal(chunks(f.google).filter((c) => c[1] === 3 * CHUNK + 499).length, 1, 'final chunk sent once');
});

test('final answer lost (connection drops after the video is made) → the same call asks the session; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('D') });
  f.google.opts.dropAfterFinal = 1;
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.google.videos.length, 1);
});

test('final answer lost and the status query fails → row stays processing; next run → 200/201 → published; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('U') });
  f.google.opts.dropAfterFinal = 1;
  f.google.opts.errors.push({ ...statusFails });
  await f.run();
  assert.equal(f.row(A)!.state, 'processing');
  assert.ok(f.events().some((m) => m.startsWith('publish result unknown')));
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.google.videos.length, 1);
  assert.equal(f.row(A)!.attempts, 0);
});

test('308 after publish_sent_at (final chunk never arrived) → the upload goes on in the same session; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('R') });
  f.google.opts.dropBeforeFinal = 1;
  f.google.opts.errors.push({ ...statusFails });
  await f.run();
  assert.equal(f.row(A)!.state, 'processing');
  assert.equal(f.google.videos.length, 0);
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.ok(f.events().includes('upload continues in the same session'));
  assert.equal(f.google.inserts(), 1);
  assert.equal(f.google.videos.length, 1);
});

test('404 after the video was made → found in the uploads playlist → published, no new upload', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Found') });
  f.hook({ afterPublish: () => crash() });
  await assert.rejects(f.run(), Abort);
  for (const s of f.google.sessions.values()) s.gone = true;
  f.hook({});
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.lines.join('\n'));
  assert.equal(f.row(A)!.remote_id, f.google.videos[0].id);
  assert.ok(f.google.requests.some((r) => r.path === '/youtube/v3/playlistItems'));
  assert.equal(f.google.inserts(), 1);
});

test('404 and no video: within 15 min the row waits; later it restarts (attempt + 1) in a new session; one video', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Lost') });
  f.google.opts.dropBeforeFinal = 1;
  f.google.opts.errors.push({ ...statusFails });
  await f.run();
  assert.equal(f.row(A)!.state, 'processing');
  for (const s of f.google.sessions.values()) s.gone = true;
  await f.run();
  assert.equal(f.row(A)!.state, 'processing');
  assert.ok(f.events().some((m) => m.startsWith('recover failed: YouTube upload session gone and the video is not in the uploads list yet')));
  f.clock.t += 20 * 60_000;
  await f.run();
  // Restart counts one attempt; the open slot is used again in the same run (§9 step 1).
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['published', 1]);
  assert.ok(f.events().some((m) => m.includes('publish was sent but the post is not live')));
  assert.equal(f.google.videos.length, 1);
  assert.equal(f.google.inserts(), 2);
});

test('session gone before publish_sent_at → restart without a playlist lookup', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Early') });
  f.hook({ onSave: (n) => { if (n === 2) crash(); } });
  await assert.rejects(f.run(), Abort);
  for (const s of f.google.sessions.values()) s.gone = true;
  f.hook({});
  f.clock.t += HOUR + 60_000;
  await f.run();
  assert.equal(f.google.requests.filter((r) => r.path === '/youtube/v3/playlistItems').length, 0);
  assert.equal(f.row(A)!.attempts, 1);
  f.clock.t += 10 * 60_000;
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.google.videos.length, 1);
});
