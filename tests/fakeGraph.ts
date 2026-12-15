// A local stand-in for graph.instagram.com. It fetches image_url / video_url like Meta does.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GRAPH_VERSION } from '../src/platforms/graph.ts';

type Status = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

export interface Container {
  id: string;
  params: Record<string, string>;
  polls: number;
  published: boolean;
}

export interface Media {
  id: string;
  caption: string;
  timestamp: string;
  permalink: string;
}

export interface Request {
  method: string;
  path: string;
  params: Record<string, string>;
  auth: string | null;
}

export interface ErrorRule {
  match: RegExp;
  error: Record<string, unknown>;
  times: number;
}

export interface FakeGraph {
  url: string;
  tokens: Set<string>;
  requests: Request[];
  containers: Map<string, Container>;
  media: Media[];
  stories: Media[];
  fetched: { url: string; status: number; bytes: number }[];
  publishCalls: number;
  opts: {
    pollsUntilFinished: number;
    finalStatus: Status;
    statusText: string;
    quotaUsage: number;
    quotaTotal: number;
    errors: ErrorRule[];
    dropAfterPublish: number;
    refreshFail: Set<string>;
  };
  onRequest: (r: Request) => void;
  close(): Promise<void>;
}

const metaTime = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, '+0000');

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c: Buffer) => { s += c.toString('utf8'); });
    req.on('end', () => resolve(s));
  });
}

export async function startFakeGraph(o: { token: string; userId: string; username: string; now: () => Date }): Promise<FakeGraph> {
  let next = 1;
  const g: FakeGraph = {
    url: '',
    tokens: new Set([o.token]),
    requests: [],
    containers: new Map(),
    media: [],
    stories: [],
    fetched: [],
    publishCalls: 0,
    opts: {
      pollsUntilFinished: 1, finalStatus: 'FINISHED', statusText: '', quotaUsage: 3, quotaTotal: 100,
      errors: [], dropAfterPublish: 0, refreshFail: new Set(),
    },
    onRequest: () => undefined,
    close: async () => undefined,
  };

  const status = (c: Container, count: boolean): Status => {
    if (c.published) return 'PUBLISHED';
    if (count) c.polls++;
    return c.polls > g.opts.pollsUntilFinished ? g.opts.finalStatus : 'IN_PROGRESS';
  };

  async function fetchMedia(url: string): Promise<boolean> {
    try {
      const res = await fetch(url);
      const bytes = (await res.arrayBuffer()).byteLength;
      g.fetched.push({ url, status: res.status, bytes });
      return res.status === 200 && bytes > 0;
    } catch {
      g.fetched.push({ url, status: 0, bytes: 0 });
      return false;
    }
  }

  async function route(req: Request, res: ServerResponse): Promise<unknown> {
    const v = `/${GRAPH_VERSION}/`;
    const p = req.path.startsWith(v) ? req.path.slice(v.length) : req.path;
    const uid = o.userId;
    if (req.method === 'GET' && p === 'me') return { user_id: uid, username: o.username, id: 'app-scoped-1' };
    if (req.method === 'GET' && p === `${uid}/content_publishing_limit`) {
      return { data: [{ quota_usage: g.opts.quotaUsage, config: { quota_total: g.opts.quotaTotal, quota_duration: 86400 } }] };
    }
    if (req.method === 'POST' && p === `${uid}/media`) {
      const url = req.params.image_url ?? req.params.video_url;
      if (url && !(await fetchMedia(url))) return { error: { code: 9004, error_subcode: 2207052, message: 'Media download has failed.' } };
      if (req.params.media_type === 'CAROUSEL') {
        for (const id of (req.params.children ?? '').split(',')) {
          const child = g.containers.get(id);
          if (!child || status(child, false) !== 'FINISHED') return { error: { code: 9007, error_subcode: 2207027, message: 'Media ID is not available' } };
        }
      }
      const id = `c${next++}`;
      g.containers.set(id, { id, params: req.params, polls: 0, published: false });
      return { id };
    }
    if (req.method === 'POST' && p === `${uid}/media_publish`) {
      g.publishCalls++;
      const c = g.containers.get(req.params.creation_id ?? '');
      if (!c || status(c, false) !== 'FINISHED') return { error: { code: 9007, error_subcode: 2207027, message: 'Media ID is not available' } };
      c.published = true;
      const id = `m${next++}`;
      const m = { id, caption: c.params.caption ?? '', timestamp: metaTime(o.now()), permalink: `https://www.instagram.com/p/${id}/` };
      (c.params.media_type === 'STORIES' ? g.stories : g.media).unshift(m);
      if (g.opts.dropAfterPublish > 0) {
        g.opts.dropAfterPublish--;
        res.destroy();
        return undefined;
      }
      return { id };
    }
    if (req.method === 'GET' && (p === `${uid}/media` || p === `${uid}/stories`)) {
      return { data: p.endsWith('stories') ? g.stories : g.media };
    }
    if (req.method === 'GET' && g.containers.has(p)) {
      const c = g.containers.get(p)!;
      return { id: c.id, status_code: status(c, true), status: g.opts.statusText };
    }
    const m = [...g.media, ...g.stories].find((x) => x.id === p);
    if (req.method === 'GET' && m) return { id: m.id, permalink: m.permalink };
    return { error: { code: 100, message: `Unsupported request ${req.method} ${p}` } };
  }

  const server = createServer((raw, res) => {
    void (async () => {
      const url = new URL(raw.url ?? '/', 'http://x');
      const params = Object.fromEntries(url.searchParams) as Record<string, string>;
      if (raw.method === 'POST') Object.assign(params, Object.fromEntries(new URLSearchParams(await read(raw))));
      const header = raw.headers.authorization ?? null;
      const req: Request = { method: raw.method ?? 'GET', path: url.pathname, params, auth: header };
      g.requests.push(req);
      g.onRequest(req);
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === '/refresh_access_token') {
        const tok = params.access_token ?? '';
        if (params.grant_type !== 'ig_refresh_token' || !g.tokens.has(tok) || g.opts.refreshFail.has(tok)) {
          return send(400, { error: { code: 190, message: `Invalid OAuth access token ${tok}`, type: 'OAuthException' } });
        }
        const fresh = `${tok}R${next++}`;
        g.tokens.add(fresh);
        return send(200, { access_token: fresh, token_type: 'bearer', expires_in: 5_184_000 });
      }
      const token = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '';
      if (!g.tokens.has(token) || params.access_token) {
        return send(400, { error: { code: 190, type: 'OAuthException', message: `Invalid OAuth access token - Cannot parse access token ${token}` } });
      }
      const rule = g.opts.errors.find((r) => r.times > 0 && r.match.test(`${req.method} ${url.pathname}`));
      if (rule) {
        rule.times--;
        return send(400, { error: rule.error });
      }
      const out = await route(req, res);
      if (out === undefined) return;
      send((out as { error?: unknown }).error ? 400 : 200, out);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  g.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  g.close = () => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return g;
}
