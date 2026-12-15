import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { googleClient, readSecrets, secretsPath, setYtInvalid, ytSecret } from '../src/config/secrets.ts';
import { forgetAccessToken } from '../src/platforms/google.ts';
import { startFakeGoogle } from './fakeGoogle.ts';
import { rawGet, start } from './web.helpers.ts';

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  let now = Date.parse('2026-12-15T10:00:00Z');
  const google = await startFakeGoogle({ now: () => new Date(now) });
  t.after(() => google.close());
  const clips: string[] = [];
  const w = await start(t, undefined, undefined, undefined, {
    googleBase: google.url,
    makeTestClip: async (file) => { clips.push(file); writeFileSync(file, Buffer.alloc(300 * 1024, 7)); },
  });
  w.web.ctx.now = () => new Date(now);
  assert.equal((await w.api('POST', '/api/profiles', { id: 'cooking' })).status, 200);
  const data = join(w.home, 'data');
  const saveClient = () => w.api('PUT', '/api/youtube/client', { client_id: google.client.id, client_secret: google.client.secret });
  const clock = { add: (ms: number) => { now += ms; } };
  return { google, w, data, saveClient, clips, clock };
}

// Like the browser after Google consent: no cookie (SameSite=Strict is not sent cross-site), no Origin.
const visit = (url: string) => fetch(url, { redirect: 'manual' });

test('Google client: validated, saved in secrets.json, the secret never comes back', async (t) => {
  const { google, w, data, saveClient } = await setup(t);
  assert.equal((await w.api('PUT', '/api/youtube/client', { client_id: 'nope', client_secret: 'x' })).json.code, 'badClientId');
  assert.equal((await w.api('PUT', '/api/youtube/client', { client_id: google.client.id, client_secret: 'x' })).json.code, 'badClientSecret');
  assert.equal((await saveClient()).status, 200);
  assert.equal(googleClient(data)!.client_secret, google.client.secret);
  const view = await w.api('GET', '/api/youtube');
  assert.deepEqual(view.json.client, { set: true, clientId: google.client.id });
  assert.equal(view.json.quota.uploadsMax, 100);
  assert.equal(view.json.quota.unitsMax, 10000);
  assert.ok(!JSON.stringify(view.json).includes(google.client.secret));
});

test('Connect: PKCE + state → consent → callback without cookie → channel saved; state is single use', async (t) => {
  const { google, w, data, saveClient } = await setup(t);
  assert.equal((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.code, 'noGoogleClient');
  await saveClient();
  const r = await w.api('POST', '/api/profiles/cooking/youtube/connect');
  assert.equal(r.status, 200);
  const auth = new URL(r.json.url);
  assert.equal(`${auth.origin}${auth.pathname}`, `${google.url}/o/oauth2/v2/auth`);
  assert.equal(auth.searchParams.get('redirect_uri'), `${w.base}/oauth/google/callback`);
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly');
  assert.equal(auth.searchParams.get('access_type'), 'offline');
  assert.ok((auth.searchParams.get('state') ?? '').length >= 40);

  const back = google.consent(r.json.url);
  const res = await visit(back);
  const html = await res.text();
  assert.equal(res.status, 200, html);
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /http-equiv="refresh" content="3;url=\/#\/accounts"/);
  assert.match(html, /Cooking Channel/);
  const s = ytSecret(data, 'cooking')!;
  assert.equal(s.channel_id, google.channel.id);
  assert.equal(s.uploads_playlist, google.channel.uploads);
  assert.match(s.refresh_token, /^1\/\/fake-refresh-/);
  assert.match(readFileSync(join(w.media, 'cooking', 'profile.yaml'), 'utf8'), new RegExp(`channel: "?${google.channel.id}"?`));
  const token = google.requests.find((q) => q.path === '/token')!;
  assert.equal(token.form.grant_type, 'authorization_code');
  assert.ok(token.form.code_verifier.length >= 43);

  const again = await visit(back);
  assert.equal(again.status, 400, 'state used once');
  assert.match(await again.text(), /not valid any more/);

  const view = (await w.api('GET', '/api/youtube')).json;
  assert.deepEqual({ ...view.profiles[0], savedAt: null }, {
    profile: 'cooking', connected: true, channelId: google.channel.id, channelTitle: 'Cooking Channel', invalidSince: null, savedAt: null,
  });
  for (const path of ['/api/youtube', '/api/profiles', '/api/events', '/api/queue']) {
    const text = await (await w.fetch(path, { headers: { Cookie: await w.login() } })).text();
    assert.ok(!text.includes(s.refresh_token) && !text.includes(google.client.secret) && !text.includes('ya29.'), path);
  }
  const events = (await w.api('GET', '/api/events')).json.map((e: { message: string }) => e.message);
  assert.ok(events.includes(`YouTube connected: Cooking Channel (${google.channel.id})`));
});

test('callback: unknown, expired, cancelled states and a wrong Host are refused; nothing saved', async (t) => {
  const { google, w, data, saveClient, clock } = await setup(t);
  await saveClient();
  assert.equal((await visit(`${w.base}/oauth/google/callback?state=madeup&code=4/x`)).status, 400);
  assert.equal((await visit(`${w.base}/oauth/google/callback`)).status, 400);

  const late = google.consent((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url);
  clock.add(11 * 60_000);
  assert.equal((await visit(late)).status, 400, 'older than 10 min');

  const cancel = new URL((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url);
  const deny = `${w.base}/oauth/google/callback?state=${cancel.searchParams.get('state')}&error=access_denied`;
  const res = await visit(deny);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /cancelled/);

  const ok = google.consent((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url);
  const u = new URL(ok);
  assert.equal(await rawGet(w.base, `${u.pathname}${u.search}`, 'evil.example:80'), 403);
  assert.equal(ytSecret(data, 'cooking'), null);
  assert.equal(google.requests.filter((q) => q.path === '/token').length, 0);
});

test('callback: a missing permission or no refresh token → not connected', async (t) => {
  const { google, w, data, saveClient } = await setup(t);
  await saveClient();
  google.opts.grant = ['https://www.googleapis.com/auth/youtube.readonly'];
  const res = await visit(google.consent((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url));
  assert.equal(res.status, 400);
  assert.match(await res.text(), /permission missing/);
  google.opts.grant = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
  google.opts.noRefresh = true;
  assert.equal((await visit(google.consent((await w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url))).status, 502);
  assert.equal(ytSecret(data, 'cooking'), null);
});

async function connected(t: { after: (fn: () => Promise<void>) => void }) {
  const s = await setup(t);
  await s.saveClient();
  await visit(s.google.consent((await s.w.api('POST', '/api/profiles/cooking/youtube/connect')).json.url));
  forgetAccessToken(ytSecret(s.data, 'cooking')!.refresh_token);
  return s;
}

test('Test connection: 1 unit; clears an invalid mark; a revoked sign-in marks it', async (t) => {
  const { google, w, data } = await connected(t);
  setYtInvalid(data, 'cooking', new Date());
  const r = await w.api('POST', '/api/profiles/cooking/youtube/test');
  assert.equal(r.status, 200);
  assert.equal(r.json.channelTitle, 'Cooking Channel');
  assert.equal(r.json.quota.units, 2, 'channels.list at connect + at test');
  assert.equal(ytSecret(data, 'cooking')!.invalid_since ?? null, null);
  const rt = ytSecret(data, 'cooking')!.refresh_token;
  forgetAccessToken(rt);
  google.opts.refreshFail.add(rt);
  const bad = await w.api('POST', '/api/profiles/cooking/youtube/test');
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'ytAuth');
  assert.equal(bad.json.error, 'YouTube sign-in expired — Connect again in Accounts');
  assert.ok(ytSecret(data, 'cooking')!.invalid_since);
  assert.ok(!JSON.stringify(bad.json).includes(rt));
});

test('Test upload: private 3 s clip, 1 upload counted, URL back, clip file removed', async (t) => {
  const { google, w, clips } = await connected(t);
  const r = await w.api('POST', '/api/profiles/cooking/youtube/test-upload');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const v = google.videos[0];
  assert.equal(r.json.url, `https://youtu.be/${v.id}`);
  assert.equal(v.privacy, 'private');
  assert.match(v.title, /^Media Poster test upload /);
  assert.equal(r.json.quota.uploads, 1);
  assert.equal(clips.length, 1);
  assert.throws(() => readFileSync(clips[0]));
});

test('Disconnect removes the sign-in; remove client', async (t) => {
  const { w, data } = await connected(t);
  const del = await w.api('DELETE', '/api/profiles/cooking/youtube');
  assert.equal(del.json.connected, false);
  assert.equal(ytSecret(data, 'cooking'), null);
  assert.ok(!readFileSync(secretsPath(data), 'utf8').includes('fake-refresh'));
  assert.equal((await w.api('POST', '/api/profiles/cooking/youtube/test')).json.code, 'noYoutube');

  assert.equal((await w.api('PUT', '/api/youtube/audit', { approved: true })).status, 404, 'no audit setting any more');

  await w.api('DELETE', '/api/youtube/client');
  assert.equal(readSecrets(data).google, undefined);
});

test('Queue: a connected YouTube queue has an adapter and is not blocked', async (t) => {
  const { w } = await connected(t);
  const res = await w.api('POST', '/api/queue/cooking/youtube/2026-12-15_143005-01/post-now');
  assert.equal(res.status, 404, 'no such group yet');
  const list = (await w.api('GET', '/api/queue')).json;
  const yt = list.queues.find((q: { platform: string }) => q.platform === 'youtube');
  assert.equal(yt.adapter, true);
  assert.equal(yt.blocked, null);
});
