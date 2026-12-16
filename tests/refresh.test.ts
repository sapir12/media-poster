import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSecrets, writeSecrets, type IgSecret } from '../src/config/secrets.ts';
import { refreshTokens, UNIFIED_SKIP } from '../src/platforms/refresh.ts';
import { open } from '../src/store/store.ts';
import { startFakeGraph } from './fakeGraph.ts';
import { tempDir } from './helpers.ts';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-15T10:00:00Z');
const secret = (token: string, ageMs: number): IgSecret =>
  ({ token, user_id: '1', username: 'u', saved_at: new Date(NOW - ageMs).toISOString(), expires_at: null });

test('refreshes only tokens ≥ 24 h old; one failure does not stop the others; no token text in the output', async (t) => {
  const data = tempDir(t);
  const [bad, old, young] = ['IGAAbadTOKEN-aaaaaaaaaaaa', 'IGAAoldTOKEN-bbbbbbbbbbbb', 'IGAAyoungTOKEN-cccccccccc'];
  const graph = await startFakeGraph({ token: old, userId: '1', username: 'u', now: () => new Date(NOW) });
  t.after(() => graph.close());
  graph.tokens.add(bad).add(young);
  graph.opts.refreshFail.add(bad);
  writeSecrets(data, {
    version: 1,
    profiles: {
      alpha: { instagram: secret(bad, 48 * HOUR) },
      beta: { instagram: secret(old, 24 * HOUR) },
      gamma: { instagram: secret(young, 23 * HOUR) },
      delta: {},
    },
  });
  const store = open(':memory:');
  t.after(() => store.close());
  const lines: string[] = [];
  const results = await refreshTokens({ dataDir: data, graphBases: { instagram: graph.url, unified: 'http://127.0.0.1:9' }, now: () => new Date(NOW), print: (l) => lines.push(l), store });

  assert.deepEqual(results.map((r) => [r.profile, r.result]), [['alpha', 'failed'], ['beta', 'refreshed'], ['gamma', 'young']]);
  const after = readSecrets(data).profiles;
  assert.equal(after.alpha.instagram!.token, bad);
  assert.notEqual(after.beta.instagram!.token, old);
  assert.equal(after.beta.instagram!.saved_at, new Date(NOW).toISOString());
  assert.equal(after.beta.instagram!.expires_at, new Date(NOW + 5_184_000_000).toISOString());
  assert.equal(after.gamma.instagram!.token, young);
  assert.equal(graph.requests.length, 2, 'the young token is not sent');
  for (const r of graph.requests) assert.equal(r.params.grant_type, 'ig_refresh_token');

  const events = store.listEvents().map((e) => e.message);
  assert.match(events[0], /^token refresh failed: Instagram token invalid or expired/);
  assert.equal(events[1], `token refreshed; expires ${new Date(NOW + 5_184_000_000).toISOString()}`);
  const text = [...lines, ...events].join('\n');
  for (const tok of [bad, old, young, after.beta.instagram!.token]) assert.ok(!text.includes(tok), tok);
});

test('Unified login tokens are skipped: no request to either host, no event, token unchanged', async (t) => {
  const data = tempDir(t);
  const su = 'EAAsystemUSERtoken0123456789abcdef';
  const fb = await startFakeGraph({ token: su, userId: '1', username: 'u', now: () => new Date(NOW), host: 'facebook' });
  const ig = await startFakeGraph({ token: 'IGAAunusedTOKEN-dddddddddd', userId: '1', username: 'u', now: () => new Date(NOW) });
  t.after(() => fb.close());
  t.after(() => ig.close());
  const old: IgSecret = { ...secret(su, 30 * 24 * HOUR), kind: 'unified', host: 'graph.facebook.com', client_business_id: '42' };
  writeSecrets(data, { version: 1, profiles: { zeta: { instagram: old } } });
  const store = open(':memory:');
  t.after(() => store.close());
  const lines: string[] = [];
  const results = await refreshTokens({
    dataDir: data, graphBases: { instagram: ig.url, unified: fb.url }, now: () => new Date(NOW), print: (l) => lines.push(l), store,
  });
  assert.deepEqual(results.map((r) => [r.profile, r.result, r.message]), [['zeta', 'unified', UNIFIED_SKIP]]);
  assert.deepEqual([fb.requests.length, ig.requests.length], [0, 0]);
  assert.deepEqual(readSecrets(data).profiles.zeta.instagram, old);
  assert.equal(store.listEvents().length, 0);
  assert.deepEqual(lines, [`zeta  instagram  ${UNIFIED_SKIP}`]);
});
