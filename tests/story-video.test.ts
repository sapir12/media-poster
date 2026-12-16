// DESIGN §10.1: an image story goes out as a still video when the token uploads video directly (Unified login).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Invalid } from '../src/config/fields.ts';
import { parseProfile } from '../src/config/profile.ts';
import { parseSettings } from '../src/config/settings.ts';
import { ffprobe, type MediaInfo } from '../src/media/probe.ts';
import { configPath, planAll, storyVideoSeconds } from '../src/plan/plan.ts';
import type { Config } from '../src/platforms/platform.ts';
import { setBackoff } from '../src/pub/backoff.ts';
import { NO_START } from '../src/pub/tunnel.ts';
import { ffmpegConvert } from '../src/publish/convert.ts';
import { queueViews } from '../src/publish/view.ts';
import { open } from '../src/store/store.ts';
import { saveGlobalSettings } from '../src/web/globals.ts';
import { listLibrary } from '../src/web/library.ts';
import { newState, storyVideoSeconds as wizardSeconds } from '../src/web/client/wizard/model.ts';
import { fakeProbe, image, tempDir, video, write } from './helpers.ts';
import { igFixture, USER } from './instagram.helpers.ts';
import { A, B, TZ } from './publish.helpers.ts';

const GROUP = '2026-12-15_143005-01';
const PROFILE_YAML = 'name: cooking\ninstagram:\n  account: "1"\n';

interface PlanCase {
  files: Record<string, MediaInfo>;
  instagram: string[];
  settings?: string;
  direct: boolean;
}

async function plan(t: { after: (fn: () => void) => void }, c: PlanCase): Promise<Config> {
  const root = tempDir(t);
  const settings = parseSettings(c.settings ?? '', root);
  const dir = join(settings.paths.media, 'cooking', GROUP);
  write(join(settings.paths.media, 'cooking', 'profile.yaml'), PROFILE_YAML);
  for (const name of Object.keys(c.files)) write(join(dir, name), 'x');
  write(join(dir, 'README.md'), ['---', `media: [${Object.keys(c.files).join(', ')}]`, 'instagram:',
    ...c.instagram.map((l) => `  ${l}`), '---', ''].join('\n'));
  const store = open(':memory:');
  t.after(() => store.close());
  const lines = await planAll({
    settings, settingsBytes: Buffer.from(c.settings ?? ''), store, probe: fakeProbe(c.files), igDirect: () => c.direct,
  });
  assert.equal(lines[0].state, 'pending', lines[0].error ?? '');
  return JSON.parse(readFileSync(configPath(dir, 'instagram'), 'utf8')) as Config;
}

const STORY = { files: { 's.jpg': image(1080, 1080) }, instagram: ['type: story'] };

test('plan: image story + direct token → .ig.mp4, kind video, from_image, 6 s, 9:16 frame', async (t) => {
  const c = await plan(t, { ...STORY, direct: true });
  assert.equal(c.type, 'story');
  assert.deepEqual(c.items, [{
    src: 's.jpg', upload: '.out/s.ig.mp4', fit: 'pad', target: '1080x1920', loss: 0.438,
    kind: 'video', from_image: true, seconds: 6,
  }]);
});

test('plan: Instagram login token → the story image stays a JPEG (image_url via the tunnel)', async (t) => {
  const c = await plan(t, { ...STORY, direct: false });
  assert.deepEqual(c.items, [{ src: 's.jpg', upload: '.out/s.ig.jpg', fit: 'pad', target: '1080x1920', loss: 0.438 }]);
});

test('plan: setting off → JPEG; seconds from settings.yaml', async (t) => {
  const off = await plan(t, { ...STORY, direct: true, settings: 'instagram:\n  story_images_as_video: false\n' });
  assert.equal(off.items[0].upload, '.out/s.ig.jpg');
  assert.equal(off.items[0].from_image, undefined);
  const ten = await plan(t, { ...STORY, direct: true, settings: 'instagram:\n  image_video_seconds: 10\n' });
  assert.deepEqual([ten.items[0].upload, ten.items[0].seconds], ['.out/s.ig.mp4', 10]);
});

test('plan: README instagram.story_images_as_video overrides the setting per group', async (t) => {
  const no = await plan(t, { files: STORY.files, instagram: ['type: story', 'story_images_as_video: false'], direct: true });
  assert.equal(no.items[0].upload, '.out/s.ig.jpg');
  const yes = await plan(t, {
    files: STORY.files, instagram: ['type: story', 'story_images_as_video: true'], direct: true,
    settings: 'instagram:\n  story_images_as_video: false\n',
  });
  assert.equal(yes.items[0].upload, '.out/s.ig.mp4');
});

test('plan: feed image, carousel images and video stories are not changed', async (t) => {
  const feed = await plan(t, { files: { 'p.jpg': image(1080, 1080) }, instagram: ['type: image'], direct: true });
  assert.deepEqual(feed.items.map((i) => [i.upload, i.kind]), [['.out/p.ig.jpg', undefined]]);
  const car = await plan(t, { files: { 'c1.jpg': image(1080, 1350), 'c2.jpg': image(1080, 1350) }, instagram: ['type: carousel'], direct: true });
  assert.deepEqual(car.items.map((i) => [i.upload, i.from_image]), [['.out/c1.ig.jpg', undefined], ['.out/c2.ig.jpg', undefined]]);
  const vid = await plan(t, { files: { 'v.mp4': video(1080, 1920, 10) }, instagram: ['type: story'], direct: true });
  assert.deepEqual(vid.items.map((i) => [i.upload, i.from_image]), [['.out/v.ig.mp4', undefined]]);
});

test('plan: a new token kind rewrites the pending config (token kind is part of the input hash)', async (t) => {
  const root = tempDir(t);
  const settings = parseSettings('', root);
  const dir = join(settings.paths.media, 'cooking', GROUP);
  write(join(settings.paths.media, 'cooking', 'profile.yaml'), PROFILE_YAML);
  write(join(dir, 's.jpg'), 'x');
  write(join(dir, 'README.md'), '---\ninstagram:\n  type: story\n---\n');
  const store = open(':memory:');
  t.after(() => store.close());
  let direct = false;
  const ctx = { settings, settingsBytes: Buffer.alloc(0), store, probe: fakeProbe(STORY.files), igDirect: () => direct };
  await planAll(ctx);
  assert.equal(storyVideoSeconds(dir), null);
  direct = true;
  await planAll(ctx);
  assert.equal(storyVideoSeconds(dir), 6);
});

test('settings: image_video_seconds 3 to 60 (Meta story video length), story_images_as_video true or false', () => {
  const s = parseSettings('', 'C:/x');
  assert.deepEqual(s.instagram, { story_images_as_video: true, image_video_seconds: 6 });
  assert.equal(parseSettings('instagram: { image_video_seconds: 60 }', 'C:/x').instagram.image_video_seconds, 60);
  for (const bad of ['2', '61', '4.5']) {
    assert.throws(() => parseSettings(`instagram: { image_video_seconds: ${bad} }`, 'C:/x'), Invalid);
  }
  assert.throws(() => parseSettings('instagram: { story_images_as_video: "yes" }', 'C:/x'), Invalid);
});

test('settings page: saves instagram.story_images_as_video and image_video_seconds; out of range refused', (t) => {
  const home = tempDir(t);
  write(join(home, 'settings.yaml'), '# mine\nlanguage: he\n');
  const g = saveGlobalSettings(home, { story_images_as_video: false, image_video_seconds: 9 });
  assert.deepEqual([g.story_images_as_video, g.image_video_seconds, g.language], [false, 9, 'he']);
  const text = readFileSync(join(home, 'settings.yaml'), 'utf8');
  assert.match(text, /# mine/);
  assert.match(text, /instagram:\n {2}story_images_as_video: false\n {2}image_video_seconds: 9/);
  assert.throws(() => saveGlobalSettings(home, { image_video_seconds: 90 }), /image_video_seconds/);
});

test('convert: real ffmpeg, story image → H.264 still video of N s with a silent AAC track; skipped when up to date', async (t) => {
  const dir = tempDir(t);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=300x200', '-frames:v', '1', join(dir, 's.png')],
    { windowsHide: true });
  const configFile = join(dir, '.out', 'instagram.json');
  write(configFile, '{}', new Date(Date.now() - 60_000));
  const config = {
    version: 1, profile: 'x', group: 'g', platform: 'instagram', type: 'story',
    items: [{ src: 's.png', upload: '.out/s.ig.mp4', fit: 'pad', target: '108x192', loss: 0.6, kind: 'video', from_image: true, seconds: 3 }],
  } as Config;
  const convert = ffmpegConvert(parseSettings('', dir).encode);
  await convert(dir, config, configFile);
  const out = join(dir, '.out', 's.ig.mp4');
  const v = await ffprobe(out);
  assert.deepEqual([v.kind, v.width, v.height, v.codec], ['video', 108, 192, 'h264']);
  assert.ok(Math.abs(v.duration - 3) < 0.2, `duration ${v.duration}`);
  const streams = (sel: string, entries: string) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', sel,
    '-show_entries', `stream=${entries}`, '-of', 'csv=p=0', out]).toString().trim();
  assert.equal(streams('a', 'codec_name,sample_rate,channels'), 'aac,48000,2');
  assert.equal(streams('v', 'pix_fmt,r_frame_rate'), 'yuv420p,30/1');
  const before = statSync(out).mtimeMs;
  await convert(dir, config, configFile);
  assert.equal(statSync(out).mtimeMs, before, 'up to date → skipped');
});

const IMG_STORY = { files: { 's.jpg': image(1080, 1080) }, instagram: ['type: story'] };
const creates = (f: Awaited<ReturnType<typeof igFixture>>) =>
  f.graph.requests.filter((r) => r.method === 'POST' && r.path.endsWith(`${USER}/media`));

test('unified: image story → STORIES video by resumable upload, no tunnel, not held by the tunnel back-off', async (t) => {
  const f = await igFixture(t, { [A]: IMG_STORY }, 'unified');
  const row = f.row(A)!;
  assert.equal(row.state, 'pending');
  const job = JSON.parse(readFileSync(configPath(join(f.settings.paths.media, 'cooking', A), 'instagram'), 'utf8')) as Config;
  assert.equal(f.real('instagram', 'cooking')!.needsTunnel!(job), false);
  setBackoff(f.settings.paths.data, new Date(f.clock.t), NO_START);
  await f.run();
  assert.equal(f.row(A)!.state, 'published', f.row(A)!.error ?? '');
  const [c] = creates(f);
  assert.deepEqual(c.params, { media_type: 'STORIES', upload_type: 'resumable' });
  assert.equal(f.graph.ruploads.length, 1);
  assert.equal(f.tunnels.opened, 0);
  assert.equal(f.graph.fetched.length, 0);
});

test('instagram login: image story keeps image_url through the tunnel; needsTunnel true', async (t) => {
  const f = await igFixture(t, { [A]: IMG_STORY }, 'instagram');
  const job = JSON.parse(readFileSync(configPath(join(f.settings.paths.media, 'cooking', A), 'instagram'), 'utf8')) as Config;
  assert.equal(job.items[0].upload, '.out/s.ig.jpg');
  assert.equal(f.real('instagram', 'cooking')!.needsTunnel!(job), true);
  await f.post(A);
  assert.equal(f.row(A)!.state, 'published', f.row(A)!.error ?? '');
  const [c] = creates(f);
  assert.deepEqual(Object.keys(c.params).sort(), ['image_url', 'media_type']);
  assert.equal(f.tunnels.opened, 1);
  assert.equal(f.graph.ruploads.length, 0);
});

test('unified, setting off: image story keeps image_url through the tunnel', async (t) => {
  const f = await igFixture(t, { [A]: IMG_STORY }, 'unified', 'instagram:\n  story_images_as_video: false\n');
  await f.post(A);
  assert.equal(f.row(A)!.state, 'published', f.row(A)!.error ?? '');
  assert.deepEqual(Object.keys(creates(f)[0].params).sort(), ['image_url', 'media_type']);
  assert.equal(f.tunnels.opened, 1);
});

test('unified: feed image still needs the tunnel', async (t) => {
  const f = await igFixture(t, { [A]: { files: { 'p.jpg': image(1080, 1080) }, instagram: ['type: image'] } }, 'unified');
  const job = JSON.parse(readFileSync(configPath(join(f.settings.paths.media, 'cooking', A), 'instagram'), 'utf8')) as Config;
  assert.equal(f.real('instagram', 'cooking')!.needsTunnel!(job), true);
});

test('Library and Queue: the image story group carries its video length; other groups null', async (t) => {
  const f = await igFixture(t, {
    [A]: IMG_STORY, [B]: { files: { 'p.jpg': image(1080, 1080) }, instagram: ['type: image'] },
  }, 'unified');
  const [view] = queueViews(f.settings.paths.media, f.store, f.real, f.clock.t, TZ);
  assert.deepEqual(view.groups.map((g) => [g.id, g.storyVideoSeconds]), [[A, 6], [B, null]]);
  const [lib] = listLibrary(f.settings.paths.media, f.store);
  assert.deepEqual(lib.groups.map((g) => [g.id, g.storyVideoSeconds]), [[A, 6], [B, null]]);
});

test('wizard: the type step note shows for an image story of a direct-upload profile while the setting is on', () => {
  const profile = parseProfile('instagram:\n  account: "1"\n', 'cooking');
  const make = (seconds: number | null, profiles: string[]) => {
    const s = newState('new', [{ id: 'cooking', profile, error: null }], 0.2, 1440, { seconds, profiles });
    s.profileId = 'cooking';
    s.files['s.jpg'] = { name: 's.jpg', size: 1, kind: 'image', width: 1080, height: 1080, duration: 0 };
    s.files['v.mp4'] = { name: 'v.mp4', size: 1, kind: 'video', width: 1080, height: 1920, duration: 5 };
    return s;
  };
  const g = (file: string, type: string) => ({
    files: [file], instagram: { on: true, type }, youtube: { on: false },
  }) as unknown as Parameters<typeof wizardSeconds>[1];
  assert.equal(wizardSeconds(make(6, ['cooking']), g('s.jpg', 'story')), 6);
  assert.equal(wizardSeconds(make(6, ['cooking']), g('s.jpg', 'image')), null);
  assert.equal(wizardSeconds(make(6, ['cooking']), g('v.mp4', 'story')), null);
  assert.equal(wizardSeconds(make(null, ['cooking']), g('s.jpg', 'story')), null, 'setting off');
  assert.equal(wizardSeconds(make(6, []), g('s.jpg', 'story')), null, 'Instagram login token');
});
