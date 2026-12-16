import { test } from 'node:test';
import assert from 'node:assert/strict';
import { igSecret, type IgKind } from '../src/config/secrets.ts';
import { AUTH_TEXT, Graph, GraphError, toGraphError } from '../src/platforms/graph.ts';
import { video } from './helpers.ts';
import { B } from './publish.helpers.ts';
import { allOutput, captureConsole, igFixture, TOKEN } from './instagram.helpers.ts';

const KINDS: IgKind[] = ['instagram', 'unified'];

const REEL = { [B]: { files: { 'r.mp4': video(1080, 1920, 20) }, instagram: ['type: reel', 'caption: "x"'] } };

for (const final of ['ERROR', 'EXPIRED'] as const) {
  test(`container ${final} → error with Meta's status text, back to pending, no publish`, async (t) => {
    const out = captureConsole(t);
    const f = await igFixture(t, REEL);
    f.graph.opts.finalStatus = final;
    f.graph.opts.statusText = 'Error: 2207026 unsupported video format';
    await f.post(B);
    const row = f.row(B)!;
    assert.equal(row.state, 'pending');
    assert.equal(row.attempts, 1);
    assert.equal(row.error, `Instagram container ${final}: Error: 2207026 unsupported video format`);
    assert.equal(row.container_id, null);
    assert.equal(f.graph.publishCalls, 0);
    assert.equal(f.tunnels.stopped, f.tunnels.opened);
    assert.ok(!allOutput(f, out).includes(TOKEN));
  });
}

for (const kind of KINDS) {
  test(`${kind}: auth error 190 → the "paste a new token" text; the token is nowhere in the output`, async (t) => {
    const out = captureConsole(t);
    const f = await igFixture(t, REEL, kind);
    f.graph.opts.errors.push({
      match: /^POST .*\/media$/, times: 1,
      error: { code: 190, type: 'OAuthException', message: `Error validating access token ${f.token}` },
    });
    await f.post(B);
    assert.equal(f.row(B)!.error, AUTH_TEXT);
    assert.equal(f.row(B)!.state, 'pending');
    assert.equal(f.row(B)!.attempts, 0, 'an auth error is not an attempt');
    const text = allOutput(f, out);
    assert.match(text, /paste a new token in Accounts/);
    assert.ok(!text.includes(f.token));
  });

  test(`${kind}: rate limit → retryable error, back to pending; a token echoed by Meta is redacted`, async (t) => {
    const out = captureConsole(t);
    const f = await igFixture(t, REEL, kind);
    f.graph.opts.errors.push({
      match: /^POST .*\/media$/, times: 1,
      error: { code: 4, message: `Application request limit reached (access_token=${f.token}) for ${f.token}` },
    });
    await f.post(B);
    const row = f.row(B)!;
    assert.equal(row.state, 'pending');
    assert.equal(row.attempts, 0, 'a rate limit is not an attempt');
    assert.equal(igSecret(f.settings.paths.data, 'cooking')!.invalid_since ?? null, null, 'a rate limit does not mark the token');
    assert.match(row.error ?? '', /^Instagram rate limit \(4\): Application request limit reached \(access_token=\[token\]\) for \[token\]$/);
    assert.ok(!allOutput(f, out).includes(f.token));
    assert.equal(f.tunnels.stopped, f.tunnels.opened, 'tunnel stopped after a failed start');
  });
}

test('limit reached (content_publishing_limit) → post now refused, nothing created', async (t) => {
  const f = await igFixture(t, REEL);
  f.graph.opts.quotaUsage = 100;
  assert.equal((await f.post(B)).status, 'refused');
  assert.equal(f.graph.requests.filter((r) => r.method === 'POST').length, 0);
});

test('error mapping: 190 auth, rate codes retryable, transient retryable, others not', () => {
  const auth = toGraphError({ code: 190, message: 'x' });
  assert.ok(auth.auth && !auth.retryable && auth.message === AUTH_TEXT && auth.hold === 'auth');
  for (const code of [10, 200, 299, 3]) assert.equal(toGraphError({ code, message: 'm' }).hold, 'auth', String(code));
  for (const code of [4, 9, 17, 32, 341, 368, 613]) assert.equal(toGraphError({ code, message: 'm' }).hold, 'rate', String(code));
  // 102 (API session) = get a new token, like 190 (Graph API error handling guide).
  const session = toGraphError({ code: 102, message: 'Session key invalid' });
  assert.ok(session.auth && session.message === AUTH_TEXT && session.hold === 'auth');
  assert.match(toGraphError({ code: 3, message: 'Application does not have the capability' }).message, /^Instagram permission missing \(3\)/);
  // 100/33 (object missing or no permission) stays a counted error: it also answers for an unknown container.
  assert.equal(toGraphError({ code: 100, error_subcode: 33, message: 'Unsupported request' }).hold, null);
  assert.equal(toGraphError({ code: 1, message: 'm' }).hold, null);
  for (const code of [4, 9, 17, 32, 613]) assert.ok(toGraphError({ code, message: 'm' }).retryable, String(code));
  assert.ok(toGraphError({ code: 1, message: 'm' }).retryable);
  assert.ok(toGraphError({ code: 100, message: 'm', is_transient: true }).retryable);
  const bad = toGraphError({ code: 36003, error_subcode: 2207009, message: 'ratio', error_user_msg: 'The aspect ratio is not supported.' });
  assert.equal(bad.retryable, false);
  assert.equal(bad.message, 'Instagram error (36003/2207009): The aspect ratio is not supported.');
});

test('network error: GET retried once; POST never retried', async () => {
  let calls = 0;
  const failing = (async () => {
    calls++;
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  }) as typeof fetch;
  const g = new Graph({ token: TOKEN, base: 'http://127.0.0.1:9', fetch: failing, sleep: async () => undefined });
  await assert.rejects(g.get('me'), (e: unknown) => e instanceof GraphError && e.retryable && e.message === 'Instagram: network error (ECONNRESET)');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(g.post('1/media_publish', { creation_id: 'c1' }), GraphError);
  assert.equal(calls, 1);
});
