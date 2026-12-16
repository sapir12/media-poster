import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { igSecret, secretsPath, setIgInvalid } from '../src/config/secrets.ts';
import type { GraphBases } from '../src/platforms/graph.ts';
import { startFakeGraph, type FakeAccount } from './fakeGraph.ts';
import { BUSINESS, NOWHERE, OTHER, SU_TOKEN, TOKEN, USER } from './instagram.helpers.ts';
import { start } from './web.helpers.ts';

// Two local fakes: graph.instagram.com (Instagram login token) and graph.facebook.com (system-user token).
async function setup(t: { after: (fn: () => Promise<void>) => void }, accounts?: FakeAccount[], bases?: (ig: string, fb: string) => GraphBases) {
  const now = () => new Date();
  const graph = await startFakeGraph({ token: TOKEN, userId: USER, username: 'cook', now });
  const fb = await startFakeGraph({
    token: SU_TOKEN, userId: USER, username: 'cook', now, host: 'facebook', accounts, clientBusinessId: BUSINESS,
  });
  t.after(() => graph.close());
  t.after(() => fb.close());
  const w = await start(t, undefined, undefined, bases ? bases(graph.url, fb.url) : { instagram: graph.url, unified: fb.url });
  assert.equal((await w.api('POST', '/api/profiles', { id: 'cooking' })).status, 200);
  const data = join(w.home, 'data');
  return { graph, fb, w, data };
}

async function noTokenAnywhere(w: Awaited<ReturnType<typeof setup>>['w'], token: string): Promise<void> {
  for (const path of ['/api/accounts/instagram', '/api/profiles', '/api/events', '/api/queue']) {
    const res = await w.fetch(path, { headers: { Cookie: await w.login() } });
    const text = await res.text();
    assert.equal(res.status, 200, path);
    assert.ok(!text.includes(token), path);
  }
}

test('Instagram login token → graph.instagram.com /me → secrets.json and profile.yaml; the token never comes back', async (t) => {
  const { graph, fb, w, data } = await setup(t);
  const put = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: `  ${TOKEN}\n` });
  assert.equal(put.status, 200);
  assert.deepEqual({ ...put.json, savedAt: null }, {
    profile: 'cooking', connected: true, username: 'cook', userId: USER, tokenTail: `…${TOKEN.slice(-4)}`,
    kind: 'instagram', host: 'graph.instagram.com', clientBusinessId: '', invalidSince: null, savedAt: null, expiresAt: null,
  });
  assert.equal(graph.requests[0].path, '/v27.0/me');
  assert.equal(graph.requests[0].params.fields, 'user_id,username');
  assert.equal(fb.requests.length, 0, 'an IG… token goes to graph.instagram.com first');
  const s = igSecret(data, 'cooking')!;
  assert.deepEqual([s.token, s.kind, s.host, s.user_id, s.client_business_id], [TOKEN, 'instagram', 'graph.instagram.com', USER, undefined]);
  assert.match(readFileSync(join(w.media, 'cooking', 'profile.yaml'), 'utf8'), new RegExp(`account: "?${USER}"?`));
  await noTokenAnywhere(w, TOKEN);
  assert.equal((await w.api('GET', '/api/accounts/instagram')).json[0].connected, true);

  const test1 = await w.api('POST', '/api/profiles/cooking/instagram/test');
  assert.deepEqual(test1.json, { used: 3, total: 100 });
  assert.equal(graph.requests.at(-1)!.path, `/v27.0/${USER}/content_publishing_limit`);
  assert.equal(fb.requests.length, 0);
});

test('Unified login token (EAA…) → graph.facebook.com: business ID + the one shared account saved; Test uses graph.facebook.com', async (t) => {
  const { graph, fb, w, data } = await setup(t);
  const put = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual({ ...put.json, savedAt: null }, {
    profile: 'cooking', connected: true, username: 'cook', userId: USER, tokenTail: `…${SU_TOKEN.slice(-4)}`,
    kind: 'unified', host: 'graph.facebook.com', clientBusinessId: BUSINESS, invalidSince: null, savedAt: null, expiresAt: null,
  });
  assert.deepEqual(fb.requests.map((r) => [r.method, r.path, r.params.fields]), [
    ['GET', '/v27.0/me', 'client_business_id'],
    ['GET', '/v27.0/me/assigned_instagram_accounts', 'id,username'],
  ]);
  for (const r of fb.requests) assert.equal(r.auth, `Bearer ${SU_TOKEN}`);
  assert.equal(graph.requests.length, 0, 'graph.instagram.com is not asked');
  const s = igSecret(data, 'cooking')!;
  assert.deepEqual([s.kind, s.host, s.user_id, s.username, s.client_business_id, s.expires_at], ['unified', 'graph.facebook.com', USER, 'cook', BUSINESS, null]);
  assert.match(readFileSync(join(w.media, 'cooking', 'profile.yaml'), 'utf8'), new RegExp(`account: "?${USER}"?`));
  await noTokenAnywhere(w, SU_TOKEN);

  assert.deepEqual((await w.api('POST', '/api/profiles/cooking/instagram/test')).json, { used: 3, total: 100 });
  assert.equal(fb.requests.at(-1)!.path, `/v27.0/${USER}/content_publishing_limit`);
  assert.equal(graph.requests.length, 0);
});

test('several shared accounts (2 pages) → pick list, nothing saved; then the picked account is saved; another account refused', async (t) => {
  const accounts = [{ id: OTHER, username: 'travel' }, { id: USER, username: 'cook' }, { id: '17841400000000555', username: 'third' }];
  const { fb, w, data } = await setup(t, accounts);
  fb.opts.pageSize = 2;
  const first = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN });
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { pick: accounts });
  assert.ok(!JSON.stringify(first.json).includes(SU_TOKEN));
  assert.equal(igSecret(data, 'cooking'), null, 'nothing saved before the pick');
  assert.deepEqual(fb.requests.filter((r) => r.path.endsWith('assigned_instagram_accounts')).map((r) => r.params.after ?? ''), ['', '2']);

  const picked = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN, account: USER });
  assert.equal(picked.status, 200);
  assert.deepEqual([picked.json.userId, picked.json.username, picked.json.kind], [USER, 'cook', 'unified']);
  assert.equal(igSecret(data, 'cooking')!.user_id, USER);

  const wrong = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN, account: '17841400000000777' });
  assert.deepEqual([wrong.status, wrong.json.code, wrong.json.field], [400, 'igAccount', 'account']);
  assert.equal((await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN, account: '../x' })).json.code, 'igAccount');
  assert.equal(igSecret(data, 'cooking')!.user_id, USER, 'the saved account stays');
});

test('detection falls back on 190: a token without a known prefix that only graph.instagram.com knows → instagram kind', async (t) => {
  const { graph, fb, w, data } = await setup(t);
  const plain = 'plainTOKEN0123456789abcdefSECRET';
  graph.tokens.add(plain);
  const put = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: plain });
  assert.equal(put.status, 200);
  assert.equal(put.json.kind, 'instagram');
  assert.deepEqual(fb.requests.map((r) => r.path), ['/v27.0/me'], 'graph.facebook.com first, refused with 190');
  assert.equal(igSecret(data, 'cooking')!.kind, 'instagram');
});

test('refused tokens: invalid on both hosts → igAuth; Facebook user token → igKind; no shared account → igNoAccount; missing permission → igAuth', async (t) => {
  const { graph, fb, w, data } = await setup(t);
  const put = (token: string) => w.api('PUT', '/api/profiles/cooking/instagram/token', { token });

  const wrong = 'EAAwrongTOKEN0123456789abcdefWRONG';
  const r1 = await put(wrong);
  assert.deepEqual([r1.status, r1.json.code], [400, 'igAuth']);
  assert.ok(!JSON.stringify(r1.json).includes(wrong));
  assert.deepEqual([fb.requests.length, graph.requests.length], [1, 1], 'both hosts asked once');

  fb.opts.errors.push({
    match: /^GET \/v27\.0\/me$/, times: 1,
    error: { code: 100, type: 'OAuthException', message: '(#100) Tried accessing nonexisting field (client_business_id) on node type (User)' },
  });
  const r2 = await put(SU_TOKEN);
  assert.deepEqual([r2.status, r2.json.code], [400, 'igKind']);

  fb.accounts = [];
  const r3 = await put(SU_TOKEN);
  assert.deepEqual([r3.status, r3.json.code], [400, 'igNoAccount']);

  fb.accounts = [{ id: USER, username: 'cook' }];
  fb.opts.errors.push({ match: /assigned_instagram_accounts$/, times: 1, error: { code: 10, message: '(#10) Application does not have permission for this action' } });
  const r4 = await put(SU_TOKEN);
  assert.deepEqual([r4.status, r4.json.code], [400, 'igAuth']);
  assert.match(r4.json.error, /^Instagram permission missing \(10\)/);

  assert.equal(igSecret(data, 'cooking'), null);
  assert.equal((await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: 'short' })).json.code, 'badToken');
  assert.equal((await w.api('POST', '/api/profiles/cooking/instagram/test')).json.code, 'noToken');
  assert.equal((await w.api('PUT', '/api/profiles/nobody/instagram/token', { token: TOKEN })).status, 404);
});

test('graph.facebook.com unreachable → 502; graph.instagram.com is not tried with a Unified token', async (t) => {
  const { graph, w, data } = await setup(t, undefined, (ig) => ({ instagram: ig, unified: NOWHERE }));
  const r = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: SU_TOKEN });
  assert.deepEqual([r.status, r.json.code], [502, 'instagram']);
  assert.match(r.json.error, /^Instagram: network error/);
  assert.equal(graph.requests.length, 0);
  assert.equal(igSecret(data, 'cooking'), null);
});

test('disconnect removes the token', async (t) => {
  const { w, data } = await setup(t);
  await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: TOKEN });
  const del = await w.api('DELETE', '/api/profiles/cooking/instagram/token');
  assert.equal(del.status, 200);
  assert.equal(del.json.connected, false);
  assert.equal(del.json.kind, null);
  assert.equal(igSecret(data, 'cooking'), null);
  assert.ok(existsSync(secretsPath(data)));
  assert.ok(!readFileSync(secretsPath(data), 'utf8').includes(TOKEN));
  const events = (await w.api('GET', '/api/events')).json.map((e: { message: string }) => e.message);
  assert.ok(events.includes('token removed'));
  assert.ok(events.includes('token saved for @cook'));
});

test('an invalid mark shows in Accounts; a good Test connection or a new token clears it (both kinds)', async (t) => {
  const { w, data } = await setup(t);
  for (const token of [TOKEN, SU_TOKEN]) {
    await w.api('PUT', '/api/profiles/cooking/instagram/token', { token });
    setIgInvalid(data, 'cooking', new Date());
    assert.ok((await w.api('GET', '/api/accounts/instagram')).json[0].invalidSince);
    assert.equal((await w.api('POST', '/api/profiles/cooking/instagram/test')).status, 200);
    assert.equal((await w.api('GET', '/api/accounts/instagram')).json[0].invalidSince, null);
    setIgInvalid(data, 'cooking', new Date());
    await w.api('PUT', '/api/profiles/cooking/instagram/token', { token });
    assert.equal(igSecret(data, 'cooking')!.invalid_since ?? null, null);
  }
});
