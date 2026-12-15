import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DraftGroup } from '../src/shared/draft.ts';
import { wizard, type Wizard } from './wizard.helpers.ts';

const FILES = ['a.mp4', 'b.mp4', 'p1.jpg', 'p2.jpg', 'thumb.jpg'];

function threeGroups(w: Wizard): DraftGroup[] {
  const a = w.group(['a.mp4']);
  a.slug = 'sea';
  const b = w.group(['b.mp4']);
  b.instagram.caption = { mode: 'template', index: 1, text: '' };
  b.youtube.title = { mode: 'free', index: 0, text: 'יום בים' };
  b.youtube.privacy = 'unlisted';
  b.youtube.thumbnail = 'thumb.jpg';
  b.instagram.fit = 'crop';
  const c = w.group(['p2.jpg', 'p1.jpg']);
  return [a, b, c];
}

const groupDirs = (profileDir: string): string[] =>
  readdirSync(profileDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

test('save writes one folder per group, moves the files and runs plan', async (t) => {
  const w = await wizard(t, FILES);
  const res = await w.s.api('POST', '/api/wizard/save', { profile: 'cooking', batch: w.batch, groups: threeGroups(w) });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const folders = ['2026-12-15_143005-01_sea', '2026-12-15_143005-02', '2026-12-15_143005-03'];
  assert.deepEqual(res.json.folders, folders);
  assert.deepEqual(groupDirs(w.profileDir), folders);

  const readme = (f: string) => readFileSync(join(w.profileDir, f, 'README.md'), 'utf8');
  assert.equal(readme(folders[0]), '---\nmedia: [a.mp4]\n---\n');
  assert.equal(readme(folders[1]), [
    '---',
    'media: [b.mp4]',
    'instagram:',
    '  caption: "{slug} #cooking"',
    '  fit: crop',
    'youtube:',
    '  title: יום בים',
    '  privacy: unlisted',
    '  thumbnail: thumb.jpg',
    '---',
    '',
  ].join('\n'));
  assert.equal(readme(folders[2]), '---\nmedia: [p2.jpg, p1.jpg]\n---\n');

  assert.deepEqual(readdirSync(join(w.profileDir, folders[1])).sort(), ['.out', 'README.md', 'b.mp4', 'thumb.jpg']);
  assert.equal(readFileSync(join(w.profileDir, folders[2], 'p1.jpg'), 'utf8'), 'data of p1.jpg');
  assert.equal(existsSync(join(w.s.home, 'data', 'uploads', w.batch)), false);

  const lines = res.json.lines.map((l: { group: string; platform: string; state: string }) => `${l.group} ${l.platform} ${l.state}`);
  assert.deepEqual(lines, [
    '2026-12-15_143005-01 instagram pending',
    '2026-12-15_143005-01 youtube pending',
    '2026-12-15_143005-02 instagram pending',
    '2026-12-15_143005-02 youtube pending',
    '2026-12-15_143005-03 instagram pending',
    '2026-12-15_143005-03 youtube off',
  ]);
  const yt = JSON.parse(readFileSync(join(w.profileDir, folders[1], '.out', 'youtube.json'), 'utf8'));
  assert.equal(yt.title, 'יום בים');
  assert.equal(yt.thumbnail, 'thumb.jpg');
  const ig = JSON.parse(readFileSync(join(w.profileDir, folders[2], '.out', 'instagram.json'), 'utf8'));
  assert.deepEqual(ig.items.map((i: { src: string }) => i.src), ['p2.jpg', 'p1.jpg']);
  assert.equal(ig.type, 'carousel');
});

test('a second save in the same second gets the next free time', async (t) => {
  const w = await wizard(t, ['a.mp4']);
  const first = await w.s.api('POST', '/api/wizard/save', { profile: 'cooking', batch: w.batch, groups: [w.group(['a.mp4'])] });
  assert.deepEqual(first.json.folders, ['2026-12-15_143005-01']);
  const batch = (await w.s.api('POST', '/api/uploads')).json.batch;
  await w.s.fetch(`/api/uploads/${batch}/b.mp4`, { method: 'PUT', headers: { Cookie: await w.s.login() }, body: 'x' });
  const second = await w.s.api('POST', '/api/wizard/save', { profile: 'cooking', batch, groups: [w.group(['b.mp4'])] });
  assert.deepEqual(second.json.folders, ['2026-12-15_143006-01']);
});

test('preview returns README and configs and writes nothing', async (t) => {
  const w = await wizard(t, FILES);
  const res = await w.s.api('POST', '/api/wizard/preview', { profile: 'cooking', batch: w.batch, groups: threeGroups(w) });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.length, 3);
  assert.equal(res.json[0].folder, '2026-12-15_143005-01_sea');
  assert.equal(res.json[0].readme, '---\nmedia: [a.mp4]\n---\n');
  assert.equal(res.json[0].configs.instagram.kind, 'config');
  assert.match(res.json[0].configs.instagram.text, /"caption": "sea"/);
  assert.match(res.json[0].configs.youtube.text, /"type": "short"/);
  assert.deepEqual(res.json[2].configs.youtube, { kind: 'off', reason: 'groups of 2+ files are Instagram only' });
  assert.deepEqual(groupDirs(w.profileDir), []);
  assert.equal(readdirSync(join(w.s.home, 'data', 'uploads', w.batch)).filter((f) => !f.startsWith('.')).length, FILES.length);
});

test('save rejects rule breaks on the server and writes nothing', async (t) => {
  const w = await wizard(t, [...FILES, ...Array.from({ length: 11 }, (_, i) => `i${i + 1}.jpg`)]);
  const save = (groups: DraftGroup[], profile = 'cooking') =>
    w.s.api('POST', '/api/wizard/save', { profile, batch: w.batch, groups });
  const expect = async (groups: DraftGroup[], code: string, field: string, profile?: string) => {
    const res = await save(groups, profile);
    assert.equal(res.status, 400, JSON.stringify(res.json));
    assert.equal(res.json.code, code, JSON.stringify(res.json));
    assert.equal(res.json.field, field);
  };

  const carousel = w.group(['p1.jpg', 'p2.jpg']);
  carousel.youtube.on = true;
  await expect([carousel], 'multiYoutube', 'groups[0].youtube');

  const img = w.group(['p1.jpg']);
  img.youtube.on = true;
  await expect([img], 'imageYoutube', 'groups[0].youtube');

  const noIg = w.group(['p1.jpg', 'p2.jpg']);
  noIg.instagram.on = false;
  await expect([w.group(['a.mp4']), noIg], 'multiNeedsInstagram', 'groups[1].instagram');

  const eleven = w.group(Array.from({ length: 11 }, (_, i) => `i${i + 1}.jpg`));
  await expect([eleven], 'tooManyFiles', 'groups[0].files');

  const yt = w.group(['a.mp4']);
  yt.youtube.on = true;
  await expect([yt], 'notConnected', 'groups[0].youtube', 'photos');

  const long = w.group(['a.mp4']);
  long.instagram.caption = { mode: 'free', index: 0, text: 'ש'.repeat(2201) };
  await expect([long], 'invalid', 'groups[0].instagram.caption');

  const tags = w.group(['a.mp4']);
  tags.instagram.caption = { mode: 'free', index: 0, text: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') };
  await expect([tags], 'invalid', 'groups[0].instagram.caption');

  const title = w.group(['a.mp4']);
  title.youtube.title = { mode: 'free', index: 0, text: 'x'.repeat(101) };
  await expect([title], 'invalid', 'groups[0].youtube.title');

  const angle = w.group(['a.mp4']);
  angle.youtube.description = { mode: 'free', index: 0, text: 'a <b>' };
  await expect([angle], 'invalid', 'groups[0].youtube.description');

  const bytes = w.group(['a.mp4']);
  bytes.youtube.description = { mode: 'free', index: 0, text: 'ש'.repeat(2501) };
  await expect([bytes], 'invalid', 'groups[0].youtube.description');

  const emptyTitle = w.group(['a.mp4']);
  emptyTitle.youtube.title = { mode: 'free', index: 0, text: '' };
  await expect([emptyTitle], 'invalid', 'groups[0].youtube.title');

  await expect([w.group(['a.mp4']), w.group(['a.mp4'])], 'fileTwice', 'groups[1].files');

  const shortThumb = w.group(['a.mp4']);
  shortThumb.youtube.thumbnail = 'thumb.jpg';
  await expect([shortThumb], 'thumbnailType', 'groups[0].youtube.thumbnail');

  const wrongType = w.group(['b.mp4']);
  wrongType.instagram.type = 'carousel';
  await expect([wrongType], 'badType', 'groups[0].instagram.type');

  assert.deepEqual(groupDirs(w.profileDir), []);
  assert.ok(existsSync(join(w.s.home, 'data', 'uploads', w.batch, 'a.mp4')));
});

test('save refuses a missing batch or a file outside the batch', async (t) => {
  const w = await wizard(t, ['a.mp4']);
  const g = w.group(['a.mp4']);
  const gone = await w.s.api('POST', '/api/wizard/save', { profile: 'cooking', batch: 'f'.repeat(32), groups: [g] });
  assert.equal(gone.status, 404);
  const outside = w.group(['a.mp4']);
  outside.files = ['../../data/password.json'];
  const res = await w.s.api('POST', '/api/wizard/save', { profile: 'cooking', batch: w.batch, groups: [outside] });
  assert.equal(res.status, 400);
});
