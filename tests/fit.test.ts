import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseFit, cropFilter, fitItem, imageTarget, lossOf, padFilter, uploadPath, verticalTarget,
} from '../src/media/fit.ts';

const R = 9 / 16;

test('DESIGN §10 table', () => {
  const rows: [number, number, string][] = [[2 / 3, 0.156, 'crop'], [1, 0.438, 'pad'], [16 / 9, 0.684, 'pad']];
  for (const [r, loss, fit] of rows) {
    const l = lossOf(r, R);
    assert.equal(Math.round(l * 1000) / 1000, loss);
    assert.equal(chooseFit('auto', l, 0.2), fit);
  }
});

test('threshold from settings', () => {
  assert.equal(chooseFit('auto', 0.4375, 0.5), 'crop');
  assert.equal(chooseFit('auto', 0.15625, 0.1), 'pad');
  assert.equal(chooseFit('pad', 0, 0.2), 'pad');
  assert.equal(chooseFit('crop', 0.9, 0.2), 'crop');
});

test('fitItem for a 16:9 video to vertical', () => {
  assert.deepEqual(fitItem('a.mkv', { width: 1920, height: 1080 }, verticalTarget(), 'auto', 0.2, '.out/a.ig.mp4'), {
    src: 'a.mkv', upload: '.out/a.ig.mp4', fit: 'pad', target: '1080x1920', loss: 0.684,
  });
});

test('IG image clamp: tall image to 4:5', () => {
  const t = imageTarget(1000, 2000, 1440);
  assert.deepEqual(t, { width: 1000, height: 1250, ratio: 0.8 });
  assert.equal(Math.round(lossOf(0.5, t.ratio) * 1000) / 1000, 0.375);
});

test('IG image clamp: wide image to 1.91:1, max width, even sizes', () => {
  const t = imageTarget(3001, 1000, 1441);
  assert.equal(t.ratio, 1.91);
  assert.equal(t.width, 1440);
  assert.equal(t.height, 754);
});

test('IG image inside bounds keeps its ratio', () => {
  const t = imageTarget(1200, 1200, 1440);
  assert.deepEqual(t, { width: 1200, height: 1200, ratio: 1 });
});

test('filter strings', () => {
  assert.equal(cropFilter(verticalTarget()), "crop='min(iw,ih*0.5625)':'min(ih,iw/0.5625)',scale=1080:1920");
  assert.equal(padFilter(verticalTarget()),
    '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20[bg];'
    + '[0:v]scale=1080:1920:force_original_aspect_ratio=decrease[fg];'
    + '[bg][fg]overlay=(1080-w)/2:(1920-h)/2');
  assert.equal(cropFilter({ width: 1080, height: 1350, ratio: 0.8 }), "crop='min(iw,ih*0.8)':'min(ih,iw/0.8)',scale=1080:1350");
});

test('upload paths', () => {
  assert.equal(uploadPath('a.mkv', 'instagram', 'video'), '.out/a.ig.mp4');
  assert.equal(uploadPath('p.png', 'instagram', 'image'), '.out/p.ig.jpg');
  assert.equal(uploadPath('a.mov', 'youtube', 'video'), '.out/a.yt.mp4');
});
