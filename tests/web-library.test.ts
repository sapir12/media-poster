import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fakeProbe, image, video, write } from './helpers.ts';
import { start } from './web.helpers.ts';

const PROFILE = 'name: cooking\ninstagram:\n  account: "178"\nyoutube:\n  channel: "UCx"\n';
const A = '2026-12-15_143005-01_sea';
const B = '2026-12-15_143005-02';

async function fixture(t: Parameters<typeof start>[0]) {
  const s = await start(t, fakeProbe({ 'a.mp4': video(1080, 1920, 20), 'p.jpg': image(1080, 1080) }));
  const profile = join(s.media, 'cooking');
  write(join(profile, 'profile.yaml'), PROFILE);
  write(join(profile, A, 'a.mp4'), 'x');
  write(join(profile, B, 'p.jpg'), 'x');
  write(join(profile, 'bad-name', 'x.jpg'), 'x');
  return { s, profile };
}

test('rescan runs plan and lists groups with states', async (t) => {
  const { s } = await fixture(t);
  const before = await s.api('GET', '/api/library');
  assert.equal(before.json[0].groups[0].platforms.instagram, null);

  const { status, json } = await s.api('POST', '/api/library/rescan');
  assert.equal(status, 200);
  assert.equal(json.length, 1);
  const p = json[0];
  assert.equal(p.id, 'cooking');
  assert.equal(p.error, null);
  assert.deepEqual(p.groups.map((g: { folder: string }) => g.folder), [A, B, 'bad-name']);
  assert.equal(p.groups[0].id, '2026-12-15_143005-01');
  assert.equal(p.groups[0].platforms.instagram.state, 'pending');
  assert.equal(p.groups[0].platforms.youtube.state, 'pending');
  assert.equal(p.groups[1].platforms.instagram.state, 'pending');
  assert.equal(p.groups[1].platforms.youtube, null);
  assert.match(p.groups[2].error, /does not match/);

  const open = await s.api('GET', `/api/library/cooking/${encodeURIComponent(A)}`);
  assert.equal(open.status, 200);
  assert.equal(open.json.readme, null);
  assert.match(open.json.configs.instagram, /"type": "reel"/);
  assert.match(open.json.configs.youtube, /"type": "short"/);
});

test('delete moves the group to .trash', async (t) => {
  const { s, profile } = await fixture(t);
  await s.api('POST', '/api/library/rescan');
  const res = await s.api('DELETE', `/api/library/cooking/${encodeURIComponent(A)}`);
  assert.equal(res.status, 200);
  assert.equal(res.json.trashed, A);
  assert.equal(existsSync(join(profile, A)), false);
  assert.equal(existsSync(join(profile, '.trash', A, 'a.mp4')), true);

  const list = await s.api('GET', '/api/library');
  assert.deepEqual(list.json[0].groups.map((g: { folder: string }) => g.folder), [B, 'bad-name']);

  write(join(profile, A, 'a.mp4'), 'x');
  const again = await s.api('DELETE', `/api/library/cooking/${encodeURIComponent(A)}`);
  assert.equal(again.json.trashed, `${A}~2`);
});

test('delete refuses a group that is posting, and bad names', async (t) => {
  const { s, profile } = await fixture(t);
  s.web.ctx.store.setState({ profile: 'cooking', groupId: '2026-12-15_143005-01', platform: 'instagram' }, 'uploading', null);
  const busy = await s.api('DELETE', `/api/library/cooking/${encodeURIComponent(A)}`);
  assert.equal(busy.status, 409);
  assert.equal(busy.json.code, 'groupBusy');
  assert.equal(existsSync(join(profile, A)), true);

  assert.equal((await s.api('DELETE', '/api/library/cooking/.trash')).status, 400);
  assert.equal((await s.api('DELETE', '/api/library/cooking/..%5Ccooking')).status, 400);
  assert.equal((await s.api('GET', '/api/library/cooking/nope')).status, 404);
});

test('off reasons and broken folders', async (t) => {
  const { s, profile } = await fixture(t);
  write(join(profile, '2026-12-15_143005-03', 'README.md'), '---\nyoutube: off\n---\n');
  write(join(profile, '2026-12-15_143005-03', 'a.mp4'), 'x');
  write(join(profile, '2026-12-15_143005-04', 'p.jpg'), 'x');
  write(join(profile, '2026-12-15_143005-04', 'a.mp4'), 'x');
  write(join(profile, '2026-12-15_143005-01_dup', 'a.mp4'), 'x');
  write(join(s.media, 'travel', 'profile.yaml'), 'instagram:\n  account: "1"\n');
  write(join(s.media, 'travel', B, 'a.mp4'), 'x');
  const { json } = await s.api('POST', '/api/library/rescan');
  const by = (p: number, folder: string) => json[p].groups.find((g: { folder: string }) => g.folder === folder);

  assert.deepEqual(by(0, B).offReasons, { instagram: null, youtube: 'YouTube accepts video only' });
  assert.deepEqual(by(0, '2026-12-15_143005-03').offReasons, { instagram: null, youtube: 'off in README.md' });
  assert.deepEqual(by(0, '2026-12-15_143005-04').offReasons, { instagram: null, youtube: 'groups of 2+ files are Instagram only' });
  assert.deepEqual(by(1, B).offReasons, { instagram: null, youtube: 'not connected in profile.yaml' });
  assert.equal(by(1, B).platforms.instagram.state, 'pending');

  for (const folder of ['bad-name', A, '2026-12-15_143005-01_dup']) {
    const g = by(0, folder);
    assert.equal(g.broken, true, folder);
    assert.ok(g.error, folder);
    assert.deepEqual(g.platforms, { instagram: null, youtube: null });
  }
  assert.equal(by(0, B).broken, false);
});
