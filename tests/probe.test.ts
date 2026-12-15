import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ffprobe, parseProbe } from '../src/media/probe.ts';
import { tempDir } from './helpers.ts';

test('parseProbe applies rotation', () => {
  const info = parseProbe({
    streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }],
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '12.5' },
  }, 'a.mp4');
  assert.deepEqual(info, { kind: 'video', width: 1080, height: 1920, duration: 12.5, codec: 'h264' });
});

test('parseProbe rejects audio only', () => {
  assert.throws(() => parseProbe({ streams: [{ codec_type: 'audio' }] }, 'a.mp3'), /no video or image stream/);
});

const hasFfmpeg = !spawnSync('ffprobe', ['-version']).error && !spawnSync('ffmpeg', ['-version']).error;

test('real ffprobe on generated files', { skip: hasFfmpeg ? false : 'ffmpeg/ffprobe not found' }, async (t) => {
  const dir = tempDir(t);
  const mp4 = join(dir, 'v.mp4');
  const png = join(dir, 'sq.png');
  const ff = (args: string[]): void => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
    assert.equal(r.status, 0, r.stderr?.toString());
  };
  ff(['-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=200x200', '-frames:v', '1', png]);

  const v = await ffprobe(mp4);
  assert.equal(v.kind, 'video');
  assert.deepEqual([v.width, v.height, v.codec], [360, 640, 'h264']);
  assert.ok(Math.abs(v.duration - 2) < 0.1);

  const i = await ffprobe(png);
  assert.deepEqual(i, { kind: 'image', width: 200, height: 200, duration: 0, codec: 'png' });
});
