import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProfile } from '../src/config/profile.ts';
import {
  applyToAll, canTick, draftBody, fitView, merge, mergeBlock, moveFile, newState, platformCell, resetChoices, setPlatform, split,
  stepProblems, syncGroups, textStatus, tick, varsFor, type WizardState,
} from '../src/web/client/wizard/model.ts';
import type { StagedFile } from '../src/web/types.ts';
import { IG_ONLY, PROFILE } from './wizard.helpers.ts';

const TODAY = new Date(2026, 11, 15);
const NO_UPLOADS = { busy: false, failed: false };

const file = (name: string, kind: 'video' | 'image', width: number, height: number, duration = 0): StagedFile =>
  ({ name, size: 1, kind, width, height, duration });

const FILES = [
  file('a.mp4', 'video', 1080, 1920, 20),
  file('b.mp4', 'video', 1920, 1080, 600),
  file('p1.jpg', 'image', 1080, 1080),
  file('p2.jpg', 'image', 1000, 2000),
];

function state(profile = PROFILE, files = FILES): WizardState {
  const s = newState('new', [
    { id: 'cooking', profile: parseProfile(profile, 'cooking'), error: null },
    { id: 'broken', profile: null, error: 'x' },
  ], 0.2, 1440);
  s.profileId = 'cooking';
  for (const f of files) {
    s.files[f.name] = f;
    s.order.push(f.name);
  }
  syncGroups(s);
  return s;
}

const keyOf = (s: WizardState, file: string): number => s.groups.find((g) => g.files.includes(file))!.key;

test('defaults: one group per file, connected platforms that §5.1 allows, first type', () => {
  const s = state();
  assert.deepEqual(s.profiles.map((p) => p.id), ['cooking']);
  assert.deepEqual(s.groups.map((g) => g.files), [['a.mp4'], ['b.mp4'], ['p1.jpg'], ['p2.jpg']]);
  assert.deepEqual(s.groups.map((g) => [g.instagram.on, g.youtube.on]), [[true, true], [true, true], [true, false], [true, false]]);
  assert.deepEqual(s.groups.map((g) => g.instagram.type), ['reel', 'reel', 'image', 'image']);
  assert.deepEqual(s.groups.map((g) => g.youtube.type), ['short', 'video', 'short', 'short']);
  assert.deepEqual(s.groups[0].instagram.caption, { mode: 'template', index: 0, text: '' });
  assert.equal(s.groups[0].youtube.privacy, 'public');
  assert.equal(s.groups[0].youtube.category, 22);

  const ig = state(IG_ONLY);
  assert.deepEqual(platformCell(ig, ig.groups[0], 'youtube'), { checked: false, disabled: true, reason: 'notConnected' });
  assert.equal(setPlatform(ig, ig.groups[0], 'youtube', true), false);
  assert.equal(ig.groups[0].youtube.on, false);
});

test('platform cells: images and 2+ groups cannot take YouTube; Instagram stays on for 2+', () => {
  const s = state();
  assert.deepEqual(platformCell(s, s.groups[2], 'youtube'), { checked: false, disabled: true, reason: 'ytVideoOnly' });
  s.ticked = [keyOf(s, 'p1.jpg'), keyOf(s, 'p2.jpg')];
  merge(s);
  const c = s.groups[2];
  assert.deepEqual(platformCell(s, c, 'youtube'), { checked: false, disabled: true, reason: 'ytMulti' });
  assert.deepEqual(platformCell(s, c, 'instagram'), { checked: true, disabled: true, reason: 'splitFirst' });
  assert.equal(setPlatform(s, c, 'instagram', false), false);
  assert.equal(c.instagram.on, true);
});

test('merge needs 2+ ticked groups, all with Instagram on, and max 10 files', () => {
  const s = state();
  assert.equal(mergeBlock(s), 'tickTwo');
  s.ticked = [keyOf(s, 'a.mp4')];
  assert.equal(mergeBlock(s), 'tickTwo');
  s.ticked = [keyOf(s, 'a.mp4'), keyOf(s, 'p1.jpg')];
  assert.equal(mergeBlock(s), null);
  s.groups[0].instagram.on = false;
  assert.equal(mergeBlock(s), 'needInstagram', 'checked again even if a ticked group lost Instagram');
  merge(s);
  assert.equal(s.groups.length, 4, 'a blocked merge changes nothing');
  s.groups[0].instagram.on = true;

  merge(s);
  assert.deepEqual(s.groups.map((g) => g.files), [['a.mp4', 'p1.jpg'], ['b.mp4'], ['p2.jpg']]);
  const m = s.groups[0];
  assert.equal(m.instagram.type, 'carousel');
  assert.equal(m.youtube.on, false);
  assert.deepEqual(s.ticked, []);

  const many = state(PROFILE, Array.from({ length: 11 }, (_, i) => file(`i${i}.jpg`, 'image', 10, 10)));
  many.ticked = many.groups.map((g) => g.key);
  assert.equal(mergeBlock(many), 'tooMany');
});

test('split undoes a merge; files reorder inside a group', () => {
  const s = state();
  s.ticked = [keyOf(s, 'a.mp4'), keyOf(s, 'b.mp4'), keyOf(s, 'p1.jpg')];
  merge(s);
  moveFile(s.groups[0], 2, 0);
  assert.deepEqual(s.groups[0].files, ['p1.jpg', 'a.mp4', 'b.mp4']);
  moveFile(s.groups[0], 0, 5);
  assert.deepEqual(s.groups[0].files, ['p1.jpg', 'a.mp4', 'b.mp4']);
  split(s, s.groups[0].key);
  assert.deepEqual(s.groups.map((g) => g.files), [['p1.jpg'], ['a.mp4'], ['b.mp4'], ['p2.jpg']]);
  assert.deepEqual(s.groups.map((g) => g.youtube.on), [false, true, true, false]);
  assert.equal(new Set(s.groups.map((g) => g.key)).size, 4);
});

test('removed uploads leave their groups; a profile change resets choices', () => {
  const s = state();
  s.ticked = [keyOf(s, 'p1.jpg'), keyOf(s, 'p2.jpg')];
  merge(s);
  s.groups[0].slug = 'sea';
  s.order = s.order.filter((f) => f !== 'p1.jpg');
  syncGroups(s);
  assert.deepEqual(s.groups.map((g) => g.files), [['a.mp4'], ['b.mp4'], ['p2.jpg']]);
  assert.equal(s.groups[2].instagram.type, 'image');

  s.groups[0].instagram.type = 'story';
  s.groups[0].youtube.privacy = 'private';
  resetChoices(s);
  assert.equal(s.groups[0].instagram.type, 'reel');
  assert.equal(s.groups[0].youtube.privacy, 'public');
  assert.equal(s.groups[0].slug, 'sea');
});

test('apply to all copies allowed choices; later changes override one group', () => {
  const s = state();
  const [a, b, p1] = s.groups;
  a.instagram.type = 'story';
  assert.equal(applyToAll(s, a.key, 'type'), 2);
  assert.equal(b.instagram.type, 'reel', 'b is 600 s; a story allows 60 s');
  assert.equal(p1.instagram.type, 'story');
  assert.equal(b.youtube.type, 'video', 'b is 600 s; a short allows 180 s');
  b.instagram.type = 'story';
  assert.equal(p1.instagram.type, 'story', 'one group changed alone');
});

test('apply to all for fit, text and YouTube options', () => {
  const s = state();
  const [a, b, p1] = s.groups;
  a.instagram.fit = 'pad';
  a.youtube.fit = 'crop';
  applyToAll(s, a.key, 'fit');
  assert.equal(b.instagram.fit, 'pad');
  assert.equal(b.youtube.fit, 'auto', 'YouTube type video has no fit');
  assert.equal(p1.instagram.fit, 'pad');

  a.instagram.caption = { mode: 'template', index: 1, text: '' };
  a.youtube.title = { mode: 'free', index: 0, text: 'Hello' };
  applyToAll(s, a.key, 'text');
  assert.deepEqual(b.instagram.caption, { mode: 'template', index: 1, text: '' });
  assert.deepEqual(b.youtube.title, { mode: 'free', index: 0, text: 'Hello' });
  assert.deepEqual(p1.youtube.title, { mode: 'template', index: 0, text: '' }, 'YouTube is off for p1');
  b.youtube.title.text = 'Own';
  assert.equal(a.youtube.title.text, 'Hello', 'copies are separate');

  a.youtube.privacy = 'unlisted';
  a.youtube.made_for_kids = true;
  a.youtube.category = 27;
  assert.equal(applyToAll(s, a.key, 'youtube'), 1);
  assert.deepEqual([b.youtube.privacy, b.youtube.made_for_kids, b.youtube.category], ['unlisted', true, 27]);
});

test('counters and text problems use plan rules', () => {
  const s = state();
  const g = s.groups[0];
  g.slug = 'sea';
  assert.deepEqual(varsFor(s, 1, TODAY), { slug: '', date: '2026-12-15', counter: '02', profile: 'cooking' });
  g.instagram.caption = { mode: 'template', index: 1, text: '' };
  const cap = textStatus(s, 0, 'caption', TODAY);
  assert.equal(cap.text, 'sea #cooking');
  assert.deepEqual(cap.counters, [{ unit: 'chars', count: 12, max: 2200 }, { unit: 'hashtags', count: 1, max: 30 }]);
  assert.deepEqual(cap.issues, []);

  g.slug = '';
  assert.equal(textStatus(s, 0, 'title', TODAY).text, '2026-12-15', 'empty title falls back to the date');
  g.youtube.title = { mode: 'free', index: 0, text: '' };
  assert.deepEqual(textStatus(s, 0, 'title', TODAY).issues, [{ code: 'empty' }]);
  g.youtube.description = { mode: 'free', index: 0, text: 'ש'.repeat(2501) };
  const d = textStatus(s, 0, 'description', TODAY);
  assert.deepEqual(d.counters, [{ unit: 'bytes', count: 5002, max: 5000 }]);
  assert.deepEqual(d.issues, [{ code: 'bytes', count: 5002, max: 5000 }]);

  const problems = stepProblems(s, 'text', NO_UPLOADS, TODAY);
  assert.deepEqual(problems.map((p) => `${p.group} ${p.path} ${p.code}`),
    ['0 youtube.title text', '0 youtube.description text']);
  assert.deepEqual(stepProblems(s, 'type', NO_UPLOADS, TODAY), []);
});

test('step problems for profile, upload and platforms', () => {
  const s = state();
  assert.deepEqual(stepProblems(s, 'upload', { busy: true, failed: false }, TODAY).map((p) => p.code), ['uploading']);
  assert.deepEqual(stepProblems(s, 'upload', NO_UPLOADS, TODAY), []);
  s.groups[2].instagram.on = false;
  assert.deepEqual(stepProblems(s, 'platforms', NO_UPLOADS, TODAY).map((p) => `${p.group} ${p.code}`), ['2 noPlatform']);
  s.profileId = '';
  assert.deepEqual(stepProblems(s, 'profile', NO_UPLOADS, TODAY).map((p) => p.code), ['noProfile']);
});

test('fit view: targets and loss per item', () => {
  const s = state();
  const [a, b, p1, p2] = s.groups;
  assert.deepEqual(fitView(s, a, 'instagram')!.items, [{ name: 'a.mp4', loss: 0, fit: 'crop' }]);
  const wide = fitView(s, b, 'instagram')!;
  assert.deepEqual([wide.target.width, wide.target.height], [1080, 1920]);
  assert.equal(wide.items[0].fit, 'pad');
  assert.equal(fitView(s, b, 'youtube'), null, 'YouTube video is not fitted');
  assert.equal(fitView(s, p1, 'youtube'), null, 'YouTube is off');
  const tall = fitView(s, p2, 'instagram')!;
  assert.deepEqual([tall.target.width, tall.target.height], [1000, 1250]);
  assert.equal(tall.items[0].fit, 'pad');
  p2.instagram.fit = 'crop';
  assert.equal(fitView(s, p2, 'instagram')!.items[0].fit, 'crop');
});

test('draft body drops wizard-only keys', () => {
  const s = state();
  s.batch = 'b';
  const body = draftBody(s);
  assert.equal(body.profile, 'cooking');
  assert.equal(body.batch, 'b');
  assert.equal('key' in body.groups[0], false);
  assert.deepEqual(body.groups[0].files, ['a.mp4']);
});

test('a group can be ticked for merging only while Instagram is on', () => {
  const s = state();
  const [a, b] = s.groups;
  setPlatform(s, a, 'instagram', false);
  assert.equal(canTick(a), false);
  tick(s, a, true);
  assert.deepEqual(s.ticked, []);
  tick(s, b, true);
  assert.deepEqual(s.ticked, [b.key]);
  setPlatform(s, b, 'instagram', false);
  assert.deepEqual(s.ticked, [], 'turning Instagram off unticks the group');
  setPlatform(s, a, 'instagram', true);
  tick(s, a, true);
  tick(s, a, false);
  assert.deepEqual(s.ticked, []);
});
