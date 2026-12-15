import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { cleanName, cleanStaging, STAGING_MAX_AGE_MS } from '../src/web/staging.ts';
import { fakeProbe, image, tempDir, video } from './helpers.ts';
import { start, type Running } from './web.helpers.ts';

const PROBE = { 'a.mp4': video(1080, 1920, 20), 'my_clip_.mp4': video(640, 360, 5), 'x.jpg': image(10, 10) };

async function batchOf(s: Running): Promise<string> {
  const res = await s.api('POST', '/api/uploads');
  assert.equal(res.status, 200);
  assert.match(res.json.batch, /^[0-9a-f]{32}$/);
  return res.json.batch;
}

async function put(s: Running, batch: string, name: string, body = 'x') {
  const res = await s.fetch(`/api/uploads/${batch}/${encodeURIComponent(name)}`, {
    method: 'PUT', headers: { Cookie: await s.login(), 'Content-Type': 'application/octet-stream' }, body,
  });
  return { status: res.status, json: await res.json() };
}

async function raw(s: Running, batch: string, path: string) {
  const res = await s.fetch(`/api/uploads/${batch}/${path}`, { method: 'PUT', headers: { Cookie: await s.login() }, body: 'x' });
  return { status: res.status, json: await res.json() };
}

test('cleanName keeps the last path part and removes Windows-forbidden characters', () => {
  assert.equal(cleanName('my:clip?.mp4'), 'my_clip_.mp4');
  assert.equal(cleanName('../../etc/a.mp4'), 'a.mp4');
  assert.equal(cleanName('..\\..\\a.mp4'), 'a.mp4');
  assert.equal(cleanName('  .hidden.jpg. '), 'hidden.jpg');
  assert.equal(cleanName('CON.mp4'), '_CON.mp4');
  assert.equal(cleanName('.mp4'), 'mp4');
  assert.equal(cleanName('יום בים.mp4'), 'יום בים.mp4');
});

test('upload streams to the staging folder and returns the probe result', async (t) => {
  const s = await start(t, fakeProbe(PROBE));
  const batch = await batchOf(s);
  const dir = join(s.home, 'data', 'uploads', batch);
  assert.ok(statSync(dir).isDirectory());

  const chunk = Buffer.alloc(256 * 1024, 7);
  const url = new URL(s.base);
  const cookie = await s.login();
  const done = new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({
      host: url.hostname, port: url.port, method: 'PUT', path: `/api/uploads/${batch}/a.mp4`,
      headers: { Cookie: cookie, Origin: s.base, 'Content-Type': 'application/octet-stream' },
    }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.write(chunk);
    const wait = (): void => {
      // The first chunk is on disk before the request ends: the server does not wait for the whole body.
      const part = join(dir, 'a.mp4.part');
      if (existsSync(part) && statSync(part).size > 0) {
        req.end(chunk);
        return;
      }
      setTimeout(wait, 10);
    };
    wait();
  });
  const res = await done;
  assert.equal(res.status, 200, res.body);
  assert.deepEqual(JSON.parse(res.body), { name: 'a.mp4', size: chunk.length * 2, kind: 'video', width: 1080, height: 1920, duration: 20 });
  assert.equal(statSync(join(dir, 'a.mp4')).size, chunk.length * 2);
  assert.equal(existsSync(join(dir, 'a.mp4.part')), false);

  const again = await put(s, batch, 'a.mp4');
  assert.equal(again.status, 400, 'a-2.mp4 is not in the fake probe table');
  assert.equal(again.json.code, 'badMedia');
  assert.deepEqual(readdirSync(dir).sort(), ['a.mp4']);
});

test('upload sanitizes names and blocks path traversal', async (t) => {
  const s = await start(t, fakeProbe(PROBE));
  const batch = await batchOf(s);
  const dir = join(s.home, 'data', 'uploads', batch);

  const odd = await put(s, batch, 'my:clip?.mp4');
  assert.equal(odd.status, 200);
  assert.equal(odd.json.name, 'my_clip_.mp4');

  for (const path of ['..%2F..%2Fx.jpg', '..%5C..%5Cx.jpg', '%2e%2e%2fx.jpg']) {
    const res = await raw(s, batch, path);
    assert.equal(res.status, 200, path);
    assert.equal(res.json.name, 'x.jpg');
    assert.ok(existsSync(join(dir, 'x.jpg')));
    const del = await s.api('DELETE', `/api/uploads/${batch}/x.jpg`);
    assert.equal(del.status, 200);
  }
  assert.equal(existsSync(join(s.home, 'data', 'x.jpg')), false);
  assert.equal(existsSync(join(s.home, 'x.jpg')), false);

  const bad = await s.fetch(`/api/uploads/..%2F..%2Fdata/a.mp4`, {
    method: 'PUT', headers: { Cookie: await s.login() }, body: 'x',
  });
  assert.equal(bad.status, 400);
  assert.equal((await s.api('DELETE', `/api/uploads/${batch}/..%2Fpassword.json`)).status, 400);
  assert.ok(existsSync(join(s.home, 'data', 'password.json')));
});

test('upload rejects other file types, too large files and unknown batches', async (t) => {
  const s = await start(t, fakeProbe(PROBE));
  const batch = await batchOf(s);
  const exe = await put(s, batch, 'run.exe');
  assert.equal(exe.status, 400);
  assert.equal(exe.json.code, 'badFileType');
  const readme = await put(s, batch, 'README.md');
  assert.equal(readme.json.code, 'badFileType');

  const url = new URL(s.base);
  const cookie = await s.login();
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({
      host: url.hostname, port: url.port, method: 'PUT', path: `/api/uploads/${batch}/big.mp4`,
      headers: { Cookie: cookie, Origin: s.base, 'Content-Length': String(11 * 1024 ** 3) },
    }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.write('x');
  });
  assert.equal(status, 413);
  assert.deepEqual(readdirSync(join(s.home, 'data', 'uploads', batch)), []);

  assert.equal((await put(s, 'f'.repeat(32), 'a.mp4')).status, 404);
  assert.equal((await put(s, 'nope', 'a.mp4')).status, 400);
});

test('staging folders older than 24 h are deleted at start', (t) => {
  const root = tempDir(t);
  const now = Date.now();
  const old = new Date(now - STAGING_MAX_AGE_MS - 60_000);
  for (const [name, when] of [['old', old], ['fresh', new Date(now)]] as const) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'a.mp4'), 'x');
    utimesSync(join(root, name, 'a.mp4'), when, when);
    utimesSync(join(root, name), when, when);
  }
  assert.deepEqual(cleanStaging(root, now), ['old']);
  assert.deepEqual(readdirSync(root), ['fresh']);
  assert.equal(readFileSync(join(root, 'fresh', 'a.mp4'), 'utf8'), 'x');
});

test('the server cleans staging when it starts', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'media-poster-web-'));
  const dir = join(home, 'data', 'uploads', 'a'.repeat(32));
  mkdirSync(dir, { recursive: true });
  const old = new Date(Date.now() - STAGING_MAX_AGE_MS - 60_000);
  utimesSync(dir, old, old);
  const { createWebServer } = await import('../src/web/server.ts');
  const web = createWebServer({ home });
  t.after(() => {
    web.ctx.store.close();
    rmSync(home, { recursive: true, force: true });
  });
  assert.equal(existsSync(dir), false);
});
