import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Invalid } from '../config/fields.ts';
import { redact } from '../config/redact.ts';
import type { Probe } from '../media/probe.ts';
import type { GraphBases } from '../platforms/graph.ts';
import type { Deps } from '../publish/deps.ts';
import { registerAccounts } from './accountsApi.ts';
import { registerApi } from './api.ts';
import { PASSWORD_MIN } from './auth.ts';
import { createContext, type WebContext } from './context.ts';
import { firstRunValues, saveFirstRun } from './firstRun.ts';
import { HttpError, readBody, redirect, SECURITY, sendError, sendHtml, sendJson } from './http.ts';
import { appPage, loginPage, oauthPage, setupPage } from './pages.ts';
import { Router } from './router.ts';
import { serveClient } from './static.ts';
import { translate, type Key, type Lang } from './client/strings.ts';
import { cleanStaging } from './staging.ts';
import { registerQueue } from './queueApi.ts';
import { registerVersion } from './versionApi.ts';
import { registerWizard } from './wizardApi.ts';
import { CALLBACK_PATH, registerYoutube } from './youtubeApi.ts';

export interface WebServer {
  server: Server;
  ctx: WebContext;
  close(): Promise<void>;
}

const OPEN_FILES = new Set(['/app/styles.css']);

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  return new URLSearchParams((await readBody(req, 4096)).toString('utf8'));
}

function text(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(body);
}

export interface WebOptions {
  home: string;
  probe?: Probe;
  publish?: Partial<Deps>;
  // Tests only: a local fake Graph API per Instagram token kind.
  graphBases?: GraphBases;
  // Tests only: a local fake for Google OAuth and the YouTube API.
  googleBase?: string;
  // Tests only: a local fake for the GitHub releases API.
  githubBase?: string;
  makeTestClip?: (file: string) => Promise<void>;
}

export function createWebServer(opts: WebOptions): WebServer {
  const ctx = createContext(opts.home, opts.probe, opts.publish, opts.graphBases);
  ctx.googleBase = opts.googleBase;
  ctx.makeTestClip = opts.makeTestClip;
  ctx.githubBase = opts.githubBase;
  const router = new Router();
  registerApi(router, ctx);
  registerWizard(router, ctx);
  registerQueue(router, ctx);
  registerAccounts(router, ctx);
  registerVersion(router, ctx);
  const youtube = registerYoutube(router, ctx);
  cleanStaging(ctx.uploads(), ctx.now().getTime());
  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => fail(res, e));
  });

  const allowedHosts = (): string[] => {
    const port = (server.address() as AddressInfo | null)?.port;
    return port ? [`127.0.0.1:${port}`, `localhost:${port}`] : [];
  };

  function fail(res: ServerResponse, e: unknown): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (e instanceof HttpError) return sendError(res, e);
    if (e instanceof Invalid) return sendError(res, new HttpError(400, 'invalid', e.message, e.field));
    const message = redact((e as Error).message ?? String(e));
    try {
      ctx.store.logEvent({}, 'error', `web: ${message}`);
    } catch {
      // the store is closed or broken; the response still goes out
    }
    sendError(res, new HttpError(500, 'server', message));
  }

  async function handleAuthPages(req: IncomingMessage, res: ServerResponse, path: string, lang: Lang): Promise<boolean> {
    const t = (k: Key) => translate(lang, k);
    const method = req.method ?? 'GET';
    const auth = ctx.auth;
    if (path === '/login' && method === 'GET') {
      if (!auth.hasPassword) redirect(res, '/setup');
      else sendHtml(res, 200, loginPage(lang));
      return true;
    }
    if (path === '/login' && method === 'POST') {
      if (!auth.hasPassword) redirect(res, '/setup');
      else if (auth.locked()) sendHtml(res, 429, loginPage(lang, t('login.locked')));
      else {
        const cookie = auth.login((await readForm(req)).get('password') ?? '');
        if (cookie) redirect(res, '/', cookie);
        else sendHtml(res, 401, loginPage(lang, t('login.wrong')));
      }
      return true;
    }
    if (path === '/setup' && method === 'GET') {
      if (auth.hasPassword) redirect(res, '/login');
      else sendHtml(res, 200, setupPage(lang, firstRunValues(ctx)));
      return true;
    }
    if (path === '/setup' && method === 'POST') {
      if (auth.hasPassword) return (sendJson(res, 403, { error: 'password already set', code: 'forbidden' }), true);
      const form = await readForm(req);
      const values = firstRunValues(ctx, form);
      const again = (key: Key) => sendHtml(res, 400, setupPage(lang, values, t(key)));
      const password = form.get('password') ?? '';
      if (password.length < PASSWORD_MIN) return (again('setup.short'), true);
      if (password !== (form.get('confirm') ?? '')) return (again('setup.mismatch'), true);
      const bad = saveFirstRun(ctx, form);
      if (bad) return (again(bad), true);
      // Then the platform checklist (DESIGN §14), in the language just chosen.
      redirect(res, '/#/setup', auth.setPassword(password));
      return true;
    }
    if (path === '/logout' && method === 'POST') {
      redirect(res, '/login', auth.logout());
      return true;
    }
    return false;
  }

  async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? 'GET';
    const found = router.match(method, url.pathname);
    if (!found) throw new HttpError(404, 'notFound', `no route ${method} ${url.pathname}`);
    let body: unknown;
    if (method !== 'GET' && !found.route.opts.stream) {
      const raw = await readBody(req, 1024 * 1024);
      if (raw.length > 0) {
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
          throw new HttpError(415, 'badRequest', 'expected application/json');
        }
        try {
          body = JSON.parse(raw.toString('utf8'));
        } catch {
          throw new HttpError(400, 'badRequest', 'body is not valid JSON');
        }
      }
    }
    const out = await found.route.handler({ url, params: found.params, body, raw: req, res });
    if (!res.headersSent) sendJson(res, 200, out ?? {});
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? '';
    if (!allowedHosts().includes(host)) return text(res, 403, 'host not allowed');
    const method = req.method ?? 'GET';
    const origin = req.headers.origin;
    if (method !== 'GET' && method !== 'HEAD' && origin && origin !== `http://${host}`) {
      return sendJson(res, 403, { error: 'origin not allowed', code: 'forbidden' });
    }
    const url = new URL(req.url ?? '/', `http://${host}`);
    const path = url.pathname;
    const lang = ctx.load().settings.language;

    if (await handleAuthPages(req, res, path, lang)) return;
    // Reached from accounts.google.com without the SameSite=Strict cookie; the single-use state proves the Connect click.
    if (method === 'GET' && path === CALLBACK_PATH) {
      const r = await youtube.callback(url);
      return sendHtml(res, r.status, oauthPage(lang, r.ok, r.message));
    }
    if (method === 'GET' && OPEN_FILES.has(path) && serveClient(path, res)) return;

    if (!ctx.auth.ok(req.headers.cookie)) {
      if (path.startsWith('/api/')) return sendJson(res, 401, { error: 'log in first', code: 'login' });
      if (path === '/') return redirect(res, ctx.auth.hasPassword ? '/login' : '/setup');
      return text(res, 401, 'log in first');
    }

    if (path.startsWith('/api/')) return handleApi(req, res, url);
    if (method === 'GET' && path === '/') return sendHtml(res, 200, appPage(lang));
    if (method === 'GET' && serveClient(path, res)) return;
    text(res, 404, 'not found');
  }

  return {
    server,
    ctx,
    close: () => new Promise((resolve) => {
      server.close(async () => {
        await ctx.publishing?.catch(() => undefined);
        ctx.store.close();
        resolve();
      });
      server.closeAllConnections();
    }),
  };
}
