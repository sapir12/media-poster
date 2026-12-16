import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettings } from '../src/config/settings.ts';
import { alive as isAlive, killOrphanTunnel, tunnelPidPath, writeTunnelPid } from '../src/pub/orphan.ts';
import { PubServer } from '../src/pub/server.ts';
import { findCloudflared, NO_START, NOT_FOUND, startQuickTunnel, tunnelOpener, TunnelError } from '../src/pub/tunnel.ts';
import { holdOf } from '../src/platforms/platform.ts';
import { tempDir, write } from './helpers.ts';

// Stand-in for cloudflared: writes its PID and arguments, prints a quick-tunnel URL (split over two writes) and
// then "Registered tunnel connection", unless told not to.
const FAKE = `
const { writeFileSync } = require('node:fs');
writeFileSync(process.env.FAKE_OUT, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
if (process.env.FAKE_SILENT !== '1') {
  setTimeout(() => process.stderr.write('INF |  https://quiet-river-', 'utf8'), 50);
  setTimeout(() => process.stderr.write('1234.trycloudflare.com  |\\n', 'utf8'), 80);
  if (process.env.FAKE_REGISTER !== '0') {
    setTimeout(() => process.stderr.write('INF Registered tunnel connection connIndex=0 location=tlv01 protocol=quic\\n', 'utf8'), 150);
  }
}
setInterval(() => {}, 1000);
`;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function fakeCloudflared(t: Parameters<typeof tempDir>[0], silent = false, register = true): { command: string[]; out: string } {
  const dir = tempDir(t);
  const script = join(dir, 'cloudflared.cjs');
  write(script, FAKE);
  const out = join(dir, 'out.json');
  process.env.FAKE_OUT = out;
  process.env.FAKE_SILENT = silent ? '1' : '0';
  process.env.FAKE_REGISTER = register ? '1' : '0';
  return { command: [process.execPath, script], out };
}

test('quick tunnel: URL and "Registered tunnel connection" read, readiness polled until it passes, process stopped', async (t) => {
  const pub = new PubServer();
  const port = await pub.listen(0);
  t.after(() => pub.close());
  const fake = fakeCloudflared(t);
  const asked: string[] = [];
  const tunnel = await startQuickTunnel({
    command: fake.command,
    port,
    pollMs: 10,
    ready: async (host) => {
      asked.push(host);
      const res = await fetch(`http://127.0.0.1:${port}/pub/health`);
      return res.status === 204 && asked.length >= 3;
    },
  });
  assert.equal(tunnel.url, 'https://quiet-river-1234.trycloudflare.com');
  assert.deepEqual(asked, Array(3).fill('quiet-river-1234.trycloudflare.com'), 'the host is asked until ready');
  const { pid, args } = JSON.parse(readFileSync(fake.out, 'utf8')) as { pid: number; args: string[] };
  assert.deepEqual(args, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]);
  assert.ok(alive(pid));
  await tunnel.stop();
  assert.ok(!alive(pid), 'cloudflared stopped');
});

test('quick tunnel: no URL within the timeout → "tunnel did not start" (a tunnel hold), process stopped', async (t) => {
  const fake = fakeCloudflared(t, true);
  const err = await startQuickTunnel({ command: fake.command, port: 1, timeoutMs: 3000, ready: async () => true }).catch((e) => e);
  assert.ok(err instanceof TunnelError);
  assert.equal(err.message, NO_START);
  assert.equal(holdOf(err), 'tunnel');
  const { pid } = JSON.parse(readFileSync(fake.out, 'utf8')) as { pid: number };
  assert.ok(!alive(pid));
});

test('quick tunnel: URL but no "Registered tunnel connection" → readiness never asked, "tunnel did not start"', async (t) => {
  const fake = fakeCloudflared(t, false, false);
  let asked = 0;
  await assert.rejects(
    startQuickTunnel({ command: fake.command, port: 1, timeoutMs: 3000, ready: async () => { asked++; return true; } }),
    { message: NO_START });
  assert.equal(asked, 0);
});

test('quick tunnel: readiness never passes → "tunnel did not start" after the timeout', async (t) => {
  const fake = fakeCloudflared(t);
  let asked = 0;
  const started = Date.now();
  await assert.rejects(
    startQuickTunnel({ command: fake.command, port: 1, timeoutMs: 4000, pollMs: 20, ready: async () => { asked++; return false; } }),
    { message: NO_START });
  assert.ok(asked >= 3, 'polled more than once');
  assert.ok(Date.now() - started >= 3900);
});

test('tunnel.ready_timeout_s: default 90, range 10…600', (t) => {
  const dir = tempDir(t);
  assert.equal(parseSettings('', dir).tunnel.ready_timeout_s, 90);
  assert.equal(parseSettings('tunnel: { ready_timeout_s: 120 }', dir).tunnel.ready_timeout_s, 120);
  assert.throws(() => parseSettings('tunnel: { ready_timeout_s: 5 }', dir));
});

test('cloudflared missing → the install hint', async (t) => {
  const dir = tempDir(t);
  const missing = join(dir, 'cloudflared.exe');
  const err = await startQuickTunnel({ command: [missing], port: 1 }).catch((e) => e);
  assert.equal(err.message, NOT_FOUND);
  assert.equal(holdOf(err), 'tunnel');
  assert.equal(findCloudflared(missing), null);
  const settings = parseSettings(`tunnel: { mode: quick, cloudflared: "${missing.replace(/\\/g, '/')}" }`, dir);
  const err2 = await tunnelOpener(settings)(1).catch((e) => e);
  assert.equal(err2.message, NOT_FOUND);
  assert.equal(holdOf(err2), 'tunnel');
  assert.equal(NOT_FOUND, 'cloudflared not found — install it with: winget install Cloudflare.cloudflared');
});

test('named tunnel: fixed https domain, nothing spawned; empty domain is an error', async (t) => {
  const dir = tempDir(t);
  const named = tunnelOpener(parseSettings('tunnel: { mode: named, domain: media.example.com }', dir));
  const tn = await named(8421);
  assert.equal(tn.url, 'https://media.example.com');
  await tn.stop();
  await assert.rejects(tunnelOpener(parseSettings('tunnel: { mode: named }', dir))(8421), /tunnel\.domain/);
});

test('orphan: a cloudflared left by an ended run is stopped at the next start; a reused PID is left alone', async (t) => {
  const data = tempDir(t);
  const fake = fakeCloudflared(t);
  const tunnel = await startQuickTunnel({ command: fake.command, port: 4567, ready: async () => true, pidFile: tunnelPidPath(data) });
  t.after(() => tunnel.stop());
  const { pid } = JSON.parse(readFileSync(fake.out, 'utf8')) as { pid: number };
  const rec = JSON.parse(readFileSync(tunnelPidPath(data), 'utf8')) as { pid: number; port: number };
  assert.deepEqual([rec.pid, rec.port], [pid, 4567]);
  assert.equal(await killOrphanTunnel(data), 'killed');
  assert.ok(!alive(pid));
  assert.ok(!existsSync(tunnelPidPath(data)));

  writeTunnelPid(tunnelPidPath(data), { pid: process.pid, port: 4567, owner: 0 });
  assert.equal(await killOrphanTunnel(data, async () => 'node.exe other.js'), 'gone');
  assert.ok(isAlive(process.pid), 'a PID with another command line is not killed');
  assert.ok(!existsSync(tunnelPidPath(data)));
  assert.equal(await killOrphanTunnel(data), 'none');
});

test('stop() deletes tunnel.pid', async (t) => {
  const data = tempDir(t);
  const fake = fakeCloudflared(t);
  const tunnel = await startQuickTunnel({ command: fake.command, port: 4568, ready: async () => true, pidFile: tunnelPidPath(data) });
  assert.ok(existsSync(tunnelPidPath(data)));
  await tunnel.stop();
  assert.ok(!existsSync(tunnelPidPath(data)));
});
