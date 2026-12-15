import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PASSWORD, rawGet, start } from './web.helpers.ts';

test('first visit sets a password, then login works', async (t) => {
  const s = await start(t);
  let res = await s.fetch('/');
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/setup');

  res = await s.fetch('/setup');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /action="\/setup"/);

  res = await s.fetch('/setup', { method: 'POST', body: new URLSearchParams({ password: 'short', confirm: 'short' }) });
  assert.equal(res.status, 400);
  assert.equal(s.web.ctx.auth.hasPassword, false);

  res = await s.fetch('/setup', { method: 'POST', body: new URLSearchParams({ password: PASSWORD, confirm: PASSWORD }) });
  assert.equal(res.status, 303);
  assert.match(res.headers.get('set-cookie') ?? '', /mp_session=.*HttpOnly.*SameSite=Strict/);

  const stored = readFileSync(join(s.home, 'data', 'password.json'), 'utf8');
  assert.ok(!stored.includes(PASSWORD));
  assert.match(stored, /"hash":"[0-9a-f]{128}"/);

  res = await s.fetch('/setup', { method: 'POST', body: new URLSearchParams({ password: 'another one', confirm: 'another one' }) });
  assert.equal(res.status, 403);
});

test('wrong password 401, right password cookie, API needs the cookie', async (t) => {
  const s = await start(t);
  s.web.ctx.auth.setPassword(PASSWORD);

  let res = await s.fetch('/login', { method: 'POST', body: new URLSearchParams({ password: 'wrong password' }) });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('set-cookie'), null);

  res = await s.fetch('/api/library');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'login');

  const cookie = await s.login();
  assert.match(cookie, /^mp_session=\d+\.[0-9a-f]{64}$/);
  res = await s.fetch('/api/library', { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);

  res = await s.fetch('/api/library', { headers: { Cookie: 'mp_session=9999999999999.' + '0'.repeat(64) } });
  assert.equal(res.status, 401);

  res = await s.fetch('/logout', { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(res.status, 303);
  assert.match(res.headers.get('set-cookie') ?? '', /Max-Age=0/);
});

test('bad Host header is rejected', async (t) => {
  const s = await start(t);
  const port = new URL(s.base).port;
  assert.equal(await rawGet(s.base, '/login', 'evil.example'), 403);
  assert.equal(await rawGet(s.base, '/login', `127.0.0.1:${Number(port) + 1}`), 403);
  assert.equal(await rawGet(s.base, '/login', `localhost:${port}`), 303);
});

test('cross-origin POST is rejected', async (t) => {
  const s = await start(t);
  const cookie = await s.login();
  const res = await s.fetch('/api/profiles', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json', Origin: 'http://evil.example' },
    body: JSON.stringify({ id: 'x' }),
  });
  assert.equal(res.status, 403);
  assert.equal(existsSync(join(s.media, 'x')), false);
});

test('real server serves the login page and the app', async (t) => {
  const s = await start(t);
  s.web.ctx.auth.setPassword(PASSWORD);
  const res = await fetch(`${s.base}/`);
  assert.equal(res.status, 200);
  assert.equal(new URL(res.url).pathname, '/login');
  const html = await res.text();
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.match(html, /<form class="card" method="post" action="\/login">/);
  assert.match(html, /type="password"/);
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);

  const cookie = await s.login();
  const app = await s.fetch('/', { headers: { Cookie: cookie } });
  assert.match(await app.text(), /src="\/app\/app.ts"/);
  const js = await s.fetch('/app/app.ts', { headers: { Cookie: cookie } });
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type') ?? '', /javascript/);
  assert.doesNotMatch(await js.text(), /: HTMLElement/);
  assert.equal((await s.fetch('/app/../server.ts', { headers: { Cookie: cookie } })).status, 404);
});

test('Referrer-Policy same-origin on every response; Origin check on POST', async (t) => {
  const s = await start(t);
  const policy = (r: Response) => r.headers.get('referrer-policy');
  const form = (o: Record<string, string>) => new URLSearchParams(o);

  for (const origin of ['null', 'http://evil.example']) {
    const bad = await s.fetch('/setup', { method: 'POST', headers: { Origin: origin }, body: form({ password: PASSWORD, confirm: PASSWORD }) });
    assert.equal(bad.status, 403, origin);
    assert.equal(policy(bad), 'same-origin');
  }
  assert.equal(s.web.ctx.auth.hasPassword, false);

  const responses: Response[] = [await s.fetch('/'), await s.fetch('/setup'), await s.fetch('/api/library')];
  const setup = await s.fetch('/setup', { method: 'POST', headers: { Origin: s.base }, body: form({ password: PASSWORD, confirm: PASSWORD }) });
  assert.equal(setup.status, 303);
  responses.push(setup);

  const login = await s.fetch('/login', { method: 'POST', headers: { Origin: s.base }, body: form({ password: PASSWORD }) });
  assert.equal(login.status, 303);
  assert.ok(login.headers.get('set-cookie'));
  responses.push(login);

  for (const origin of ['null', 'http://evil.example']) {
    const bad = await s.fetch('/login', { method: 'POST', headers: { Origin: origin }, body: form({ password: PASSWORD }) });
    assert.equal(bad.status, 403, origin);
    assert.equal(bad.headers.get('set-cookie'), null);
    responses.push(bad);
  }

  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  responses.push(await s.fetch('/login'));
  responses.push(await s.fetch('/', { headers: { Cookie: cookie } }));
  responses.push(await s.fetch('/api/library', { headers: { Cookie: cookie } }));
  responses.push(await s.fetch('/api/nope', { headers: { Cookie: cookie } }));
  responses.push(await s.fetch('/nope', { headers: { Cookie: cookie } }));
  for (const r of responses) assert.equal(policy(r), 'same-origin', r.url);
});
