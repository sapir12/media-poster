// The public address in front of /pub (DESIGN §9.2). quick: a cloudflared child process per upload; named: fixed domain.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Settings } from '../config/settings.ts';
import { removeTunnelPid, tunnelPidPath, writeTunnelPid } from './orphan.ts';
import { HEALTH_PATH } from './server.ts';

export interface Tunnel {
  url: string;
  stop(): Promise<void>;
}

export type OpenTunnel = (port: number) => Promise<Tunnel>;

export const NOT_FOUND = 'cloudflared not found — install it with: winget install Cloudflare.cloudflared';
export const NO_START = 'tunnel did not start';
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const WINGET_PATH = 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe';

// settings.yaml tunnel.cloudflared, else PATH, else the winget install folder.
export function findCloudflared(setting: string, envPath = process.env.PATH ?? ''): string | null {
  if (setting) return existsSync(setting) ? setting : null;
  const names = process.platform === 'win32' ? ['cloudflared.exe'] : ['cloudflared'];
  for (const dir of envPath.split(delimiter).filter(Boolean)) {
    for (const n of names) if (existsSync(join(dir, n))) return join(dir, n);
  }
  return process.platform === 'win32' && existsSync(WINGET_PATH) ? WINGET_PATH : null;
}

export interface QuickOptions {
  // Program and leading arguments, e.g. [cloudflared.exe] (tests: [node, fake-script]).
  command: string[];
  port: number;
  timeoutMs?: number;
  // true when GET <url>/pub/health answers 204.
  healthy?: (url: string) => Promise<boolean>;
  // data/tunnel.pid: PID + port, so a later run can stop an orphan (orphan.ts).
  pidFile?: string;
}

async function health(url: string): Promise<boolean> {
  try {
    const res = await fetch(url + HEALTH_PATH, { signal: AbortSignal.timeout(5_000) });
    return res.status === 204;
  } catch {
    return false;
  }
}

export function startQuickTunnel(o: QuickOptions): Promise<Tunnel> {
  const [exe, ...pre] = o.command;
  const child = spawn(exe, [...pre, 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${o.port}`], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
  const pid = child.pid;
  if (o.pidFile && pid) writeTunnelPid(o.pidFile, { pid, port: o.port, owner: process.pid });
  const forget = () => {
    if (o.pidFile && pid) removeTunnelPid(o.pidFile, pid);
  };
  const killOnExit = () => {
    child.kill();
    forget();
  };
  process.once('exit', killOnExit);
  const stop = async (): Promise<void> => {
    process.off('exit', killOnExit);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
    forget();
  };
  const healthy = o.healthy ?? health;
  return new Promise<Tunnel>((resolve, reject) => {
    let done = false;
    const finish = (err: Error | null, url?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) void stop().then(() => reject(err));
      else resolve({ url: url!, stop });
    };
    const timer = setTimeout(() => finish(new Error(NO_START)), o.timeoutMs ?? 60_000);
    child.once('error', (e: NodeJS.ErrnoException) => finish(new Error(e.code === 'ENOENT' ? NOT_FOUND : `${NO_START}: ${e.message}`)));
    child.once('exit', () => finish(new Error(NO_START)));
    let seen = '';
    let tail = '';
    const onData = (chunk: Buffer) => {
      if (seen) return;
      tail = (tail + chunk.toString('utf8')).slice(-4096);
      const m = URL_RE.exec(tail);
      if (!m) return;
      seen = m[0];
      void (async () => {
        while (!done) {
          if (await healthy(seen)) return finish(null, seen);
          await new Promise((r) => setTimeout(r, 1_000));
        }
      })();
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

export function tunnelOpener(settings: Settings): OpenTunnel {
  if (settings.tunnel.mode === 'named') {
    return async () => {
      if (!settings.tunnel.domain) throw new Error('tunnel mode named needs tunnel.domain in settings.yaml');
      return { url: `https://${settings.tunnel.domain}`, stop: async () => undefined };
    };
  }
  return (port) => {
    const exe = findCloudflared(settings.tunnel.cloudflared);
    if (!exe) return Promise.reject(new Error(NOT_FOUND));
    return startQuickTunnel({ command: [exe], port, pidFile: tunnelPidPath(settings.paths.data) });
  };
}
