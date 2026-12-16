import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PASSWORD, start } from './web.helpers.ts';

const form = (o: Record<string, string>) => new URLSearchParams(o);

test('first run: password, media folder (created), language → settings.yaml, then the Setup page', async (t) => {
  const s = await start(t);
  let res = await s.fetch('/setup');
  const html = await res.text();
  assert.match(html, /name="media"[^>]*dir="auto"/);
  assert.ok(html.includes(`value="${join(s.home, 'media')}"`), 'prefilled with the current media folder');
  assert.match(html, /<option value="en" selected>/);

  const media = join(s.home, 'Videos', 'MediaPoster');
  res = await s.fetch('/setup', { method: 'POST', body: form({ password: PASSWORD, confirm: PASSWORD, media, language: 'he' }) });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/#/setup');
  assert.ok(existsSync(media));
  const yaml = readFileSync(join(s.home, 'settings.yaml'), 'utf8');
  assert.match(yaml, /language: he/);
  assert.equal(s.web.ctx.load().settings.paths.media, media);
  assert.equal(s.web.ctx.auth.hasPassword, true);

  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  res = await s.fetch('/', { headers: { Cookie: cookie } });
  assert.match(await res.text(), /<html lang="he" dir="rtl">/);
});

test('first run: a relative folder is refused, nothing is saved, the form keeps the values', async (t) => {
  const s = await start(t);
  const res = await s.fetch('/setup', {
    method: 'POST', body: form({ password: PASSWORD, confirm: PASSWORD, media: 'Videos\\MediaPoster', language: 'ar' }),
  });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /role="alert"/);
  assert.ok(html.includes('value="Videos\\MediaPoster"'));
  assert.match(html, /<option value="ar" selected>/);
  assert.equal(s.web.ctx.auth.hasPassword, false);
  assert.equal(existsSync(join(s.home, 'settings.yaml')), false);
});

test('first run: an unknown language is refused', async (t) => {
  const s = await start(t);
  const res = await s.fetch('/setup', {
    method: 'POST', body: form({ password: PASSWORD, confirm: PASSWORD, media: join(s.home, 'm'), language: 'fr' }),
  });
  assert.equal(res.status, 400);
  assert.equal(s.web.ctx.auth.hasPassword, false);
  assert.equal(existsSync(join(s.home, 'm')), false);
});
