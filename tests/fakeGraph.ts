// A local stand-in for graph.instagram.com (host 'instagram', Instagram login tokens) or graph.facebook.com
// (host 'facebook', Unified login system-user tokens). It fetches image_url / video_url like Meta does.
// host 'facebook' also serves rupload (POST /ig-api-upload/<version>/<container-id>) for upload_type=resumable.
// Each fake knows only its own tokens, so a token of the other kind gets 190 like on the real hosts.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GRAPH_VERSION } from '../src/platforms/graph.ts';

type Status = 'IN_PROGRESS' | 'FINISHED' | 'PUBLISHED' | 'ERROR' | 'EXPIRED';

export interface Container {
  id: string;
  account: string;
  params: Record<string, string>;
  polls: number;
  published: boolean;
  // upload_type=resumable: bytes received so far and the file_size sent with them (null = none yet).
  resumable: boolean;
  bytes: number;
  size: number | null;
}

export interface Rupload {
  id: string;
  auth: string | null;
  offset: number;
  size: number;
  received: number;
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

export interface FakeAccount {
  id: string;
  username: string;
}

export interface FakeGraph {
  url: string;
  host: 'instagram' | 'facebook';
  tokens: Set<string>;
  // facebook: the Instagram accounts shared with the system user (assigned_instagram_accounts).
  accounts: FakeAccount[];
  requests: Request[];
  containers: Map<string, Container>;
  media: Media[];
  stories: Media[];
  fetched: { url: string; status: number; bytes: number }[];
  ruploads: Rupload[];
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
    // facebook: accounts per page of assigned_instagram_accounts.
    pageSize: number;
    // rupload: cut the connection after this many bytes of the next upload request (0 = never).
    ruploadDropAfter: number;
    // GET container: leave video_status out.
    noVideoStatus: boolean;
  };
  onRequest: (r: Request) => void;
  close(): Promise<void>;
}

export interface FakeGraphOptions {
  token: string;
  // instagram: the account of the token. facebook: the first shared account unless `accounts` is given.
  userId: string;
  username: string;
  now: () => Date;
  host?: 'instagram' | 'facebook';
  accounts?: FakeAccount[];
  clientBusinessId?: string;
}

const metaTime = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, '+0000');

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c: Buffer) => { s += c.toString('utf8'); });
    req.on('end', () => resolve(s));
  });
}

const noField = (field: string, node: string) =>
  ({ error: { code: 100, type: 'OAuthException', message: `(#100) Tried accessing nonexisting field (${field}) on node type (${node})` } });

export async function startFakeGraph(o: FakeGraphOptions): Promise<FakeGraph> {
  let next = 1;
  const host = o.host ?? 'instagram';
  const g: FakeGraph = {
    url: '',
    host,
    tokens: new Set([o.token]),
    accounts: o.accounts ?? [{ id: o.userId, username: o.username }],
    requests: [],
    containers: new Map(),
    media: [],
    stories: [],
    fetched: [],
    ruploads: [],
    publishCalls: 0,
    opts: {
      pollsUntilFinished: 1, finalStatus: 'FINISHED', statusText: '', quotaUsage: 3, quotaTotal: 100,
      errors: [], dropAfterPublish: 0, refreshFail: new Set(), pageSize: 25, ruploadDropAfter: 0, noVideoStatus: false,
    },
    onRequest: () => undefined,
    close: async () => undefined,
  };
  const accountIds = (): string[] => (host === 'facebook' ? g.accounts.map((a) => a.id) : [o.userId]);

  const status = (c: Container, count: boolean): Status => {
    if (c.published) return 'PUBLISHED';
    if (c.resumable && (c.size === null || c.bytes < c.size)) return 'IN_PROGRESS';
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

  function me(params: Record<string, string>): unknown {
    const fields = (params.fields ?? '').split(',').filter(Boolean);
    if (host === 'facebook') {
      const bad = fields.find((f) => f !== 'id' && f !== 'client_business_id' && f !== 'name');
      if (bad) return noField(bad, 'SystemUser');
      return { client_business_id: o.clientBusinessId ?? '1234567890', id: 'system-user-1' };
    }
    const bad = fields.find((f) => f !== 'id' && f !== 'user_id' && f !== 'username');
    if (bad) return noField(bad, 'User');
    return { user_id: o.userId, username: o.username, id: 'app-scoped-1' };
  }

  // facebook: one page of the shared accounts; `after` is the index of the next one.
  function assigned(params: Record<string, string>): unknown {
    const from = Number(params.after ?? '0');
    const page = g.accounts.slice(from, from + g.opts.pageSize);
    const end = from + page.length;
    return {
      data: page.map((a) => ({ id: a.id, username: a.username })),
      paging: { cursors: { before: String(from), after: String(end) }, ...(end < g.accounts.length ? { next: `${g.url}/next` } : {}) },
    };
  }

  async function route(req: Request, res: ServerResponse): Promise<unknown> {
    const v = `/${GRAPH_VERSION}/`;
    const p = req.path.startsWith(v) ? req.path.slice(v.length) : req.path;
    if (req.method === 'GET' && p === 'me') return me(req.params);
    if (req.method === 'GET' && p === 'me/assigned_instagram_accounts') {
      return host === 'facebook' ? assigned(req.params) : { error: { code: 100, message: `Unsupported get request ${p}` } };
    }
    const edge = /^([^/]+)\/(content_publishing_limit|media|media_publish|stories)$/.exec(p);
    const uid = edge && accountIds().includes(edge[1]) ? edge[1] : null;
    if (edge && !uid) {
      return { error: { code: 100, error_subcode: 33, message: `Unsupported request. Object with ID '${edge[1]}' does not exist` } };
    }
    if (req.method === 'GET' && uid && edge![2] === 'content_publishing_limit') {
      return { data: [{ quota_usage: g.opts.quotaUsage, config: { quota_total: g.opts.quotaTotal, quota_duration: 86400 } }] };
    }
    if (req.method === 'POST' && uid && edge![2] === 'media') {
      const resumable = req.params.upload_type === 'resumable';
      if (resumable && host !== 'facebook') return { error: { code: 100, message: '(#100) Invalid parameter upload_type' } };
      if (resumable && req.params.video_url) return { error: { code: 100, message: '(#100) video_url and upload_type both set' } };
      const url = req.params.image_url ?? req.params.video_url;
      if (url && !(await fetchMedia(url))) return { error: { code: 9004, error_subcode: 2207052, message: 'Media download has failed.' } };
      if (req.params.media_type === 'CAROUSEL') {
        for (const id of (req.params.children ?? '').split(',')) {
          const child = g.containers.get(id);
          if (!child || status(child, false) !== 'FINISHED') return { error: { code: 9007, error_subcode: 2207027, message: 'Media ID is not available' } };
        }
      }
      const id = `c${next++}`;
      g.containers.set(id, { id, account: uid, params: req.params, polls: 0, published: false, resumable, bytes: 0, size: null });
      return { id };
    }
    if (req.method === 'POST' && uid && edge![2] === 'media_publish') {
      g.publishCalls++;
      const c = g.containers.get(req.params.creation_id ?? '');
      if (!c || c.account !== uid || status(c, false) !== 'FINISHED') {
        return { error: { code: 9007, error_subcode: 2207027, message: 'Media ID is not available' } };
      }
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
    if (req.method === 'GET' && uid && (edge![2] === 'media' || edge![2] === 'stories')) {
      return { data: edge![2] === 'stories' ? g.stories : g.media };
    }
    if (req.method === 'GET' && g.containers.has(p)) {
      const c = g.containers.get(p)!;
      const fields = (req.params.fields ?? 'status_code,status').split(',');
      const out: Record<string, unknown> = { id: c.id };
      if (fields.includes('status_code')) out.status_code = status(c, true);
      if (fields.includes('status')) out.status = g.opts.statusText;
      if (fields.includes('video_status') && c.resumable && !g.opts.noVideoStatus) {
        const done = c.size !== null && c.bytes >= c.size;
        out.video_status = { uploading_phase: { status: done ? 'complete' : 'in_progress', bytes_transferred: c.bytes } };
      }
      return out;
    }
    const m = [...g.media, ...g.stories].find((x) => x.id === p);
    if (req.method === 'GET' && m) return { id: m.id, permalink: m.permalink };
    return { error: { code: 100, message: `Unsupported request ${req.method} ${p}` } };
  }

  // rupload.facebook.com: Authorization: OAuth <token>, offset = bytes the container already holds, file_size.
  async function ruploadRoute(raw: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const auth = raw.headers.authorization ?? null;
    const offset = Number(raw.headers.offset);
    const size = Number(raw.headers.file_size);
    const id = /^\/ig-api-upload\/([^/]+)\/([^/]+)$/.exec(path);
    const c = id && id[1] === GRAPH_VERSION ? g.containers.get(id[2]) : undefined;
    const rec: Rupload = { id: id?.[2] ?? '', auth, offset, size, received: 0 };
    g.ruploads.push(rec);
    g.requests.push({ method: 'POST', path, params: {}, auth });
    const fail = (status: number, message: string) => {
      raw.resume();
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ debug_info: { retriable: false, type: 'ProcessingFailedError', message } }));
    };
    const token = /^OAuth (.+)$/.exec(auth ?? '')?.[1] ?? '';
    if (host !== 'facebook' || !g.tokens.has(token)) return fail(400, 'Request processing failed: unauthorized user request');
    if (!c || !c.resumable) return fail(400, 'Request processing failed: no resumable container');
    if (!Number.isFinite(size) || size <= 0 || offset !== c.bytes) return fail(400, `Request processing failed: offset ${offset}, holds ${c.bytes}`);
    c.size = size;
    const drop = g.opts.ruploadDropAfter;
    g.opts.ruploadDropAfter = 0;
    await new Promise<void>((resolve) => {
      raw.on('data', (chunk: Buffer) => {
        let n = chunk.length;
        if (drop > 0 && rec.received + n > drop) n = drop - rec.received;
        rec.received += n;
        c.bytes += n;
        if (drop > 0 && rec.received >= drop) {
          raw.destroy();
          res.destroy();
          resolve();
        }
      });
      raw.on('end', () => resolve());
      raw.on('close', () => resolve());
    });
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, message: 'Upload successful.' }));
  }

  const server = createServer((raw, res) => {
    void (async () => {
      const url = new URL(raw.url ?? '/', 'http://x');
      if (url.pathname.startsWith('/ig-api-upload/')) return ruploadRoute(raw, res, url.pathname);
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
        if (host === 'facebook') return send(400, { error: { code: 100, message: 'Unknown path components: /refresh_access_token' } });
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
