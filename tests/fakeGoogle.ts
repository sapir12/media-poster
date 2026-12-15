// A local stand-in for Google OAuth and the YouTube Data API (resumable upload, channels, playlistItems, thumbnails).
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const Q = 256 * 1024;

export interface Session {
  id: string;
  size: number;
  received: number;
  meta: { snippet?: Record<string, unknown>; status?: Record<string, unknown> };
  videoId: string | null;
  gone: boolean;
}

export interface Video {
  id: string;
  title: string;
  privacy: string;
  madeForKids: boolean;
  categoryId: string;
  tags: string[];
  bytes: number;
  publishedAt: string;
}

export interface GRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  auth: string | null;
  range: string | null;
  bytes: number;
  form: Record<string, string>;
}

export interface GErrorRule {
  // Tested against "METHOD /path" (PUT session calls: "PUT /upload/youtube/v3/videos <Content-Range>").
  match: RegExp;
  status: number;
  body: unknown;
  times: number;
}

export interface FakeGoogle {
  url: string;
  client: { id: string; secret: string };
  channel: { id: string; title: string; uploads: string };
  refreshTokens: Set<string>;
  accessTokens: Set<string>;
  sessions: Map<string, Session>;
  videos: Video[];
  thumbnails: string[];
  requests: GRequest[];
  opts: {
    errors: GErrorRule[];
    // invalid_grant for this refresh token.
    refreshFail: Set<string>;
    // The final chunk is stored and the video made, then the connection drops (answer lost).
    dropAfterFinal: number;
    // The final chunk is dropped before the server reads it.
    dropBeforeFinal: number;
    // Scopes the consent grants (default: both).
    grant: string[];
    // No refresh token in the code answer.
    noRefresh: boolean;
  };
  // Like the user clicking Allow: returns the redirect URL with code and state.
  consent(authUrl: string): string;
  inserts(): number;
  close(): Promise<void>;
}

function readAll(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const s256 = (v: string): string => createHash('sha256').update(v).digest('base64url');

export async function startFakeGoogle(o: { now: () => Date; refreshToken?: string }): Promise<FakeGoogle> {
  let next = 1;
  const codes = new Map<string, { challenge: string; redirect: string; clientId: string; scope: string[] }>();
  const g: FakeGoogle = {
    url: '',
    client: { id: 'test-client-123.apps.googleusercontent.com', secret: 'GOCSPX-testSECRETvalue0123' },
    channel: { id: 'UCtestCHANNEL000000000001', title: 'Cooking Channel', uploads: 'UUtestCHANNEL000000000001' },
    refreshTokens: new Set(o.refreshToken ? [o.refreshToken] : []),
    accessTokens: new Set(),
    sessions: new Map(),
    videos: [],
    thumbnails: [],
    requests: [],
    opts: {
      errors: [], refreshFail: new Set(), dropAfterFinal: 0, dropBeforeFinal: 0,
      grant: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'],
      noRefresh: false,
    },
    consent(authUrl: string): string {
      const u = new URL(authUrl);
      const p = Object.fromEntries(u.searchParams);
      if (p.client_id !== g.client.id || p.code_challenge_method !== 'S256' || !p.code_challenge || !p.state) throw new Error('bad auth request');
      const code = `4/fake-code-${next++}`;
      codes.set(code, { challenge: p.code_challenge, redirect: p.redirect_uri, clientId: p.client_id, scope: g.opts.grant });
      const back = new URL(p.redirect_uri);
      back.searchParams.set('state', p.state);
      back.searchParams.set('code', code);
      back.searchParams.set('scope', g.opts.grant.join(' '));
      return back.toString();
    },
    // Upload sessions made (a refused call makes none).
    inserts: () => g.sessions.size,
    close: async () => undefined,
  };

  const apiError = (status: number, reason: string, message: string) => ({ error: { code: status, message, errors: [{ reason, message }] } });

  function token(form: Record<string, string>): [number, unknown] {
    if (form.client_id !== g.client.id || form.client_secret !== g.client.secret) return [401, { error: 'invalid_client', error_description: 'Unauthorized' }];
    const access = `ya29.fake-access-${next++}`;
    if (form.grant_type === 'refresh_token') {
      const rt = form.refresh_token ?? '';
      if (!g.refreshTokens.has(rt) || g.opts.refreshFail.has(rt)) return [400, { error: 'invalid_grant', error_description: `Token has been expired or revoked. ${rt}` }];
      g.accessTokens.add(access);
      return [200, { access_token: access, expires_in: 3599, token_type: 'Bearer', scope: g.opts.grant.join(' ') }];
    }
    if (form.grant_type === 'authorization_code') {
      const c = codes.get(form.code ?? '');
      codes.delete(form.code ?? '');
      if (!c || c.redirect !== form.redirect_uri || s256(form.code_verifier ?? '') !== c.challenge) {
        return [400, { error: 'invalid_grant', error_description: 'Bad Request' }];
      }
      const rt = `1//fake-refresh-${next++}-abcdefghijklmnop`;
      g.refreshTokens.add(rt);
      g.accessTokens.add(access);
      const out: Record<string, unknown> = { access_token: access, expires_in: 3599, token_type: 'Bearer', scope: c.scope.join(' ') };
      if (!g.opts.noRefresh) out.refresh_token = rt;
      return [200, out];
    }
    return [400, { error: 'unsupported_grant_type' }];
  }

  function makeVideo(s: Session): Video {
    const sn = s.meta.snippet ?? {};
    const st = s.meta.status ?? {};
    const v: Video = {
      id: `vid${String(next++).padStart(8, '0')}`, title: String(sn.title ?? ''), privacy: String(st.privacyStatus ?? 'public'),
      madeForKids: st.selfDeclaredMadeForKids === true, categoryId: String(sn.categoryId ?? ''), tags: (sn.tags as string[]) ?? [],
      bytes: s.size, publishedAt: o.now().toISOString(),
    };
    g.videos.unshift(v);
    s.videoId = v.id;
    return v;
  }

  const videoJson = (id: string) => {
    const v = g.videos.find((x) => x.id === id)!;
    return { kind: 'youtube#video', id: v.id, snippet: { title: v.title }, status: { privacyStatus: v.privacy, uploadStatus: 'uploaded' } };
  };

  async function upload(req: GRequest, raw: IncomingMessage, res: ServerResponse, body: Buffer): Promise<[number, unknown, Record<string, string>?] | null> {
    if (req.method === 'POST' && req.path === '/upload/youtube/v3/videos') {
      if (req.query.uploadType !== 'resumable') return [400, apiError(400, 'badRequest', 'uploadType')];
      const size = Number(raw.headers['x-upload-content-length']);
      if (!(size > 0)) return [400, apiError(400, 'badRequest', 'X-Upload-Content-Length')];
      const id = `up${next++}`;
      g.sessions.set(id, { id, size, received: 0, meta: JSON.parse(body.toString('utf8')), videoId: null, gone: false });
      return [200, {}, { Location: `${g.url}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}` }];
    }
    if (req.method === 'PUT' && req.path === '/upload/youtube/v3/videos') {
      const s = g.sessions.get(req.query.upload_id ?? '');
      if (!s || s.gone) return [404, apiError(404, 'notFound', 'session not found')];
      const range = req.range ?? '';
      const done = () => [201, videoJson(s.videoId!)] as [number, unknown];
      const partial = (): [number, unknown, Record<string, string>] =>
        [308, {}, s.received > 0 ? { Range: `bytes=0-${s.received - 1}` } : {}];
      if (range === `bytes */${s.size}`) return s.videoId ? done() : partial();
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!m || Number(m[3]) !== s.size) return [400, apiError(400, 'badRequest', 'Content-Range')];
      if (s.videoId) return done();
      const from = Number(m[1]);
      const to = Number(m[2]);
      if (from !== s.received || body.length !== to - from + 1) return [400, apiError(400, 'badRequest', 'bytes do not follow on')];
      const final = to + 1 === s.size;
      if (!final && body.length % Q !== 0) return [400, apiError(400, 'badRequest', 'chunk not a multiple of 256 KiB')];
      if (final && g.opts.dropBeforeFinal > 0) {
        g.opts.dropBeforeFinal--;
        res.destroy();
        return null;
      }
      s.received = to + 1;
      if (!final) return partial();
      makeVideo(s);
      if (g.opts.dropAfterFinal > 0) {
        g.opts.dropAfterFinal--;
        res.destroy();
        return null;
      }
      return done();
    }
    if (req.method === 'POST' && req.path === '/upload/youtube/v3/thumbnails/set') {
      const v = g.videos.find((x) => x.id === req.query.videoId);
      if (!v) return [404, apiError(404, 'videoNotFound', 'video not found')];
      if (body.length < 4) return [400, apiError(400, 'mediaBodyRequired', 'no image')];
      g.thumbnails.push(v.id);
      return [200, { kind: 'youtube#thumbnailSetResponse', items: [{ default: { url: 'https://i.ytimg.com/x.jpg' } }] }];
    }
    return [404, apiError(404, 'notFound', `no route ${req.method} ${req.path}`)];
  }

  function api(req: GRequest): [number, unknown] {
    if (req.method === 'GET' && req.path === '/youtube/v3/channels') {
      if (req.query.mine !== 'true') return [400, apiError(400, 'badRequest', 'mine')];
      return [200, { items: [{ id: g.channel.id, snippet: { title: g.channel.title }, contentDetails: { relatedPlaylists: { uploads: g.channel.uploads } } }] }];
    }
    if (req.method === 'GET' && req.path === '/youtube/v3/playlistItems') {
      if (req.query.playlistId !== g.channel.uploads) return [404, apiError(404, 'playlistNotFound', 'playlist')];
      const items = g.videos.slice(0, Number(req.query.maxResults ?? 5)).map((v) => ({
        snippet: { title: v.title, publishedAt: v.publishedAt, resourceId: { kind: 'youtube#video', videoId: v.id } },
      }));
      return [200, { items }];
    }
    return [404, apiError(404, 'notFound', `no route ${req.method} ${req.path}`)];
  }

  const server = createServer((raw, res) => {
    void (async () => {
      const url = new URL(raw.url ?? '/', 'http://x');
      const body = await readAll(raw);
      const ctype = String(raw.headers['content-type'] ?? '');
      const form = ctype.startsWith('application/x-www-form-urlencoded') ? Object.fromEntries(new URLSearchParams(body.toString('utf8'))) : {};
      const req: GRequest = {
        method: raw.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams),
        auth: raw.headers.authorization ?? null, range: (raw.headers['content-range'] as string | undefined) ?? null, bytes: body.length, form,
      };
      g.requests.push(req);
      const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(JSON.stringify(json));
      };
      // The consent page, auto-approved: 302 back to the app (for a browser test).
      if (req.path === '/o/oauth2/v2/auth' && req.method === 'GET') {
        res.writeHead(302, { Location: g.consent(`${g.url}${raw.url}`) });
        res.end();
        return;
      }
      if (req.path === '/token' && req.method === 'POST') {
        const [status, json] = token(form);
        return send(status, json);
      }
      const bearer = /^Bearer (.+)$/.exec(req.auth ?? '')?.[1] ?? '';
      if (!g.accessTokens.has(bearer)) return send(401, apiError(401, 'authError', 'Invalid Credentials'));
      const key = `${req.method} ${req.path}${req.method === 'PUT' ? ` ${req.range}` : ''}`;
      const rule = g.opts.errors.find((r) => r.times > 0 && r.match.test(key));
      if (rule) {
        rule.times--;
        return send(rule.status, rule.body);
      }
      if (req.path.startsWith('/upload/')) {
        const out = await upload(req, raw, res, body);
        if (out) send(out[0], out[1], out[2]);
        return;
      }
      const [status, json] = api(req);
      send(status, json);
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

export const apiErrorBody = (status: number, reason: string, message: string) =>
  ({ error: { code: status, message, errors: [{ reason, message }] } });
