import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  byteCount, captionProblems, charCount, descriptionProblems, expand, hashtagCount, titleProblems,
} from '../src/shared/text.ts';

test('characters vs bytes', () => {
  assert.deepEqual([charCount('יום בים'), byteCount('יום בים')], [7, 13]);
  assert.deepEqual([charCount('يوم'), byteCount('يوم')], [3, 6]);
  assert.deepEqual([charCount('day'), byteCount('day')], [3, 3]);
  assert.deepEqual([charCount('😀'), byteCount('😀')], [1, 4]);
});

test('caption: 2,200 characters, counted as code points', () => {
  assert.deepEqual(captionProblems('ש'.repeat(2200)), []);
  assert.equal(captionProblems('ש'.repeat(2201)).length, 1);
  assert.deepEqual(captionProblems('😀'.repeat(2200)), []);
});

test('hashtags in three scripts', () => {
  assert.equal(hashtagCount('#ים #بحر #sea #a_b'), 4);
  const tags = (n: number): string => Array.from({ length: n }, (_, i) => `#תג${i}`).join(' ');
  assert.deepEqual(captionProblems(tags(30)), []);
  assert.match(captionProblems(tags(31))[0], /31 hashtags/);
});

test('title: 100 characters, no < >', () => {
  assert.deepEqual(titleProblems('ع'.repeat(100)), []);
  assert.equal(titleProblems('ع'.repeat(101)).length, 1);
  assert.deepEqual(titleProblems('a < b'), ['title contains < or >']);
  assert.deepEqual(titleProblems('a > b'), ['title contains < or >']);
});

test('description: 5,000 bytes; Hebrew letter = 2 bytes', () => {
  assert.deepEqual(descriptionProblems('א'.repeat(2500)), []);
  assert.match(descriptionProblems('א'.repeat(2501))[0], /5002 bytes/);
  assert.deepEqual(descriptionProblems('a'.repeat(5000)), []);
  assert.deepEqual(descriptionProblems('<b>'), ['description contains < or >']);
});

test('template placeholders', () => {
  assert.equal(
    expand('{slug} {date} {counter} {profile} {other}', { slug: 'ים', date: '2026-12-15', counter: '01', profile: 'cooking' }),
    'ים 2026-12-15 01 cooking {other}');
});
