import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runPlan } from '../src/app.ts';
import { homeDir } from '../src/config/home.ts';
import { fakeProbe, tempDir, video, write } from './helpers.ts';

test('MEDIA_POSTER_HOME: settings, media and data come from there', async (t) => {
  const home = tempDir(t);
  const before = process.env.MEDIA_POSTER_HOME;
  t.after(() => {
    if (before === undefined) delete process.env.MEDIA_POSTER_HOME;
    else process.env.MEDIA_POSTER_HOME = before;
  });
  process.env.MEDIA_POSTER_HOME = home;
  write(join(home, 'settings.yaml'), 'paths:\n  data: ./state\n  media: ./library\n');
  write(join(home, 'library', 'travel', 'profile.yaml'), 'instagram:\n  account: "1"\n');
  write(join(home, 'library', 'travel', '2026-12-15_143005-01', 'a.mp4'), 'x');

  assert.equal(homeDir(), home);
  const lines = await runPlan({ probe: fakeProbe({ 'a.mp4': video(1080, 1920, 20) }) });
  assert.deepEqual(lines.map((l) => [l.profile, l.platform, l.state]), [
    ['travel', 'instagram', 'pending'],
    ['travel', 'youtube', 'off'],
  ]);
  assert.ok(existsSync(join(home, 'state', 'state.sqlite')));
  assert.ok(existsSync(join(home, 'library', 'travel', '2026-12-15_143005-01', '.out', 'instagram.json')));
});

test('without MEDIA_POSTER_HOME the home is the media-poster folder', (t) => {
  const before = process.env.MEDIA_POSTER_HOME;
  t.after(() => {
    if (before !== undefined) process.env.MEDIA_POSTER_HOME = before;
  });
  delete process.env.MEDIA_POSTER_HOME;
  assert.ok(existsSync(join(homeDir(), 'DESIGN.md')));
});
