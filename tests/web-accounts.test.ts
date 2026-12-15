import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { igSecret, secretsPath, setIgInvalid } from '../src/config/secrets.ts';
import { startFakeGraph } from './fakeGraph.ts';
import { TOKEN, USER } from './instagram.helpers.ts';
import { start } from './web.helpers.ts';

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const graph = await startFakeGraph({ token: TOKEN, userId: USER, username: 'cook', now: () => new Date() });
  t.after(() => graph.close());
  const w = await start(t, undefined, undefined, graph.url);
  assert.equal((await w.api('POST', '/api/profiles', { id: 'cooking' })).status, 200);
  const data = join(w.home, 'data');
  return { graph, w, data };
}

test('paste token → /me → secrets.json and profile.yaml; the token never comes back', async (t) => {
  const { graph, w, data } = await setup(t);
  const put = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: `  ${TOKEN}\n` });
  assert.equal(put.status, 200);
  assert.deepEqual({ ...put.json, savedAt: null }, {
    profile: 'cooking', connected: true, username: 'cook', userId: USER, tokenTail: `…${TOKEN.slice(-4)}`, invalidSince: null, savedAt: null, expiresAt: null,
  });
  assert.equal(graph.requests[0].path, '/v27.0/me');
  assert.equal(graph.requests[0].params.fields, 'user_id,username');
  const s = igSecret(data, 'cooking')!;
  assert.equal(s.token, TOKEN);
  assert.equal(s.user_id, USER);
  assert.match(readFileSync(join(w.media, 'cooking', 'profile.yaml'), 'utf8'), new RegExp(`account: "?${USER}"?`));

  for (const path of ['/api/accounts/instagram', '/api/profiles', '/api/events', '/api/queue']) {
    const res = await w.fetch(path, { headers: { Cookie: await w.login() } });
    const text = await res.text();
    assert.equal(res.status, 200, path);
    assert.ok(!text.includes(TOKEN), path);
  }
  const list = await w.api('GET', '/api/accounts/instagram');
  assert.equal(list.json[0].connected, true);

  const test1 = await w.api('POST', '/api/profiles/cooking/instagram/test');
  assert.deepEqual(test1.json, { used: 3, total: 100 });
  assert.equal(graph.requests.at(-1)!.path, `/v27.0/${USER}/content_publishing_limit`);
});

test('a wrong token → 400 igAuth; nothing saved; the token is not echoed', async (t) => {
  const { w, data } = await setup(t);
  const wrong = 'IGAAwrongTOKEN0123456789abcdef';
  const res = await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: wrong });
  assert.equal(res.status, 400);
  assert.equal(res.json.code, 'igAuth');
  assert.ok(!JSON.stringify(res.json).includes(wrong));
  assert.equal(igSecret(data, 'cooking'), null);
  assert.equal((await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: 'short' })).json.code, 'badToken');
  assert.equal((await w.api('POST', '/api/profiles/cooking/instagram/test')).json.code, 'noToken');
  assert.equal((await w.api('PUT', '/api/profiles/nobody/instagram/token', { token: TOKEN })).status, 404);
});

test('disconnect removes the token', async (t) => {
  const { w, data } = await setup(t);
  await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: TOKEN });
  const del = await w.api('DELETE', '/api/profiles/cooking/instagram/token');
  assert.equal(del.status, 200);
  assert.equal(del.json.connected, false);
  assert.equal(igSecret(data, 'cooking'), null);
  assert.ok(existsSync(secretsPath(data)));
  assert.ok(!readFileSync(secretsPath(data), 'utf8').includes(TOKEN));
  const events = (await w.api('GET', '/api/events')).json.map((e: { message: string }) => e.message);
  assert.ok(events.includes('token removed'));
  assert.ok(events.includes('token saved for @cook'));
});

test('an invalid mark shows in Accounts; a good Test connection or a new token clears it', async (t) => {
  const { w, data } = await setup(t);
  await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: TOKEN });
  setIgInvalid(data, 'cooking', new Date());
  assert.ok((await w.api('GET', '/api/accounts/instagram')).json[0].invalidSince);
  assert.equal((await w.api('POST', '/api/profiles/cooking/instagram/test')).status, 200);
  assert.equal((await w.api('GET', '/api/accounts/instagram')).json[0].invalidSince, null);
  setIgInvalid(data, 'cooking', new Date());
  await w.api('PUT', '/api/profiles/cooking/instagram/token', { token: TOKEN });
  assert.equal(igSecret(data, 'cooking')!.invalid_since ?? null, null);
});
