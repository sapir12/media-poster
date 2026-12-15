// YouTube on the Accounts page (DESIGN §14.2): Google client, Connect (OAuth loopback + PKCE), Disconnect,
// Test connection, Test upload (private), quota used today. Tokens never go to the browser.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { redact } from '../config/redact.ts';
import {
  googleClient, setGoogleClient, setYtInvalid, setYtSecret, ytSecret, type GoogleClient, type YtSecret,
} from '../config/secrets.ts';
import {
  authUrl, exchangeCode, forgetAccessToken, GoogleApi, GoogleError, googleUrls, myChannel, pkce, SCOPES,
} from '../platforms/google.ts';
import { youtubeAdapter } from '../platforms/registry.ts';
import { COST, QuotaLedger } from '../platforms/ytQuota.ts';
import { localText } from '../publish/time.ts';
import type { WebContext } from './context.ts';
import { HttpError } from './http.ts';
import { bodyObj } from './input.ts';
import { existingDir } from './paths.ts';
import { listProfiles, saveAccounts } from './profiles.ts';
import type { Req, Router } from './router.ts';
import type { YtAccountView, YtOverview, YtTestResult, YtUploadResult } from './types.ts';

export const CALLBACK_PATH = '/oauth/google/callback';
const STATE_TTL_MS = 10 * 60_000;
const MAX_STATES = 50;
const CLIENT_ID = /^[\w.-]{10,200}\.apps\.googleusercontent\.com$/;
const CLIENT_SECRET = /^[\x21-\x7e]{8,200}$/;

const run = promisify(execFile);

// A short vertical test clip (3 s, picture + tone).
export async function ffmpegTestClip(file: string): Promise<void> {
  await run('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-shortest',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file,
  ], { windowsHide: true, timeout: 120_000 });
}

interface Pending {
  profile: string;
  verifier: string;
  redirectUri: string;
  expires: number;
}

// One state per Connect click: random, single use, 10 min, kept in this process only.
export class OAuthStates {
  private m = new Map<string, Pending>();

  create(p: Omit<Pending, 'expires'>, nowMs: number): string {
    for (const [k, v] of this.m) if (v.expires <= nowMs) this.m.delete(k);
    while (this.m.size >= MAX_STATES) this.m.delete(this.m.keys().next().value!);
    const state = randomBytes(32).toString('base64url');
    this.m.set(state, { ...p, expires: nowMs + STATE_TTL_MS });
    return state;
  }

  take(state: string, nowMs: number): Pending | null {
    const p = this.m.get(state);
    this.m.delete(state);
    return p && p.expires > nowMs ? p : null;
  }
}

export function ytView(profile: string, s: YtSecret | null): YtAccountView {
  return {
    profile,
    connected: s !== null,
    channelId: s?.channel_id ?? '',
    channelTitle: s?.channel_title ?? '',
    invalidSince: s?.invalid_since ?? null,
    savedAt: s?.saved_at ?? null,
  };
}

function googleFail(e: unknown): never {
  if (e instanceof GoogleError) {
    if (e.auth) throw new HttpError(400, 'ytAuth', e.message);
    if (e.hold === 'rate') throw new HttpError(429, 'youtube', e.message);
    throw new HttpError(502, 'youtube', e.message);
  }
  throw e;
}

export interface CallbackResult {
  status: number;
  ok: boolean;
  // English text; the page shows it translated.
  message: string;
}

export interface YoutubeRoutes {
  callback(url: URL): Promise<CallbackResult>;
}

export function registerYoutube(r: Router, ctx: WebContext): YoutubeRoutes {
  const states = new OAuthStates();
  const settings = () => ctx.load().settings;
  const data = () => settings().paths.data;
  const urls = () => googleUrls(ctx.googleBase);
  const warn = (m: string) => ctx.store.logEvent({}, 'warn', m);
  const ledger = () => new QuotaLedger(ctx.store, settings().youtube, ctx.now);
  const profileOf = (q: Req): string => {
    existingDir(ctx.media(), q.params[0], 'profile');
    return q.params[0];
  };
  const client = (): GoogleClient => {
    const c = googleClient(data());
    if (!c) throw new HttpError(409, 'noGoogleClient', 'save the Google client ID and secret first');
    return c;
  };
  const apiFor = (profile: string, s: YtSecret): GoogleApi => new GoogleApi({
    urls: urls(), client: client(), refreshToken: s.refresh_token, now: () => ctx.now().getTime(),
    onAuth: () => { setYtInvalid(data(), profile, ctx.now(), warn); },
  });
  const secretOf = (profile: string): YtSecret => {
    const s = ytSecret(data(), profile);
    if (!s) throw new HttpError(409, 'noYoutube', 'no YouTube account connected for this profile');
    return s;
  };
  let uploading = false;

  r.on('GET', '/api/youtube', (): YtOverview => {
    const c = googleClient(data());
    return {
      client: { set: c !== null, clientId: c?.client_id ?? '' },
      quota: ledger().use(),
      testUploadCost: COST.insert,
      profiles: listProfiles(ctx.media()).map((p) => ytView(p.id, ytSecret(data(), p.id))),
    };
  });

  r.on('PUT', '/api/youtube/client', (q) => {
    const b = bodyObj(q.body);
    const id = typeof b.client_id === 'string' ? b.client_id.trim() : '';
    const secret = typeof b.client_secret === 'string' ? b.client_secret.trim() : '';
    if (!CLIENT_ID.test(id)) throw new HttpError(400, 'badClientId', 'client_id: ends with .apps.googleusercontent.com', 'client_id');
    if (!CLIENT_SECRET.test(secret)) throw new HttpError(400, 'badClientSecret', 'client_secret: paste the whole secret', 'client_secret');
    setGoogleClient(data(), { client_id: id, client_secret: secret, saved_at: ctx.now().toISOString() }, warn);
    ctx.store.logEvent({ platform: 'youtube' }, 'info', 'Google client saved');
    return { set: true, clientId: id };
  });

  r.on('DELETE', '/api/youtube/client', () => {
    setGoogleClient(data(), null, warn);
    ctx.store.logEvent({ platform: 'youtube' }, 'info', 'Google client removed');
    return { set: false, clientId: '' };
  });

  // Starts Connect: the browser opens the returned Google address in the same tab.
  r.on('POST', '/api/profiles/:id/youtube/connect', (q) => {
    const profile = profileOf(q);
    const c = client();
    const host = q.raw.headers.host ?? '';
    const redirectUri = `http://${host}${CALLBACK_PATH}`;
    const { verifier, challenge } = pkce();
    const state = states.create({ profile, verifier, redirectUri }, ctx.now().getTime());
    return { url: authUrl(urls(), c.client_id, redirectUri, state, challenge) };
  });

  r.on('POST', '/api/profiles/:id/youtube/test', async (q): Promise<YtTestResult> => {
    const profile = profileOf(q);
    const s = secretOf(profile);
    try {
      ledger().add('units', COST.list);
      const ch = await myChannel(apiFor(profile, s));
      if (ch.id !== s.channel_id) throw new HttpError(409, 'ytOtherChannel', 'this sign-in now gives another channel; Connect again');
      setYtSecret(data(), profile, { ...s, channel_title: ch.title, uploads_playlist: ch.uploads || s.uploads_playlist, invalid_since: null }, warn);
      if (s.invalid_since) ctx.store.logEvent({ profile, platform: 'youtube' }, 'info', 'YouTube sign-in works again');
      return { channelId: ch.id, channelTitle: ch.title, quota: ledger().use() };
    } catch (e) {
      return googleFail(e);
    }
  });

  r.on('DELETE', '/api/profiles/:id/youtube', (q) => {
    const profile = profileOf(q);
    const s = ytSecret(data(), profile);
    if (s) forgetAccessToken(s.refresh_token);
    setYtSecret(data(), profile, null, warn);
    ctx.store.logEvent({ profile, platform: 'youtube' }, 'info', 'YouTube disconnected');
    return ytView(profile, null);
  });

  // Connection test: one private 3 s clip, end to end.
  r.on('POST', '/api/profiles/:id/youtube/test-upload', async (q): Promise<YtUploadResult> => {
    const profile = profileOf(q);
    const s = secretOf(profile);
    if (s.invalid_since) throw new HttpError(409, 'ytAuth', 'YouTube sign-in expired — Connect again in Accounts');
    if (uploading) throw new HttpError(409, 'ytUploadBusy', 'a test upload is running');
    const adapter = youtubeAdapter(settings(), profile, { googleBase: ctx.googleBase, store: ctx.store, tz: ctx.tz, now: ctx.now, warn });
    if (!adapter) throw new HttpError(409, 'noGoogleClient', 'save the Google client ID and secret first');
    uploading = true;
    const dir = join(data(), 'test-upload');
    const file = join(dir, `clip-${process.pid}-${Date.now()}.mp4`);
    try {
      mkdirSync(dir, { recursive: true });
      await (ctx.makeTestClip ?? ffmpegTestClip)(file);
      const when = localText(ctx.now().toISOString(), ctx.tz);
      const res = await adapter.uploadFile(file, {
        title: `Media Poster test upload ${when}`, description: 'Test upload from Media Poster.', tags: [], categoryId: '22',
        privacyStatus: 'private', madeForKids: false,
      });
      ctx.store.logEvent({ profile, platform: 'youtube' }, 'info', `test upload (private): ${res.url}`);
      return { videoId: res.remoteId, url: res.url, quota: ledger().use() };
    } catch (e) {
      ctx.store.logEvent({ profile, platform: 'youtube' }, 'error', `test upload failed: ${redact((e as Error).message)}`);
      return googleFail(e);
    } finally {
      uploading = false;
      rmSync(file, { force: true });
    }
  });

  // Google sends the browser here. The session cookie is SameSite=Strict, so it does not come with this
  // cross-site navigation: the single-use state (made by a logged-in Connect click) is the proof instead.
  async function callback(url: URL): Promise<CallbackResult> {
    const nowMs = ctx.now().getTime();
    const pending = states.take(url.searchParams.get('state') ?? '', nowMs);
    const fail = (status: number, message: string): CallbackResult => {
      if (pending) ctx.store.logEvent({ profile: pending.profile, platform: 'youtube' }, 'error', message);
      return { status, ok: false, message: redact(message) };
    };
    if (!pending) return fail(400, 'This sign-in link is not valid any more. Start again with Connect in Accounts.');
    const denied = url.searchParams.get('error');
    if (denied) return fail(400, `Google sign-in was cancelled (${denied.slice(0, 60)})`);
    const code = url.searchParams.get('code');
    if (!code) return fail(400, 'This sign-in link is not valid any more. Start again with Connect in Accounts.');
    try {
      existingDir(ctx.media(), pending.profile, 'profile');
      const c = client();
      const tokens = await exchangeCode(urls(), c, code, pending.verifier, pending.redirectUri);
      if (!tokens.refresh_token) return fail(502, 'Google gave no refresh token; Connect again');
      const granted = new Set((tokens.scope ?? '').split(' '));
      if (!SCOPES.every((s) => granted.has(s))) {
        return fail(400, 'YouTube permission missing: tick every permission Google asks for, then Connect again');
      }
      const api = new GoogleApi({ urls: urls(), client: c, refreshToken: tokens.refresh_token, now: () => ctx.now().getTime() });
      ledger().add('units', COST.list);
      const ch = await myChannel(api);
      const secret: YtSecret = {
        refresh_token: tokens.refresh_token, channel_id: ch.id, channel_title: ch.title, uploads_playlist: ch.uploads,
        saved_at: ctx.now().toISOString(), invalid_since: null,
      };
      setYtSecret(data(), pending.profile, secret, warn);
      saveAccounts(ctx.media(), pending.profile, { youtube: { channel: ch.id } });
      const message = `YouTube connected: ${ch.title} (${ch.id})`;
      ctx.store.logEvent({ profile: pending.profile, platform: 'youtube' }, 'info', message);
      return { status: 200, ok: true, message };
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      return fail(e instanceof HttpError ? e.status : 502, `YouTube connect failed: ${text}`);
    }
  }

  return { callback };
}
