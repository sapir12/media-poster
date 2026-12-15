// Google OAuth (Desktop app client, loopback redirect, PKCE) and the HTTP client for the YouTube Data API.
// The access token goes in the Authorization header only. Base URLs can be replaced for tests only.
import { createHash, randomBytes } from 'node:crypto';
import { addSecret, redact } from '../config/redact.ts';
import type { GoogleClient } from '../config/secrets.ts';
import type { Hold } from './platform.ts';

export interface GoogleUrls {
  auth: string;
  token: string;
  // https://www.googleapis.com/youtube/v3
  api: string;
  // https://www.googleapis.com/upload/youtube/v3
  upload: string;
}

export const GOOGLE_URLS: GoogleUrls = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://www.googleapis.com/youtube/v3',
  upload: 'https://www.googleapis.com/upload/youtube/v3',
};

// Tests: one local fake server serves every Google URL.
export function googleUrls(base?: string): GoogleUrls {
  if (!base) return GOOGLE_URLS;
  const b = base.replace(/\/$/, '');
  return { auth: `${b}/o/oauth2/v2/auth`, token: `${b}/token`, api: `${b}/youtube/v3`, upload: `${b}/upload/youtube/v3` };
}

export const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

export const YT_AUTH_TEXT = 'YouTube sign-in expired — Connect again in Accounts';
const CLIENT_TEXT = 'Google refused the client ID or secret (invalid_client) — check them in Accounts';
const TIMEOUT_MS = 60_000;
const NETWORK_RETRY_MS = 2_000;

const RATE_REASONS = new Set([
  'quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'uploadRateLimitExceeded', 'uploadLimitExceeded',
]);
const PERMISSION_REASONS = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'youtubeSignupRequired']);

export class GoogleError extends Error {
  status: number;
  reason: string;
  // Sign-in refused: the YouTube connection is marked invalid (Connect again).
  auth: boolean;
  // Not counted as an attempt (platform.ts Hold).
  hold: Hold | null;
  retryable: boolean;
  constructor(message: string, status: number, reason: string, o: { auth?: boolean; hold?: Hold | null; retryable?: boolean } = {}) {
    super(redact(message));
    this.status = status;
    this.reason = reason;
    this.auth = o.auth ?? false;
    this.hold = o.hold ?? (this.auth ? 'auth' : null);
    this.retryable = o.retryable ?? false;
  }
}

interface ApiErrorBody {
  error?: string | { code?: number; message?: string; status?: string; errors?: { reason?: string; message?: string }[] };
  error_description?: string;
}

export function toGoogleError(status: number, body: unknown): GoogleError {
  const b = (body && typeof body === 'object' ? body : {}) as ApiErrorBody;
  if (typeof b.error === 'string') {
    // Token endpoint: { error: "invalid_grant", error_description }.
    if (b.error === 'invalid_grant') return new GoogleError(YT_AUTH_TEXT, status, b.error, { auth: true });
    if (b.error === 'invalid_client' || b.error === 'unauthorized_client') return new GoogleError(CLIENT_TEXT, status, b.error, { hold: 'auth' });
    return new GoogleError(`Google sign-in error (${b.error}): ${b.error_description ?? ''}`.trim(), status, b.error);
  }
  const e = b.error ?? {};
  const reason = e.errors?.[0]?.reason ?? e.status ?? '';
  const text = (e.message ?? e.errors?.[0]?.message ?? `HTTP ${status}`).trim();
  if (status === 401) return new GoogleError(YT_AUTH_TEXT, status, reason || 'authError', { auth: true });
  if (RATE_REASONS.has(reason) || status === 429) return new GoogleError(`YouTube rate limit (${reason || status}): ${text}`, status, reason, { hold: 'rate', retryable: true });
  if (PERMISSION_REASONS.has(reason)) {
    return new GoogleError(`YouTube permission missing (${reason}): ${text} — Connect again in Accounts`, status, reason, { auth: true });
  }
  if (status >= 500) return new GoogleError(`YouTube temporary error (${status}${reason ? ` ${reason}` : ''}): ${text}`, status, reason, { retryable: true });
  return new GoogleError(`YouTube error (${status}${reason ? ` ${reason}` : ''}): ${text}`, status, reason);
}

export function networkError(e: unknown): GoogleError {
  if (e instanceof GoogleError) return e;
  const cause = (e as { cause?: { code?: string } }).cause?.code;
  const name = (e as Error).name === 'TimeoutError' ? 'timeout' : cause ?? 'no answer';
  return new GoogleError(`YouTube: network error (${name})`, 0, 'network', { retryable: true });
}

async function jsonOf(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

// ---- OAuth ----

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function pkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function authUrl(urls: GoogleUrls, clientId: string, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${urls.auth}?${q.toString()}`;
}

export interface TokenAnswer {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

async function tokenCall(urls: GoogleUrls, params: Record<string, string>, doFetch: typeof fetch = fetch): Promise<TokenAnswer> {
  let res: Response;
  try {
    res = await doFetch(urls.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError(e);
  }
  const json = (await jsonOf(res)) as TokenAnswer | null;
  if (!res.ok || !json || typeof json.access_token !== 'string') throw toGoogleError(res.status, json);
  addSecret(json.access_token);
  if (json.refresh_token) addSecret(json.refresh_token);
  return json;
}

export function exchangeCode(urls: GoogleUrls, client: GoogleClient, code: string, verifier: string, redirectUri: string): Promise<TokenAnswer> {
  return tokenCall(urls, {
    grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri,
    client_id: client.client_id, client_secret: client.client_secret,
  });
}

// Access tokens live 1 h. One cache per process, keyed by refresh token.
const cache = new Map<string, { token: string; until: number }>();

export function forgetAccessToken(refreshToken: string): void {
  cache.delete(refreshToken);
}

export interface GoogleApiOptions {
  urls: GoogleUrls;
  client: GoogleClient;
  refreshToken: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  // A sign-in error (invalid_grant, 401, missing permission).
  onAuth?: () => void;
}

export interface Answer {
  status: number;
  headers: Headers;
  json: unknown;
}

// Authorized calls. A 401 gets one new access token and one more try (nothing was done by the refused call).
export class GoogleApi {
  readonly urls: GoogleUrls;
  private o: GoogleApiOptions;
  private doFetch: typeof fetch;

  constructor(o: GoogleApiOptions) {
    this.o = o;
    this.urls = o.urls;
    this.doFetch = o.fetch ?? fetch;
    addSecret(o.refreshToken);
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  sleep(ms: number): Promise<void> {
    return (this.o.sleep ?? ((t) => new Promise((r) => setTimeout(r, t))))(ms);
  }

  async accessToken(force = false): Promise<string> {
    const hit = cache.get(this.o.refreshToken);
    if (!force && hit && hit.until > this.now()) return hit.token;
    try {
      const r = await tokenCall(this.urls, {
        grant_type: 'refresh_token', refresh_token: this.o.refreshToken,
        client_id: this.o.client.client_id, client_secret: this.o.client.client_secret,
      }, this.doFetch);
      cache.set(this.o.refreshToken, { token: r.access_token, until: this.now() + Math.max(60, Number(r.expires_in) - 60) * 1000 });
      return r.access_token;
    } catch (e) {
      if (e instanceof GoogleError && e.auth) this.o.onAuth?.();
      throw e;
    }
  }

  // One HTTP call with the Authorization header. Answers of any status come back; network errors throw.
  async raw(method: string, url: string, init: { headers?: Record<string, string>; body?: Uint8Array | string } = {}): Promise<Answer> {
    for (let i = 0; ; i++) {
      const token = await this.accessToken(i > 0);
      let res: Response;
      try {
        res = await this.doFetch(url, {
          method,
          headers: { ...init.headers, Authorization: `Bearer ${token}` },
          body: init.body as BodyInit | undefined,
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw networkError(e);
      }
      if (res.status === 401 && i === 0) {
        await res.arrayBuffer().catch(() => undefined);
        continue;
      }
      return { status: res.status, headers: res.headers, json: await jsonOf(res) };
    }
  }

  // A non-2xx answer as an error; a sign-in error also marks the connection.
  fail(status: number, json: unknown): never {
    const e = toGoogleError(status, json);
    if (e.auth) this.o.onAuth?.();
    throw e;
  }

  // JSON call; non-2xx → GoogleError. GET gets one short retry on a network error.
  async call<T>(method: string, url: string, init: { headers?: Record<string, string>; body?: Uint8Array | string } = {}): Promise<T> {
    const tries = method === 'GET' ? 2 : 1;
    for (let i = 1; ; i++) {
      let a: Answer;
      try {
        a = await this.raw(method, url, init);
      } catch (e) {
        const g = networkError(e);
        if (g.reason === 'network' && i < tries) {
          await this.sleep(NETWORK_RETRY_MS);
          continue;
        }
        throw g;
      }
      if (a.status < 200 || a.status > 299) this.fail(a.status, a.json);
      return a.json as T;
    }
  }

  get<T>(path: string, query: Record<string, string>): Promise<T> {
    return this.call<T>('GET', `${this.urls.api}/${path}?${new URLSearchParams(query).toString()}`);
  }
}

// ---- YouTube reads ----

export interface Channel {
  id: string;
  title: string;
  uploads: string;
}

export async function myChannel(api: GoogleApi): Promise<Channel> {
  const r = await api.get<{ items?: { id?: string; snippet?: { title?: string }; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>(
    'channels', { part: 'snippet,contentDetails', mine: 'true' });
  const c = r.items?.[0];
  if (!c?.id) throw new GoogleError('This Google account has no YouTube channel', 404, 'noChannel');
  return { id: c.id, title: c.snippet?.title ?? '', uploads: c.contentDetails?.relatedPlaylists?.uploads ?? '' };
}

export interface PlaylistVideo {
  videoId: string;
  title: string;
  // When the video was added to the playlist (= uploaded, for the uploads playlist).
  publishedAt: string;
}

export async function latestUploads(api: GoogleApi, playlist: string): Promise<PlaylistVideo[]> {
  const r = await api.get<{ items?: { snippet?: { title?: string; publishedAt?: string; resourceId?: { videoId?: string } } }[] }>(
    'playlistItems', { part: 'snippet', playlistId: playlist, maxResults: '50' });
  return (r.items ?? []).flatMap((it) => {
    const s = it.snippet;
    return s?.resourceId?.videoId ? [{ videoId: s.resourceId.videoId, title: s.title ?? '', publishedAt: s.publishedAt ?? '' }] : [];
  });
}
