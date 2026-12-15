import { test } from 'node:test';
import assert from 'node:assert/strict';
import { igSecret, setIgSecret } from '../src/config/secrets.ts';
import { AUTH_TEXT, INVALID_TEXT } from '../src/platforms/graph.ts';
import { queueViews } from '../src/publish/view.ts';
import { image } from './helpers.ts';
import { A, B, TZ } from './publish.helpers.ts';
import { igFixture, TOKEN, USER } from './instagram.helpers.ts';

const HOUR = 3_600_000;
const img = (caption: string) => ({ files: { [`${caption}.jpg`]: image(1080, 1080) }, instagram: ['type: image', `caption: "${caption}"`] });

test('token expires mid-queue: 5 runs → nothing failed, attempts unchanged, queue skipped; new token → one post', async (t) => {
  const f = await igFixture(t, { [A]: img('first'), [B]: img('second') });
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  const slotsBefore = f.store.db.prepare('SELECT COUNT(*) AS n FROM slot_used').get()!.n;

  f.clock.t += 8 * HOUR + 60_000;
  f.graph.opts.errors.push({ match: /^POST .*\/media$/, times: 1, error: { code: 190, type: 'OAuthException', message: 'Session has expired' } });
  await f.run();
  assert.deepEqual([f.row(B)!.state, f.row(B)!.attempts, f.row(B)!.error], ['pending', 0, AUTH_TEXT]);
  assert.ok(igSecret(f.settings.paths.data, 'cooking')!.invalid_since, 'token marked invalid');
  const [view] = queueViews(f.settings.paths.media, f.store, f.real, f.clock.t, TZ);
  assert.equal(view.blocked, INVALID_TEXT);

  const calls = f.graph.requests.length;
  for (let i = 0; i < 5; i++) {
    f.clock.t += 5 * 60_000;
    await f.run();
  }
  assert.equal(f.graph.requests.length, calls, 'no Graph call while the token is marked');
  assert.equal(f.store.db.prepare("SELECT COUNT(*) AS n FROM post WHERE state = 'failed'").get()!.n, 0);
  assert.deepEqual([f.row(B)!.state, f.row(B)!.attempts], ['pending', 0]);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) AS n FROM slot_used').get()!.n, slotsBefore, 'the slot stays open');
  const skipped = f.store.listEvents().filter((e) => e.message === `${INVALID_TEXT}; queue skipped`);
  assert.equal(skipped.length, 5);
  assert.equal((await f.post(B)).status, 'refused');

  const fresh = 'IGAAnewTOKEN0123456789abcdefFRESH';
  f.graph.tokens.add(fresh);
  setIgSecret(f.settings.paths.data, 'cooking', { token: fresh, user_id: USER, username: 'cook', saved_at: new Date(f.clock.t).toISOString(), expires_at: null });
  await f.run();
  assert.equal(f.row(B)!.state, 'published');
  assert.equal(f.graph.publishCalls, 2, 'one media_publish for A, one for B');
  assert.ok(f.graph.requests.at(-1)!.auth!.endsWith(fresh));
  assert.ok(!f.store.listEvents().some((e) => e.message.includes(TOKEN) || e.message.includes(fresh)));
});

test('rate limit: attempts unchanged over many runs, the slot stays open, then the post goes out', async (t) => {
  const f = await igFixture(t, { [A]: img('only') });
  f.graph.opts.errors.push({ match: /^POST .*\/media$/, times: 4, error: { code: 4, message: 'Application request limit reached' } });
  for (let i = 0; i < 4; i++) {
    await f.run();
    assert.deepEqual([f.row(A)!.state, f.row(A)!.attempts], ['pending', 0]);
    f.clock.t += 5 * 60_000;
  }
  await f.run();
  assert.equal(f.row(A)!.state, 'published');
  assert.equal(igSecret(f.settings.paths.data, 'cooking')!.invalid_since ?? null, null);
});
