import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettings } from '../src/config/settings.ts';
import { ffmpegConvert, jpegQscale } from '../src/publish/convert.ts';
import { ffprobe } from '../src/media/probe.ts';
import type { Config } from '../src/platforms/platform.ts';
import { tempDir, write } from './helpers.ts';

const ff = (...args: string[]): void => { execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true }); };

test('convert: real ffmpeg, video pad and image crop → target size; skipped when up to date', async (t) => {
  const dir = tempDir(t);
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-shortest', '-c:v', 'libx264', '-c:a', 'aac', join(dir, 'a.mkv'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=300x200', '-frames:v', '1', join(dir, 'p.png'));
  const configFile = join(dir, '.out', 'instagram.json');
  write(configFile, '{}', new Date(Date.now() - 60_000));
  const config = {
    version: 1, profile: 'x', group: 'g', platform: 'instagram', type: 'carousel',
    items: [
      { src: 'a.mkv', upload: '.out/a.ig.mp4', fit: 'pad', target: '108x192', loss: 0.6 },
      { src: 'p.png', upload: '.out/p.ig.jpg', fit: 'crop', target: '160x200', loss: 0.3 },
      { src: 'p.png', upload: 'p.png', fit: 'none', target: '300x200', loss: 0 },
    ],
  } as Config;
  const convert = ffmpegConvert(parseSettings('', dir).encode);
  await convert(dir, config, configFile);

  const v = await ffprobe(join(dir, '.out', 'a.ig.mp4'));
  assert.deepEqual([v.kind, v.width, v.height, v.codec], ['video', 108, 192, 'h264']);
  const audio = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name,sample_rate,channels',
    '-of', 'csv=p=0', join(dir, '.out', 'a.ig.mp4')]).toString().trim();
  assert.equal(audio, 'aac,48000,2');
  const p = await ffprobe(join(dir, '.out', 'p.ig.jpg'));
  assert.deepEqual([p.width, p.height, p.codec], [160, 200, 'mjpeg']);

  const before = statSync(join(dir, '.out', 'a.ig.mp4')).mtimeMs;
  await convert(dir, config, configFile);
  assert.equal(statSync(join(dir, '.out', 'a.ig.mp4')).mtimeMs, before, 'up to date → skipped');

  const later = new Date(Date.now() + 5_000);
  utimesSync(configFile, later, later);
  await convert(dir, config, configFile);
  assert.ok(statSync(join(dir, '.out', 'a.ig.mp4')).mtimeMs > before, 'config newer → converted again');
});

test('convert: a broken source fails and leaves no output', async (t) => {
  const dir = tempDir(t);
  write(join(dir, 'a.mp4'), 'not a video');
  const config = { items: [{ src: 'a.mp4', upload: '.out/a.ig.mp4', fit: 'crop', target: '108x192', loss: 0 }] } as unknown as Config;
  await assert.rejects(ffmpegConvert(parseSettings('', dir).encode)(dir, config, join(dir, 'none.json')), /convert a\.mp4 failed/);
  assert.throws(() => statSync(join(dir, '.out', 'a.ig.mp4.part')));
  assert.throws(() => statSync(join(dir, '.out', 'a.ig.mp4')));
});

test('JPEG quality → ffmpeg qscale', () => {
  assert.deepEqual([100, 90, 50, 1].map(jpegQscale), [2, 5, 17, 31]);
});
