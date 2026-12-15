import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setYtSecret, ytSecret } from '../src/config/secrets.ts';
import { YT_AUTH_TEXT } from '../src/platforms/google.ts';
import { queueViews } from '../src/publish/view.ts';
import { apiErrorBody } from './fakeGoogle.ts';
import { A, TZ } from './publish.helpers.ts';
import { CHUNK, REFRESH, ytFixture } from './youtube.helpers.ts';

const vid = (title: string) => ({ bytes: 2 * CHUNK + 9, youtube: ['type: video', `title: "${title}"`] });

test('invalid_grant → auth hold: attempts unchanged, queue skipped, no Google call, Post now refused; Connect again → one post', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Held') });
  f.google.opts.refreshFail.add(REFRESH);
  await f.run();
  const row = f.row(A)!;
  assert.deepEqual([row.state, row.attempts, row.error, row.container_id], ['pending', 0, YT_AUTH_TEXT, null]);
  assert.ok(ytSecret(f.settings.paths.data, 'cooking')!.invalid_since);
  const [view] = queueViews(f.settings.paths.media, f.store, f.real, f.clock.t, TZ);
  assert.equal(view.blocked, YT_AUTH_TEXT);

  const calls = f.google.requests.length;
  for (let i = 0; i < 5; i++) {
    f.clock.t += 5 * 60_000;
    await f.run();
  }
  assert.equal(f.google.requests.length, calls, 'no Google call while marked');
  assert.equal(f.events().filter((m) => m === `${YT_AUTH_TEXT}; queue skipped`).length, 5);
  assert.deepEqual(await f.post(A), { status: 'refused', reason: YT_AUTH_TEXT });
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);

  const fresh = '1//new-REFRESH-token-after-connect-0001';
  f.google.refreshTokens.add(fresh);
  const s = ytSecret(f.settings.paths.data, 'cooking')!;
  setYtSecret(f.settings.paths.data, 'cooking', { ...s, refresh_token: fresh, invalid_since: null });
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.google.videos.length, 1);
  assert.ok(!f.events().some((m) => m.includes(REFRESH) || m.includes(fresh)));
});

test('401 even with a new access token → auth hold, connection marked', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Revoked') });
  f.google.opts.errors.push({ match: /^POST \/upload\/youtube\/v3\/videos$/, status: 401, times: 2, body: apiErrorBody(401, 'authError', 'Invalid Credentials') });
  await f.run();
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);
  assert.ok(ytSecret(f.settings.paths.data, 'cooking')!.invalid_since);
});

test('rate limit → attempts unchanged over many runs, then the post goes out once', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Rate') });
  f.google.opts.errors.push({ match: /^POST \/upload\/youtube\/v3\/videos$/, status: 403, times: 4,
    body: apiErrorBody(403, 'rateLimitExceeded', 'The request rate limit has been exceeded.') });
  for (let i = 0; i < 4; i++) {
    await f.run();
    assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);
    assert.match(f.row(A)!.error ?? '', /^YouTube rate limit \(rateLimitExceeded\)/);
    f.clock.t += 5 * 60_000;
  }
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(f.google.videos.length, 1);
  assert.equal(ytSecret(f.settings.paths.data, 'cooking')!.invalid_since ?? null, null);
});

test('channel upload limit (400 uploadLimitExceeded) is a rate hold too', async (t) => {
  const f = await ytFixture(t, { [A]: vid('Limit') });
  f.google.opts.errors.push({ match: /^PUT \/upload\/youtube\/v3\/videos bytes 0-/, status: 400, times: 1,
    body: apiErrorBody(400, 'uploadLimitExceeded', 'The user has exceeded the number of videos they may upload.') });
  await f.run();
  assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);
});

test('no YouTube connection → queue skipped with a line; Post now refused', async (t) => {
  const f = await ytFixture(t, { [A]: vid('None') });
  setYtSecret(f.settings.paths.data, 'cooking', null);
  await f.run();
  assert.ok(f.lines.some((l) => l.includes('youtube: no YouTube account connected')));
  assert.deepEqual(await f.post(A), { status: 'refused', reason: 'no YouTube account connected' });
  assert.equal(f.google.requests.length, 0);
});
