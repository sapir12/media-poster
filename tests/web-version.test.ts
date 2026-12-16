import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appVersion } from '../src/config/version.ts';
import { start } from './web.helpers.ts';

interface FakeGithub {
  base: string;
  calls: string[];
  answer: { status: number; body: unknown };
}

async function fakeGithub(t: { after: (fn: () => Promise<void>) => void }): Promise<FakeGithub> {
  const fake: FakeGithub = { base: '', calls: [], answer: { status: 404, body: { message: 'Not Found' } } };
  const server: Server = createServer((req, res) => {
    fake.calls.push(`${req.method} ${req.url} ${req.headers['user-agent']}`);
    res.writeHead(fake.answer.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(fake.answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  fake.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

test('newer release: shown with its link; asked once a day, cached in data/', async (t) => {
  const gh = await fakeGithub(t);
  gh.answer = { status: 200, body: { tag_name: 'v99.0.0', html_url: 'https://github.com/sapir12/media-poster/releases/tag/v99.0.0' } };
  const s = await start(t, undefined, undefined, undefined, { githubBase: gh.base });
  let now = Date.parse('2026-12-16T10:00:00Z');
  s.web.ctx.now = () => new Date(now);

  let r = await s.api('GET', '/api/version');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, {
    current: appVersion(), latest: 'v99.0.0', newer: true, url: 'https://github.com/sapir12/media-poster/releases/tag/v99.0.0',
  });
  assert.deepEqual(gh.calls, ['GET /repos/sapir12/media-poster/releases/latest media-poster']);
  assert.ok(existsSync(join(s.home, 'data', 'version-check.json')));

  now += 23 * 3_600_000;
  r = await s.api('GET', '/api/version');
  assert.equal(r.json.latest, 'v99.0.0');
  assert.equal(gh.calls.length, 1);

  now += 2 * 3_600_000;
  gh.answer = { status: 200, body: { tag_name: `v${appVersion()}`, html_url: 'https://github.com/x' } };
  r = await s.api('GET', '/api/version');
  assert.equal(gh.calls.length, 2);
  assert.deepEqual(r.json, { current: appVersion(), latest: `v${appVersion()}`, newer: false, url: null });
});

test('no release yet (404): nothing to show, cached', async (t) => {
  const gh = await fakeGithub(t);
  const s = await start(t, undefined, undefined, undefined, { githubBase: gh.base });
  const r = await s.api('GET', '/api/version');
  assert.deepEqual(r.json, { current: appVersion(), latest: null, newer: false, url: null });
  assert.match(readFileSync(join(s.home, 'data', 'version-check.json'), 'utf8'), /"latest":null/);
  await s.api('GET', '/api/version');
  assert.equal(gh.calls.length, 1);
});

test('offline or GitHub error: no error, old answer kept, retried after an hour', async (t) => {
  const gh = await fakeGithub(t);
  gh.answer = { status: 200, body: { tag_name: 'v99.0.0', html_url: 'https://github.com/r' } };
  const s = await start(t, undefined, undefined, undefined, { githubBase: gh.base });
  let now = Date.parse('2026-12-16T10:00:00Z');
  s.web.ctx.now = () => new Date(now);
  await s.api('GET', '/api/version');

  now += 25 * 3_600_000;
  gh.answer = { status: 503, body: {} };
  let r = await s.api('GET', '/api/version');
  assert.equal(r.status, 200);
  assert.equal(r.json.latest, 'v99.0.0');
  assert.equal(gh.calls.length, 2);
  await s.api('GET', '/api/version');
  assert.equal(gh.calls.length, 2, 'no new call within the hour');

  // Nothing listens on this address: a network error.
  s.web.ctx.githubBase = 'http://127.0.0.1:9';
  now += 2 * 3_600_000;
  r = await s.api('GET', '/api/version');
  assert.equal(r.status, 200);
  assert.equal(r.json.newer, true);
});
