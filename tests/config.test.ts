import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { parseProfile } from '../src/config/profile.ts';
import { loadSettings, parseSettings } from '../src/config/settings.ts';
import { tempDir, write } from './helpers.ts';

test('settings defaults; paths relative to home', () => {
  const s = parseSettings('', '/home/x');
  assert.equal(s.fit_crop_max, 0.2);
  assert.equal(s.encode.image.max_width, 1440);
  assert.equal(s.encode.video.crf, 20);
  assert.equal(s.paths.media, resolve('/home/x', 'media'));
});

test('settings errors name the field', () => {
  assert.throws(() => parseSettings('encode:\n  image:\n    quality: 0\n', '/h'), /encode\.image\.quality: expected 1 to 100/);
  assert.throws(() => parseSettings('fit_crop_max: high\n', '/h'), /fit_crop_max: expected a number/);
});

test('missing settings.yaml gives defaults', (t) => {
  const home = tempDir(t);
  const { settings, bytes } = loadSettings(home);
  assert.equal(bytes.length, 0);
  assert.equal(settings.paths.data, join(home, 'data'));
});

test('invalid settings.yaml names the file', (t) => {
  const home = tempDir(t);
  write(join(home, 'settings.yaml'), 'paths:\n  media: 5\n');
  assert.throws(() => loadSettings(home), /settings\.yaml: paths\.media: expected text/);
});

test('profile defaults', () => {
  const p = parseProfile('', 'travel');
  assert.equal(p.name, 'travel');
  assert.equal(p.instagram.account, '');
  assert.deepEqual(p.templates.caption, ['{slug}']);
  assert.equal(p.defaults.youtube_category, 22);
});

test('profile from DESIGN §4', () => {
  const p = parseProfile([
    'name: cooking',
    'instagram:',
    '  account: "17841400000000000"',
    '  slots: { at: ["18:00"], days: [sun, mon] }',
    'youtube:',
    '  channel: "UCx"',
    '  slots: { every: 72h }',
  ].join('\n'), 'cooking');
  assert.deepEqual(p.instagram.slots, { at: ['18:00'], days: ['sun', 'mon'] });
  assert.deepEqual(p.youtube.slots, { every: '72h' });
});

test('profile errors name the field', () => {
  assert.throws(() => parseProfile('instagram:\n  slots: { at: ["25:00"] }\n', 'p'), /instagram\.slots\.at\[0\]: expected HH:MM/);
  assert.throws(() => parseProfile('instagram:\n  slots: { at: ["09:00"], days: [mo] }\n', 'p'), /instagram\.slots\.days\[0\]/);
  assert.throws(() => parseProfile('youtube:\n  channel: 5\n', 'p'), /youtube\.channel: expected text/);
  assert.throws(() => parseProfile('defaults:\n  youtube_privacy: open\n', 'p'), /defaults\.youtube_privacy: expected one of/);
  assert.throws(() => parseProfile('templates:\n  title: []\n', 'p'), /templates\.title: expected at least one/);
});
