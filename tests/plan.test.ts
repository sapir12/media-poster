import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettings } from '../src/config/settings.ts';
import { open, type Store } from '../src/store/store.ts';
import type { Probe } from '../src/media/probe.ts';
import { inputHash } from '../src/plan/hash.ts';
import { groupIdFor } from '../src/plan/names.ts';
import { configPath, planAll, planProfile, type PlanContext } from '../src/plan/plan.ts';
import { fakeProbe, image, tempDir, video, write } from './helpers.ts';

const PROFILE = [
  'name: cooking',
  'instagram:',
  '  account: "17841400000000000"',
  'youtube:',
  '  channel: "UCxxxx"',
  'templates:',
  '  caption: ["{slug} #cooking"]',
  '  title: ["{slug} {date}"]',
  '',
].join('\n');

const README = [
  '---',
  'media: [a.mkv]',
  'instagram:',
  '  type: reel',
  '  caption: "יום בים #sea"',
  'youtube:',
  '  type: video',
  '  title: "יום בים"',
  '---',
  'Shot on the north beach.',
  '',
].join('\n');

const GROUP = '2026-12-15_143005-01_יום-בים';
const ID = '2026-12-15_143005-01';

interface Fixture {
  profileDir: string;
  store: Store;
  ctx: PlanContext;
  group: (folder?: string) => string;
}

function setup(t: { after: (fn: () => void) => void }, probe: Probe): Fixture {
  const root = tempDir(t);
  const profileDir = join(root, 'media', 'cooking');
  write(join(profileDir, 'profile.yaml'), PROFILE);
  const store = open(':memory:');
  t.after(() => store.close());
  const ctx = { settings: parseSettings('', root), settingsBytes: Buffer.alloc(0), store, probe };
  return { profileDir, store, ctx, group: (folder = GROUP) => join(profileDir, folder) };
}

const read = (file: string): string => readFileSync(file, 'utf8');
const states = (lines: { platform: string | null; state: string }[]): string[] => lines.map((l) => `${l.platform}:${l.state}`);

test('exact config bytes', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mkv': video(1920, 1080, 20) }));
  write(join(f.group(), 'README.md'), README);
  write(join(f.group(), 'a.mkv'), 'x');
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:pending', 'youtube:pending']);

  const hash = inputHash(
    readFileSync(join(f.group(), 'README.md')),
    [{ name: 'a.mkv', size: 1, mtimeMs: statSync(join(f.group(), 'a.mkv')).mtimeMs }],
    readFileSync(join(f.profileDir, 'profile.yaml')),
    Buffer.alloc(0));

  assert.equal(read(configPath(f.group(), 'instagram')), `{
  "caption": "יום בים #sea",
  "group": "${ID}",
  "inputHash": "${hash}",
  "items": [
    {
      "fit": "pad",
      "loss": 0.684,
      "src": "a.mkv",
      "target": "1080x1920",
      "upload": ".out/a.ig.mp4"
    }
  ],
  "platform": "instagram",
  "profile": "cooking",
  "share_to_feed": true,
  "thumb_offset_ms": 0,
  "type": "reel",
  "version": 1
}
`);
  assert.equal(read(configPath(f.group(), 'youtube')), `{
  "category": 22,
  "description": "",
  "group": "${ID}",
  "inputHash": "${hash}",
  "items": [
    {
      "fit": "none",
      "loss": 0,
      "src": "a.mkv",
      "target": "1920x1080",
      "upload": "a.mkv"
    }
  ],
  "made_for_kids": false,
  "platform": "youtube",
  "privacy": "public",
  "profile": "cooking",
  "tags": [],
  "thumbnail": null,
  "title": "יום בים",
  "type": "video",
  "version": 1
}
`);
});

test('defaults: no README, vertical video → short, templates filled', async (t) => {
  const f = setup(t, fakeProbe({ 'v.mp4': video(1080, 1920, 30) }));
  write(join(f.group('2026-12-15_143005-02_ים'), 'v.mp4'), 'x');
  await planAll(f.ctx);
  const ig = JSON.parse(read(configPath(f.group('2026-12-15_143005-02_ים'), 'instagram')));
  const yt = JSON.parse(read(configPath(f.group('2026-12-15_143005-02_ים'), 'youtube')));
  assert.equal(ig.type, 'reel');
  assert.equal(ig.caption, 'ים #cooking');
  assert.equal(yt.type, 'short');
  assert.equal(yt.title, 'ים 2026-12-15');
  assert.deepEqual(yt.items[0], { src: 'v.mp4', upload: 'v.mp4', fit: 'crop', target: '1080x1920', loss: 0 });
});

test('second run: identical bytes, no rewrite, no probe', async (t) => {
  const probe = fakeProbe({ 'a.mkv': video(1920, 1080, 20) });
  const f = setup(t, probe);
  write(join(f.group(), 'README.md'), README);
  write(join(f.group(), 'a.mkv'), 'x');
  await planAll(f.ctx);
  const file = configPath(f.group(), 'instagram');
  const before = read(file);
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(file, old, old);
  const calls = probe.calls;
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:pending', 'youtube:pending']);
  assert.equal(read(file), before);
  assert.equal(statSync(file).mtimeMs, old.getTime());
  assert.equal(probe.calls, calls);
});

test('pending config rewritten after README change; published config frozen', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mkv': video(1920, 1080, 20) }));
  write(join(f.group(), 'README.md'), README);
  write(join(f.group(), 'a.mkv'), 'x');
  await planAll(f.ctx);
  const ytBefore = read(configPath(f.group(), 'youtube'));
  f.store.setState({ profile: 'cooking', groupId: ID, platform: 'youtube' }, 'published', null);

  write(join(f.group(), 'README.md'), README.replace('#sea', '#beach').replace('title: "יום בים"', 'title: "new"'));
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:pending', 'youtube:published']);
  assert.equal(JSON.parse(read(configPath(f.group(), 'instagram'))).caption, 'יום בים #beach');
  assert.equal(read(configPath(f.group(), 'youtube')), ytBefore);
});

test('platform off → stale pending config deleted', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mkv': video(1920, 1080, 20) }));
  write(join(f.group(), 'README.md'), README);
  write(join(f.group(), 'a.mkv'), 'x');
  await planAll(f.ctx);
  assert.ok(existsSync(configPath(f.group(), 'youtube')));
  write(join(f.group(), 'README.md'), README.replace(/youtube:\n(  .*\n)+/, 'youtube: off\n'));
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:pending', 'youtube:off']);
  assert.equal(existsSync(configPath(f.group(), 'youtube')), false);
  assert.equal(f.store.getPost({ profile: 'cooking', groupId: ID, platform: 'youtube' }), undefined);
});

test('image group → no youtube.json; IG image clamped', async (t) => {
  const f = setup(t, fakeProbe({ 'p.png': image(1000, 2000) }));
  write(join(f.group(), 'p.png'), 'x');
  const lines = await planAll(f.ctx);
  assert.deepEqual(lines.map((l) => [l.platform, l.state, l.error]), [
    ['instagram', 'pending', null],
    ['youtube', 'off', 'YouTube accepts video only'],
  ]);
  assert.equal(existsSync(configPath(f.group(), 'youtube')), false);
  const ig = JSON.parse(read(configPath(f.group(), 'instagram')));
  assert.equal(ig.type, 'image');
  assert.deepEqual(ig.items, [{ src: 'p.png', upload: '.out/p.ig.jpg', fit: 'pad', target: '1000x1250', loss: 0.375 }]);
});

test('2+ files → carousel only, natural order, first item target', async (t) => {
  const f = setup(t, fakeProbe({ 'p2.jpg': image(1080, 1080), 'p10.jpg': image(1080, 1350), 'v.mp4': video(1080, 1920, 10) }));
  for (const n of ['p10.jpg', 'p2.jpg', 'v.mp4']) write(join(f.group(), n), 'x');
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:pending', 'youtube:off']);
  assert.equal(existsSync(configPath(f.group(), 'youtube')), false);
  const ig = JSON.parse(read(configPath(f.group(), 'instagram')));
  assert.equal(ig.type, 'carousel');
  assert.deepEqual(ig.items.map((i: { src: string; target: string }) => [i.src, i.target]), [
    ['p2.jpg', '1080x1080'], ['p10.jpg', '1080x1080'], ['v.mp4', '1080x1080'],
  ]);
});

test('invalid → state invalid + error, no config; fixed → pending', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1080, 1920, 2) }));
  write(join(f.group(), 'a.mp4'), 'x');
  write(join(f.group(), 'README.md'), '---\ninstagram:\n  type: reel\nyoutube: off\n---\n');
  let lines = await planAll(f.ctx);
  assert.equal(lines[0].state, 'invalid');
  assert.match(lines[0].error ?? '', /reel needs 3 s/);
  assert.equal(existsSync(configPath(f.group(), 'instagram')), false);
  assert.equal(f.store.getPost({ profile: 'cooking', groupId: ID, platform: 'instagram' })?.state, 'invalid');

  write(join(f.group(), 'README.md'), '---\ninstagram:\n  type: story\nyoutube: off\n---\n');
  lines = await planAll(f.ctx);
  assert.equal(lines[0].state, 'pending');
  assert.ok(existsSync(configPath(f.group(), 'instagram')));
});

test('text limits make the platform invalid', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1920, 1080, 20) }));
  write(join(f.group(), 'a.mp4'), 'x');
  write(join(f.group(), 'README.md'), `---\nyoutube:\n  title: "a <b>"\ninstagram:\n  caption: "${'#t '.repeat(31)}"\n---\n`);
  const lines = await planAll(f.ctx);
  assert.deepEqual(lines.map((l) => [l.state, l.error]), [
    ['invalid', 'caption has 31 hashtags; max 30'],
    ['invalid', 'title contains < or >'],
  ]);
});

test('README field error names the field', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1920, 1080, 20) }));
  write(join(f.group(), 'a.mp4'), 'x');
  write(join(f.group(), 'README.md'), '---\ninstagram:\n  fit: stretch\n---\n');
  const lines = await planAll(f.ctx);
  assert.equal(lines[0].error, 'instagram.fit: expected one of: auto, crop, pad');
});

test('duplicate group IDs → both ignored; bad names reported', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1080, 1920, 20) }));
  write(join(f.group('2026-12-15_143005-01_a'), 'a.mp4'), 'x');
  write(join(f.group('LIVE_2026-12-15_143005-01_b'), 'a.mp4'), 'x');
  mkdirSync(f.group('holiday'));
  const lines = await planProfile(f.ctx, f.profileDir);
  assert.deepEqual(lines.map((l) => [l.group, l.state]), [
    ['2026-12-15_143005-01_a', 'error'],
    ['holiday', 'error'],
    ['LIVE_2026-12-15_143005-01_b', 'error'],
  ]);
  assert.match(lines[0].error ?? '', /duplicate group ID/);
  assert.equal(existsSync(join(f.group('2026-12-15_143005-01_a'), '.out')), false);
});

test('loose file moved into a new group; counter on collision', async (t) => {
  const f = setup(t, fakeProbe({ 'clip.mp4': video(1080, 1920, 20), 'b.mp4': video(1080, 1920, 20) }));
  const when = new Date(2026, 11, 15, 14, 30, 5);
  write(join(f.group('2026-12-15_143005-01'), 'b.mp4'), 'x');
  write(join(f.profileDir, 'clip.mp4'), 'x', when);
  await planAll(f.ctx);
  const id = groupIdFor(when, 2);
  assert.equal(id, '2026-12-15_143005-02');
  assert.equal(existsSync(join(f.profileDir, 'clip.mp4')), false);
  assert.deepEqual(readdirSync(join(f.profileDir, id)).sort(), ['.out', 'clip.mp4']);
  assert.ok(existsSync(configPath(join(f.profileDir, id), 'instagram')));
});

test('profile without a connected platform → off', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1080, 1920, 20) }));
  write(join(f.profileDir, 'profile.yaml'), 'instagram:\n  account: "1"\n');
  write(join(f.group(), 'a.mp4'), 'x');
  const lines = await planAll(f.ctx);
  assert.deepEqual(lines.map((l) => [l.platform, l.state, l.error]), [
    ['instagram', 'pending', null],
    ['youtube', 'off', 'not connected in profile.yaml'],
  ]);
});

test('empty YouTube title from template → group date', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1920, 1080, 20) }));
  write(join(f.profileDir, 'profile.yaml'), 'youtube:\n  channel: "U"\ntemplates:\n  title: ["{slug}"]\n');
  write(join(f.group(ID), 'a.mp4'), 'x');
  const lines = await planAll(f.ctx);
  assert.deepEqual(states(lines), ['instagram:off', 'youtube:pending']);
  assert.equal(JSON.parse(read(configPath(f.group(ID), 'youtube'))).title, '2026-12-15');
});

test('YouTube title set to "" in README → invalid', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1920, 1080, 20) }));
  write(join(f.group(), 'a.mp4'), 'x');
  write(join(f.group(), 'README.md'), '---\nyoutube:\n  title: ""\n---\n');
  const lines = await planAll(f.ctx);
  assert.deepEqual([lines[1].state, lines[1].error], ['invalid', 'youtube.title is empty']);
});

test('pause survives invalid and fix', async (t) => {
  const f = setup(t, fakeProbe({ 'a.mp4': video(1920, 1080, 20) }));
  const key = { profile: 'cooking', groupId: ID, platform: 'instagram' } as const;
  write(join(f.group(), 'a.mp4'), 'x');
  write(join(f.group(), 'README.md'), '---\nyoutube: off\n---\n');
  await planAll(f.ctx);
  f.store.setPaused(key, true);
  assert.deepEqual([f.store.getPost(key)?.state, f.store.getPost(key)?.paused], ['pending', 1]);

  write(join(f.group(), 'README.md'), '---\nyoutube: off\ninstagram:\n  fit: stretch\n---\n');
  await planAll(f.ctx);
  assert.deepEqual([f.store.getPost(key)?.state, f.store.getPost(key)?.paused], ['invalid', 1]);

  write(join(f.group(), 'README.md'), '---\nyoutube: off\n---\n');
  await planAll(f.ctx);
  assert.deepEqual([f.store.getPost(key)?.state, f.store.getPost(key)?.paused], ['pending', 1]);
});
