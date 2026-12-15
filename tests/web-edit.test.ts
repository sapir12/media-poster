import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { write } from './helpers.ts';
import { wizard } from './wizard.helpers.ts';

const FOLDER = '2026-12-15_143005-01_sea';
const ID = '2026-12-15_143005-01';
const OLD = [
  '---',
  'media: [p1.jpg, p2.jpg]',
  'instagram:',
  '  caption: "{slug} #cooking"',
  '  share_to_feed: false',
  'note: kept',
  '---',
  'Shot on the north beach.',
  '',
].join('\n');

async function setup(t: Parameters<typeof wizard>[0]) {
  const w = await wizard(t, []);
  const dir = join(w.profileDir, FOLDER);
  write(join(dir, 'README.md'), OLD);
  write(join(dir, 'p1.jpg'), 'x');
  write(join(dir, 'p2.jpg'), 'x');
  const path = `/api/library/cooking/${encodeURIComponent(FOLDER)}`;
  return { w, dir, path };
}

test('edit opens the group as wizard choices', async (t) => {
  const { w, path } = await setup(t);
  const res = await w.s.api('GET', `${path}/edit`);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.deepEqual(res.json.files.map((f: { name: string }) => f.name), ['p1.jpg', 'p2.jpg']);
  const g = res.json.group;
  assert.equal(g.slug, 'sea');
  assert.deepEqual(g.files, ['p1.jpg', 'p2.jpg']);
  assert.equal(g.instagram.on, true);
  assert.equal(g.instagram.type, 'carousel');
  assert.deepEqual(g.instagram.caption, { mode: 'template', index: 1, text: '' });
  assert.equal(g.youtube.on, false);
});

test('edit rewrites README.md in place and keeps what the wizard does not set', async (t) => {
  const { w, dir, path } = await setup(t);
  const g = (await w.s.api('GET', `${path}/edit`)).json.group;
  g.files = ['p2.jpg', 'p1.jpg'];
  g.instagram.caption = { mode: 'free', index: 0, text: 'שלום' };

  const preview = await w.s.api('POST', `${path}/preview`, { group: g });
  assert.equal(preview.status, 200, JSON.stringify(preview.json));
  assert.match(preview.json[0].configs.instagram.text, /"caption": "שלום"/);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), OLD);

  const res = await w.s.api('PUT', path, { group: g });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), [
    '---',
    'media: [p2.jpg, p1.jpg]',
    'instagram:',
    '  caption: שלום',
    '  share_to_feed: false',
    'note: kept',
    '---',
    'Shot on the north beach.',
    '',
  ].join('\n'));
  assert.deepEqual(res.json.lines.map((l: { platform: string; state: string }) => `${l.platform} ${l.state}`),
    ['instagram pending', 'youtube off']);
  const config = JSON.parse(readFileSync(join(dir, '.out', 'instagram.json'), 'utf8'));
  assert.deepEqual(config.items.map((i: { src: string }) => i.src), ['p2.jpg', 'p1.jpg']);
});

test('edit refuses other files, rule breaks and frozen groups', async (t) => {
  const { w, path } = await setup(t);
  const g = (await w.s.api('GET', `${path}/edit`)).json.group;

  const files = await w.s.api('PUT', path, { group: { ...g, files: ['p1.jpg'] } });
  assert.equal(files.status, 400);
  assert.equal(files.json.code, 'filesFixed');

  const yt = await w.s.api('PUT', path, { group: { ...g, youtube: { ...g.youtube, on: true } } });
  assert.equal(yt.json.code, 'multiYoutube');

  w.s.web.ctx.store.setState({ profile: 'cooking', groupId: ID, platform: 'instagram' }, 'published', null);
  const frozen = await w.s.api('PUT', path, { group: g });
  assert.equal(frozen.status, 409);
  assert.equal(frozen.json.code, 'frozen');
  assert.equal((await w.s.api('GET', `${path}/edit`)).status, 409);
});

test('edit takes a new thumbnail from an upload batch', async (t) => {
  const w = await wizard(t, ['thumb.jpg']);
  const dir = join(w.profileDir, '2026-12-15_143005-02');
  write(join(dir, 'b.mp4'), 'x');
  write(join(dir, 'thumb.jpg'), 'old');
  write(join(dir, 'README.md'), '---\nmedia: [b.mp4]\n---\n');
  const path = `/api/library/cooking/2026-12-15_143005-02`;
  const g = (await w.s.api('GET', `${path}/edit`)).json.group;
  assert.equal(g.youtube.type, 'video');
  g.youtube.thumbnail = 'thumb.jpg';
  const res = await w.s.api('PUT', path, { group: g, batch: w.batch });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /thumbnail: thumb-2\.jpg/);
  assert.equal(readFileSync(join(dir, 'thumb-2.jpg'), 'utf8'), 'data of thumb.jpg');
});
