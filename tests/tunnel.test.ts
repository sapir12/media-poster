import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettings } from '../src/config/settings.ts';
import { alive as isAlive, killOrphanTunnel, tunnelPidPath, writeTunnelPid } from '../src/pub/orphan.ts';
import { PubServer } from '../src/pub/server.ts';
import { findCloudflared, NO_START, NOT_FOUND, startQuickTunnel, tunnelOpener } from '../src/pub/tunnel.ts';
import { tempDir, write } from './helpers.ts';

// Stand-in for cloudflared: writes its PID and arguments, prints a quick-tunnel URL (split over two writes) unless told not to.
const FAKE = `
const { writeFileSync } = require('node:fs');
writeFileSync(process.env.FAKE_OUT, JSON.stringify({ pid: process.pid, args: process.argv.slice(2) }));
if (process.env.FAKE_SILENT !== '1') {
  setTimeout(() => process.stderr.write('INF |  https://quiet-river-', 'utf8'), 50);
  setTimeout(() => process.stderr.write('1234.trycloudflare.com  |\\n', 'utf8'), 80);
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

function fakeCloudflared(t: Parameters<typeof tempDir>[0], silent = false): { command: string[]; out: string } {
  const dir = tempDir(t);
  const script = join(dir, 'cloudflared.cjs');
  write(script, FAKE);
  const out = join(dir, 'out.json');
  process.env.FAKE_OUT = out;
  process.env.FAKE_SILENT = silent ? '1' : '0';
  return { command: [process.execPath, script], out };
}

test('quick tunnel: URL parsed from the output, health waited for, process stopped', async (t) => {
  const pub = new PubServer();
  const port = await pub.listen(0);
  t.after(() => pub.close());
  const fake = fakeCloudflared(t);
  const asked: string[] = [];
  const tunnel = await startQuickTunnel({
    command: fake.command,
    port,
    healthy: async (url) => {
      asked.push(url);
      const res = await fetch(`http://127.0.0.1:${port}/pub/health`);
      return res.status === 204 && asked.length >= 2;
    },
  });
  assert.equal(tunnel.url, 'https://quiet-river-1234.trycloudflare.com');
  assert.equal(asked.length, 2, 'health asked until it answered');
  const { pid, args } = JSON.parse(readFileSync(fake.out, 'utf8')) as { pid: number; args: string[] };
  assert.deepEqual(args, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]);
  assert.ok(alive(pid));
  await tunnel.stop();
  assert.ok(!alive(pid), 'cloudflared stopped');
});

test('quick tunnel: no URL within the timeout → "tunnel did not start", process stopped', async (t) => {
  const fake = fakeCloudflared(t, true);
  await assert.rejects(startQuickTunnel({ command: fake.command, port: 1, timeoutMs: 700 }), new RegExp(`^Error: ${NO_START}$`));
  const { pid } = JSON.parse(readFileSync(fake.out, 'utf8')) as { pid: number };
  assert.ok(!alive(pid));
});

test('cloudflared missing → the install hint', async (t) => {
  const dir = tempDir(t);
  const missing = join(dir, 'cloudflared.exe');
  await assert.rejects(startQuickTunnel({ command: [missing], port: 1 }), { message: NOT_FOUND });
  assert.equal(findCloudflared(missing), null);
  const settings = parseSettings(`tunnel: { mode: quick, cloudflared: "${missing.replace(/\\/g, '/')}" }`, dir);
  await assert.rejects(tunnelOpener(settings)(1), { message: NOT_FOUND });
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
  const tunnel = await startQuickTunnel({ command: fake.command, port: 4567, healthy: async () => true, pidFile: tunnelPidPath(data) });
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
  const tunnel = await startQuickTunnel({ command: fake.command, port: 4568, healthy: async () => true, pidFile: tunnelPidPath(data) });
  assert.ok(existsSync(tunnelPidPath(data)));
  await tunnel.stop();
  assert.ok(!existsSync(tunnelPidPath(data)));
});
