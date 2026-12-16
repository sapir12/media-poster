import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Probe } from '../src/media/probe.ts';
import type { GraphBases } from '../src/platforms/graph.ts';
import type { Deps } from '../src/publish/deps.ts';
import { createWebServer, type WebOptions, type WebServer } from '../src/web/server.ts';

export const PASSWORD = 'correct horse';

export interface Running {
  home: string;
  media: string;
  web: WebServer;
  base: string;
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  login: () => Promise<string>;
  api: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;
}

export async function start(
  t: { after: (fn: () => Promise<void>) => void }, probe?: Probe, publish?: Partial<Deps>, graphBases?: GraphBases,
  extra: Partial<WebOptions> = {},
): Promise<Running> {
  const home = mkdtempSync(join(tmpdir(), 'media-poster-web-'));
  // No test reaches Meta: without fakes both Graph hosts point at a port nothing listens on.
  const bases = graphBases ?? { instagram: 'http://127.0.0.1:9', unified: 'http://127.0.0.1:9' };
  const web = createWebServer({ home, probe, publish, graphBases: bases, ...extra });
  await new Promise<void>((resolve) => web.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await web.close();
    rmSync(home, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(web.server.address() as AddressInfo).port}`;
  // Like a browser: non-GET requests carry the page's Origin unless the test sets one.
  const doFetch = (path: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = new Headers(init.headers);
    if (method !== 'GET' && method !== 'HEAD' && !headers.has('Origin')) headers.set('Origin', base);
    return fetch(base + path, { redirect: 'manual', ...init, headers });
  };
  let cookie = '';
  const login = async (): Promise<string> => {
    if (cookie) return cookie;
    if (!web.ctx.auth.hasPassword) web.ctx.auth.setPassword(PASSWORD);
    const res = await doFetch('/login', {
      method: 'POST', body: new URLSearchParams({ password: PASSWORD }),
    });
    cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
    return cookie;
  };
  const api = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { Cookie: await login() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await doFetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  return { home, media: join(home, 'media'), web, base, fetch: doFetch, login, api };
}

export function rawGet(base: string, path: string, host: string): Promise<number> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path, headers: { Host: host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
}
