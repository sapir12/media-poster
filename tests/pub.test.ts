import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import { createExposer } from '../src/pub/expose.ts';
import { parseRange, PubServer } from '../src/pub/server.ts';
import { tempDir, write } from './helpers.ts';

interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

// Raw request: the path goes out byte for byte (fetch would normalize "..").
function raw(port: number, path: string, method = 'GET', headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString('latin1'); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function setup(t: Parameters<typeof tempDir>[0] & { after: (fn: () => Promise<void> | void) => void }, now?: () => number) {
  const dir = tempDir(t);
  const file = join(dir, 'a.ig.mp4');
  write(file, '0123456789');
  write(join(dir, 'secret.txt'), 'secret');
  const pub = new PubServer({ now });
  const port = await pub.listen(0);
  t.after(() => pub.close());
  return { dir, file, pub, port, entry: pub.add(file) };
}

test('registered file: GET, HEAD and Range; correct type and length', async (t) => {
  const { port, entry, pub } = await setup(t);
  assert.equal(pub.address()!.address, '127.0.0.1');
  assert.match(entry.path, /^\/pub\/[0-9a-f]{64}\/a\.ig\.mp4$/);
  const full = await raw(port, entry.path);
  assert.equal(full.status, 200);
  assert.equal(full.body, '0123456789');
  assert.equal(full.headers['content-type'], 'video/mp4');
  assert.equal(full.headers['content-length'], '10');
  assert.equal(full.headers['accept-ranges'], 'bytes');
  const part = await raw(port, entry.path, 'GET', { Range: 'bytes=2-5' });
  assert.equal(part.status, 206);
  assert.equal(part.body, '2345');
  assert.equal(part.headers['content-range'], 'bytes 2-5/10');
  assert.equal(part.headers['content-length'], '4');
  assert.equal((await raw(port, entry.path, 'GET', { Range: 'bytes=-3' })).body, '789');
  assert.equal((await raw(port, entry.path, 'GET', { Range: 'bytes=7-' })).body, '789');
  const bad = await raw(port, entry.path, 'GET', { Range: 'bytes=20-30' });
  assert.equal(bad.status, 416);
  assert.equal(bad.headers['content-range'], 'bytes */10');
  const head = await raw(port, entry.path, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-length'], '10');
  assert.equal(head.body, '');
});

test('unknown token, other names, other methods, health', async (t) => {
  const { port, entry } = await setup(t);
  const other = `/pub/${'0'.repeat(64)}/a.ig.mp4`;
  for (const path of [other, `/pub/${entry.token}/b.mp4`, `/pub/${entry.token}`, `/pub/${entry.token}/`, '/pub/', '/', '/api/meta']) {
    const r = await raw(port, path);
    assert.equal(r.status, 404, path);
    assert.equal(r.body, '', path);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const r = await raw(port, entry.path, method);
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.allow, 'GET, HEAD');
    assert.equal(r.body, '');
  }
  assert.equal((await raw(port, '/pub/health')).status, 204);
});

test('".." and encoded traversal never reach another file', async (t) => {
  const { port, entry } = await setup(t);
  const tok = entry.token;
  const paths = [
    `/pub/${tok}/../secret.txt`, `/pub/${tok}/..%2fsecret.txt`, `/pub/${tok}/..%5csecret.txt`, `/pub/${tok}/%2e%2e%2fsecret.txt`,
    `/pub/${tok}/a.ig.mp4/../../secret.txt`, `/pub/../${tok}/a.ig.mp4`, `/pub/${tok}/a.ig.mp4%00`, `/pub/${tok}/a.ig.mp4/`,
    `/pub/${tok}/A.IG.MP4`, `/pub/${tok.toUpperCase()}/a.ig.mp4`, `/pub/${tok}//a.ig.mp4`, `/pub/${tok}/%61.ig.mp4`,
  ];
  for (const path of paths) {
    const r = await raw(port, path);
    assert.equal(r.status, 404, path);
    assert.ok(!r.body.includes('secret'), path);
  }
  assert.equal((await raw(port, `${entry.path}?x=1`)).status, 200, 'a query string does not change the match');
});

test('expired entry → 404; removing the last entry calls onEmpty', async (t) => {
  const clock = { t: 1_000 };
  const { port, entry, pub } = await setup(t, () => clock.t);
  let empty = 0;
  pub.onEmpty = () => { empty++; };
  assert.equal((await raw(port, entry.path)).status, 200);
  clock.t += 2 * 3_600_000;
  assert.equal((await raw(port, entry.path)).status, 404);
  assert.equal(pub.size, 0);
  assert.equal(empty, 1);
});

test('parseRange', () => {
  assert.deepEqual(parseRange('bytes=0-0', 5), { start: 0, end: 0 });
  assert.deepEqual(parseRange('bytes=3-99', 5), { start: 3, end: 4 });
  assert.equal(parseRange('bytes=0-1,3-4', 5), null);
  assert.equal(parseRange('bytes=-0', 5), 'bad');
  assert.equal(parseRange('bytes=4-2', 5), 'bad');
  assert.equal(parseRange('items=0-1', 5), 'bad');
  assert.equal(parseRange(undefined, 5), null);
});

test('exposer: starts /pub and the tunnel on demand, stops both when the last entry is released', async (t) => {
  const dir = tempDir(t);
  write(join(dir, 'x.jpg'), 'jpeg');
  let opened = 0;
  let stopped = 0;
  const exposer = createExposer({
    port: 0,
    openTunnel: async (port) => {
      opened++;
      return { url: `http://127.0.0.1:${port}/`, stop: async () => { stopped++; } };
    },
  });
  t.after(() => exposer.close());
  const one = await exposer.expose([join(dir, 'x.jpg')]);
  const two = await exposer.expose([join(dir, 'x.jpg')]);
  assert.equal(opened, 1, 'one tunnel for both');
  const res = await fetch(one.urls[0]);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(await res.text(), 'jpeg');
  await one.release();
  assert.equal(stopped, 0);
  assert.equal((await fetch(one.urls[0])).status, 404);
  await two.release();
  assert.equal(stopped, 1);
  await assert.rejects(fetch(two.urls[0]), 'the /pub port is closed');
});

test('exposer: a tunnel that fails leaves nothing running', async (t) => {
  const dir = tempDir(t);
  write(join(dir, 'x.jpg'), 'jpeg');
  const exposer = createExposer({ port: 0, openTunnel: async () => { throw new Error('tunnel did not start'); } });
  t.after(() => exposer.close());
  await assert.rejects(exposer.expose([join(dir, 'x.jpg')]), /tunnel did not start/);
});
