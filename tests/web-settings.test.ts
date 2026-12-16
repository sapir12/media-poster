import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProfile } from '../src/config/profile.ts';
import { slotForm, slotsBody } from '../src/web/client/slotRules.ts';
import { write } from './helpers.ts';
import { start } from './web.helpers.ts';

const PROFILE = '# my notes\nname: cooking\ninstagram:\n  account: "178"\n';

test('profile settings save writes profile.yaml', async (t) => {
  const s = await start(t);
  const file = join(s.media, 'cooking', 'profile.yaml');
  write(file, PROFILE);
  const body = {
    instagram: { slots: { at: ['09:00', '18:00'], days: ['sun', 'mon'] } },
    youtube: { slots: { every: '72h' } },
    templates: { caption: ['{slug} #cooking', 'יום בים'], title: ['{slug}'], description: [''] },
    defaults: { youtube_privacy: 'unlisted', youtube_category: 24, made_for_kids: true },
  };
  const res = await s.api('PUT', '/api/profiles/cooking/settings', body);
  assert.equal(res.status, 200);
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^# my notes\n/);
  assert.match(text, /\n  slots: \{at: \["09:00", "18:00"\], days: \[sun, mon\]\}\n/);
  assert.match(text, /\n  slots: \{every: "72h"\}\n/);
  const p = parseProfile(text, 'cooking');
  assert.equal(p.instagram.account, '178');
  assert.deepEqual(p.instagram.slots, { at: ['09:00', '18:00'], days: ['sun', 'mon'] });
  assert.deepEqual(p.youtube.slots, { every: '72h' });
  assert.deepEqual(p.templates.caption, ['{slug} #cooking', 'יום בים']);
  assert.deepEqual(p.defaults, { youtube_privacy: 'unlisted', youtube_category: 24, made_for_kids: true });
  assert.deepEqual(res.json.profile, p);
});

test('invalid settings return the field path and write nothing', async (t) => {
  const s = await start(t);
  const file = join(s.media, 'cooking', 'profile.yaml');
  write(file, PROFILE);
  const cases: [unknown, string][] = [
    [{ instagram: { slots: { at: ['09:00', '25:00'], days: ['sun'] } } }, 'instagram.slots.at[1]'],
    [{ youtube: { slots: { every: 'soon' } } }, 'youtube.slots.every'],
    [{ templates: { caption: [] } }, 'templates.caption'],
    [{ defaults: { youtube_privacy: 'secret' } }, 'defaults.youtube_privacy'],
    [{ defaults: { youtube_category: 'x' } }, 'defaults.youtube_category'],
    [{ instagram: 'x' }, 'instagram'],
  ];
  for (const [body, field] of cases) {
    const res = await s.api('PUT', '/api/profiles/cooking/settings', body);
    assert.equal(res.status, 400, field);
    assert.equal(res.json.field, field);
    assert.ok(res.json.error.startsWith(field), res.json.error);
    assert.equal(readFileSync(file, 'utf8'), PROFILE);
  }
  assert.equal((await s.api('PUT', '/api/profiles/nope/settings', {})).status, 404);
});

test('accounts save and new profile', async (t) => {
  const s = await start(t);
  const created = await s.api('POST', '/api/profiles', { id: 'travel' });
  assert.equal(created.status, 200);
  const file = join(s.media, 'travel', 'profile.yaml');
  assert.equal(existsSync(file), true);
  const p = parseProfile(readFileSync(file, 'utf8'), 'travel');
  assert.equal(p.name, 'travel');
  assert.deepEqual(p.youtube.slots, { every: '72h' });

  assert.equal((await s.api('POST', '/api/profiles', { id: 'travel' })).json.code, 'profileExists');
  const bad = await s.api('POST', '/api/profiles', { id: '../x' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.field, 'id');

  const saved = await s.api('PUT', '/api/profiles/travel/accounts', { instagram: { account: '1784' }, youtube: { channel: 'UCabc' } });
  assert.equal(saved.status, 200);
  const after = parseProfile(readFileSync(file, 'utf8'), 'travel');
  assert.equal(after.instagram.account, '1784');
  assert.equal(after.youtube.channel, 'UCabc');

  const wrong = await s.api('PUT', '/api/profiles/travel/accounts', { instagram: { account: 5 } });
  assert.equal(wrong.json.field, 'instagram.account');
});

test('global settings: language and fit threshold', async (t) => {
  const s = await start(t);
  write(join(s.home, 'settings.yaml'), '# keep\nfit_crop_max: 0.2\n');
  const story = { story_images_as_video: true, image_video_seconds: 6 };
  assert.deepEqual((await s.api('GET', '/api/settings')).json, { language: 'en', fit_crop_max: 0.2, ...story });

  const res = await s.api('PUT', '/api/settings', { language: 'he', fit_crop_max: 0.3 });
  assert.deepEqual(res.json, { language: 'he', fit_crop_max: 0.3, ...story });
  assert.equal(readFileSync(join(s.home, 'settings.yaml'), 'utf8'), '# keep\nfit_crop_max: 0.3\nlanguage: he\n');

  const bad = await s.api('PUT', '/api/settings', { fit_crop_max: 2 });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.field, 'fit_crop_max');
  const badSecs = await s.api('PUT', '/api/settings', { image_video_seconds: 61 });
  assert.equal(badSecs.status, 400);
  assert.equal(badSecs.json.field, 'instagram.image_video_seconds');

  const page = await s.fetch('/', { headers: { Cookie: await s.login() } });
  assert.match(await page.text(), /<html lang="he" dir="rtl">/);
});

test('slot editor body becomes profile.yaml slots', async (t) => {
  const s = await start(t);
  const file = join(s.media, 'cooking', 'profile.yaml');
  write(file, PROFILE);
  const every = slotsBody({ ...slotForm(null), mode: 'every', hours: 8 });
  const at = slotsBody({ ...slotForm(null), times: ['09:30', '21:00'], days: ['fri', 'sat'] });
  const res = await s.api('PUT', '/api/profiles/cooking/settings', { instagram: { slots: at }, youtube: { slots: every } });
  assert.equal(res.status, 200);
  const text = readFileSync(file, 'utf8');
  assert.match(text, /\n  slots: \{at: \["09:30", "21:00"\], days: \[fri, sat\]\}\n/);
  assert.match(text, /\n  slots: \{every: "8h"\}\n/);

  const bad = await s.api('PUT', '/api/profiles/cooking/settings', { youtube: { slots: slotsBody({ ...slotForm(null), mode: 'every', hours: 0 }) } });
  assert.equal(bad.json.field, 'youtube.slots.every');
  const none = await s.api('PUT', '/api/profiles/cooking/settings', { instagram: { slots: slotsBody({ ...slotForm(null), times: [''] }) } });
  assert.equal(none.json.field, 'instagram.slots.at');
});
