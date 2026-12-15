import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cropFilter, padFilter, verticalTarget } from '../src/media/fit.ts';
import { ffprobe } from '../src/media/probe.ts';
import { frame, frameArgs } from '../src/web/frames.ts';
import { tempDir, video } from './helpers.ts';
import { start } from './web.helpers.ts';

const hasFfmpeg = !spawnSync('ffprobe', ['-version']).error && !spawnSync('ffmpeg', ['-version']).error;
const skip = hasFfmpeg ? false : 'ffmpeg/ffprobe not found';

function ff(args: string[]): void {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  assert.equal(r.status, 0, r.stderr?.toString());
}

function media(dir: string): { mp4: string; png: string } {
  const mp4 = join(dir, 'v.mp4');
  const png = join(dir, 'p.png');
  ff(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=200x200', '-frames:v', '1', png]);
  return { mp4, png };
}

test('frame arguments use the conversion filters and seek to 1 s or the middle', () => {
  const t = verticalTarget();
  const crop = frameArgs('in.mp4', 'out.jpg', video(640, 360, 20), { fit: 'crop', width: 1080, height: 1920 });
  assert.deepEqual(crop.slice(3, 5), ['-ss', '1']);
  assert.equal(crop[crop.indexOf('-filter_complex') + 1], `${cropFilter(t)},scale=270:-2`);
  const pad = frameArgs('in.mp4', 'out.jpg', video(640, 360, 0.5), { fit: 'pad', width: 1080, height: 1920 });
  assert.deepEqual(pad.slice(3, 5), ['-ss', '0.25']);
  assert.equal(pad[pad.indexOf('-filter_complex') + 1], `${padFilter(t)},scale=270:-2`);
});

test('crop and pad previews are JPEGs of the target shape', { skip }, async (t) => {
  const dir = tempDir(t);
  const { mp4, png } = media(dir);
  const cache = join(dir, 'cache');
  for (const [src, fit] of [[mp4, 'crop'], [mp4, 'pad'], [png, 'crop'], [png, 'pad']] as const) {
    const out = await frame(src, cache, { fit, width: 1080, height: 1920 }, ffprobe);
    assert.deepEqual(readFileSync(out).subarray(0, 2), Buffer.from([0xff, 0xd8]), `${src} ${fit}`);
    const info = await ffprobe(out);
    assert.deepEqual([info.width, info.height], [270, 480], `${src} ${fit}`);
  }
  const plain = await ffprobe(await frame(mp4, cache, { fit: 'none', width: 2, height: 2 }, ffprobe));
  assert.deepEqual([plain.width, plain.height], [270, 152]);
  const again = await frame(mp4, cache, { fit: 'crop', width: 1080, height: 1920 }, ffprobe);
  assert.equal(readdirSync(cache).filter((f) => f.endsWith('.jpg')).length, 5);
  assert.ok(again.startsWith(cache));
});

test('frame endpoint serves a JPEG for an uploaded file', { skip }, async (t) => {
  const s = await start(t);
  const { mp4 } = media(tempDir(t));
  const batch = (await s.api('POST', '/api/uploads')).json.batch;
  const cookie = await s.login();
  const up = await s.fetch(`/api/uploads/${batch}/clip.mp4`, { method: 'PUT', headers: { Cookie: cookie }, body: readFileSync(mp4) });
  assert.equal(up.status, 200);
  assert.deepEqual((await up.json()).kind, 'video');
  const res = await s.fetch(`/api/uploads/${batch}/frame/clip.mp4?fit=pad&w=1080&h=1920`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()).subarray(0, 2), Buffer.from([0xff, 0xd8]));
  const bad = await s.fetch(`/api/uploads/${batch}/frame/clip.mp4?fit=zoom`, { headers: { Cookie: cookie } });
  assert.equal(bad.status, 400);
});
