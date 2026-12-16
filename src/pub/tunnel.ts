// The public address in front of /pub (DESIGN §9.2). quick: a cloudflared child process per upload; named: fixed domain.
// Quick mode is ready when cloudflared printed its URL and "Registered tunnel connection" and ready.ts passes.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Settings } from '../config/settings.ts';
import type { Hold } from '../platforms/platform.ts';
import { removeTunnelPid, tunnelPidPath, writeTunnelPid } from './orphan.ts';
import { readyCheck, type ReadyCheck } from './ready.ts';

export interface Tunnel {
  url: string;
  stop(): Promise<void>;
}

export type OpenTunnel = (port: number) => Promise<Tunnel>;

export const NOT_FOUND = 'cloudflared not found — install it with: winget install Cloudflare.cloudflared';
export const NO_START = 'tunnel did not start';
const URL_RE = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/;
const REGISTERED = 'Registered tunnel connection';
const POLL_MS = 2_000;
export const READY_TIMEOUT_S = 90;

// Not counted as an attempt (platform.ts Hold); starts the tunnel back-off (backoff.ts).
export class TunnelError extends Error {
  hold: Hold = 'tunnel';
}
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
  // From the spawn until ready; default tunnel.ready_timeout_s (90 s).
  timeoutMs?: number;
  // Asked every pollMs after the URL and "Registered tunnel connection" were printed; default ready.ts.
  ready?: ReadyCheck;
  pollMs?: number;
  // data/tunnel.pid: PID + port, so a later run can stop an orphan (orphan.ts).
  pidFile?: string;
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
  const ready = o.ready ?? readyCheck();
  const pollMs = o.pollMs ?? POLL_MS;
  return new Promise<Tunnel>((resolve, reject) => {
    let done = false;
    const finish = (err: Error | null, url?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) void stop().then(() => reject(err));
      else resolve({ url: url!, stop });
    };
    const timer = setTimeout(() => finish(new TunnelError(NO_START)), o.timeoutMs ?? READY_TIMEOUT_S * 1000);
    child.once('error', (e: NodeJS.ErrnoException) =>
      finish(new TunnelError(e.code === 'ENOENT' ? NOT_FOUND : `${NO_START}: ${e.message}`)));
    child.once('exit', () => finish(new TunnelError(NO_START)));
    let host = '';
    let registered = false;
    let polling = false;
    let tail = '';
    const poll = async () => {
      while (!done) {
        if (await ready(host)) return finish(null, `https://${host}`);
        if (done) return;
        await new Promise((r) => setTimeout(r, pollMs));
      }
    };
    const onData = (chunk: Buffer) => {
      if (polling) return;
      tail = (tail + chunk.toString('utf8')).slice(-8192);
      host ||= URL_RE.exec(tail)?.[1] ?? '';
      registered ||= tail.includes(REGISTERED);
      if (!host || !registered) return;
      polling = true;
      void poll();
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
    if (!exe) return Promise.reject(new TunnelError(NOT_FOUND));
    return startQuickTunnel({
      command: [exe], port, pidFile: tunnelPidPath(settings.paths.data), timeoutMs: settings.tunnel.ready_timeout_s * 1000,
    });
  };
}
