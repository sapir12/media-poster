import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Slots } from '../src/config/profile.ts';
import { slotView, upcoming, type History } from '../src/publish/slots.ts';
import { instant, localText } from '../src/publish/time.ts';

const JLM = 'Asia/Jerusalem';
const NY = 'America/New_York';
const ALL = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const H = 3_600_000;

// Local wall time "YYYY-MM-DD HH:MM" in tz → ms.
function at(text: string, tz = JLM): number {
  const [d, t] = text.split(' ');
  const [y, mo, day] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return instant(y, mo, day, h, mi, tz);
}
const iso = (ms: number): string => new Date(ms).toISOString();
const hist = (used: number[] = [], last: number | null = null): History =>
  ({ used: used.map(iso), lastPublished: last === null ? null : iso(last) });

const daily: Slots = { at: ['18:00'], days: [...ALL] };

test('every: first run, normal, not yet due', () => {
  const rule: Slots = { every: '8h' };
  const now = at('2026-12-15 10:00');
  assert.deepEqual(slotView(rule, hist(), now, JLM), { due: iso(now), next: null, skip: null });
  const last = at('2026-12-15 08:00');
  assert.deepEqual(slotView(rule, hist([], last), now, JLM), { due: null, next: iso(last + 8 * H), skip: null });
  assert.equal(slotView(rule, hist([], last), last + 8 * H + 5 * 60_000, JLM).due, iso(last + 8 * H));
  assert.equal(slotView({ every: '90m' }, hist([], last), last + 90 * 60_000, JLM).due, iso(last + 90 * 60_000));
});

test('every: PC off 3 days → one due slot, the latest; used → next is one interval later', () => {
  const rule: Slots = { every: '8h' };
  const last = at('2026-12-12 09:00');
  const now = last + 72 * H + 3 * H;
  const v = slotView(rule, hist([], last), now, JLM);
  assert.equal(v.due, iso(last + 72 * H));
  const after = slotView(rule, hist([last + 72 * H], last), now, JLM);
  assert.deepEqual(after, { due: null, next: iso(last + 80 * H), skip: null });
});

test('every: the anchor is the later of last post and last used slot; an error keeps the same slot', () => {
  const rule: Slots = { every: '72h' };
  const posted = at('2026-12-14 17:00');
  const empty = at('2026-12-15 09:00');
  assert.equal(slotView(rule, hist([empty], posted), empty + 72 * H, JLM).due, iso(empty + 72 * H));
  const now = posted + 72 * H + 10 * 60_000;
  assert.equal(slotView(rule, hist([], posted), now, JLM).due, slotView(rule, hist([], posted), now + 5 * 60_000, JLM).due);
});

test('every: an interval is real hours, also across a clock change', () => {
  const last = Date.parse('2026-03-08T05:00:00Z');
  assert.equal(slotView({ every: '24h' }, hist([], last), last + 24 * H, NY).due, iso(last + 24 * H));
});

test('at: normal day, before and after the time', () => {
  const used = [at('2026-12-14 18:00')];
  assert.deepEqual(slotView(daily, hist(used), at('2026-12-15 17:00'), JLM),
    { due: null, next: iso(at('2026-12-15 18:00')), skip: null });
  assert.deepEqual(slotView(daily, hist(used), at('2026-12-15 18:05'), JLM),
    { due: iso(at('2026-12-15 18:00')), next: null, skip: null });
  assert.equal(slotView(daily, hist(used), at('2026-12-15 18:00'), JLM).due, iso(at('2026-12-15 18:00')));
});

test('at: first run records the latest past slot as skipped and waits for the next time', () => {
  const v = slotView(daily, hist(), at('2026-12-15 10:00'), JLM);
  assert.deepEqual(v, { due: null, next: iso(at('2026-12-15 18:00')), skip: iso(at('2026-12-14 18:00')) });
  const later = slotView(daily, hist([at('2026-12-14 18:00')]), at('2026-12-15 18:01'), JLM);
  assert.equal(later.due, iso(at('2026-12-15 18:00')));
});

test('at: PC off 3 days → exactly one due slot; used → nothing due', () => {
  const rule: Slots = { at: ['09:00', '18:00'], days: [...ALL] };
  const now = at('2026-12-15 20:00');
  const v = slotView(rule, hist([at('2026-12-12 18:00')]), now, JLM);
  assert.equal(v.due, iso(at('2026-12-15 18:00')));
  const used = hist([at('2026-12-12 18:00'), at('2026-12-15 18:00')]);
  assert.deepEqual(slotView(rule, used, now, JLM), { due: null, next: iso(at('2026-12-16 09:00')), skip: null });
});

test('at: a slot older than the newest used slot is never due', () => {
  const v = slotView(daily, hist([at('2026-12-15 09:00')]), at('2026-12-15 10:00'), JLM);
  assert.deepEqual(v, { due: null, next: iso(at('2026-12-15 18:00')), skip: null });
});

test('at: days and times; empty days → no slot', () => {
  const rule: Slots = { at: ['18:00', '09:00'], days: ['mon'] };
  const used = hist([at('2026-12-07 18:00')]);
  assert.equal(slotView(rule, used, at('2026-12-15 12:00'), JLM).due, iso(at('2026-12-14 18:00')));
  assert.equal(slotView(rule, used, at('2026-12-14 12:00'), JLM).due, iso(at('2026-12-14 09:00')));
  assert.equal(slotView(rule, hist([at('2026-12-14 18:00')]), at('2026-12-15 12:00'), JLM).next, iso(at('2026-12-21 09:00')));
  assert.deepEqual(slotView({ at: ['18:00'], days: [] }, used, at('2026-12-15 12:00'), JLM), { due: null, next: null, skip: null });
});

test('at: midnight', () => {
  const used = hist([at('2026-12-13 23:59')]);
  assert.equal(slotView({ at: ['00:00'], days: [...ALL] }, used, at('2026-12-15 00:00'), JLM).due, iso(at('2026-12-15 00:00')));
  assert.equal(slotView({ at: ['23:59'], days: [...ALL] }, used, at('2026-12-15 00:01'), JLM).due, iso(at('2026-12-14 23:59')));
  assert.equal(slotView({ at: ['23:59'], days: ['mon'] }, used, at('2026-12-15 00:01'), JLM).due, iso(at('2026-12-14 23:59')));
});

test('at: clock changes keep the local time (New York)', () => {
  const used = hist([Date.parse('2026-03-06T23:00:00Z')]);
  assert.equal(slotView(daily, used, Date.parse('2026-03-07T23:30:00Z'), NY).due, '2026-03-07T23:00:00.000Z');
  assert.equal(slotView(daily, used, Date.parse('2026-03-09T22:30:00Z'), NY).due, '2026-03-09T22:00:00.000Z');
  const gap: Slots = { at: ['02:30'], days: [...ALL] };
  assert.equal(slotView(gap, used, Date.parse('2026-03-08T12:00:00Z'), NY).due, '2026-03-08T07:30:00.000Z');
  const twice: Slots = { at: ['01:30'], days: [...ALL] };
  assert.equal(slotView(twice, used, Date.parse('2026-11-01T12:00:00Z'), NY).due, '2026-11-01T06:30:00.000Z');
  assert.equal(localText('2026-03-09T22:00:00.000Z', NY), '2026-03-09 18:00');
});

test('at: clock change in Jerusalem (Friday 27 March 2026)', () => {
  const used = hist([at('2026-03-25 18:00')]);
  assert.equal(slotView(daily, used, at('2026-03-27 19:00'), JLM).due, '2026-03-27T15:00:00.000Z');
  assert.equal(slotView(daily, used, at('2026-03-26 19:00'), JLM).due, '2026-03-26T16:00:00.000Z');
});

test('upcoming: due slot first, then the next ones', () => {
  const used = hist([at('2026-12-14 18:00')]);
  assert.deepEqual(upcoming(daily, used, at('2026-12-15 19:00'), JLM, 3).map((s) => localText(s, JLM)),
    ['2026-12-15 18:00', '2026-12-16 18:00', '2026-12-17 18:00']);
  const last = at('2026-12-14 17:00');
  assert.deepEqual(upcoming({ every: '72h' }, hist([], last), at('2026-12-15 10:00'), JLM, 2).map((s) => localText(s, JLM)),
    ['2026-12-17 17:00', '2026-12-20 17:00']);
  assert.deepEqual(upcoming(daily, hist(), at('2026-12-15 10:00'), JLM, 1).map((s) => localText(s, JLM)), ['2026-12-15 18:00']);
});

test('at: a post (post now included) spends every slot at or before it; later slots stay due', () => {
  const posted = at('2026-12-15 13:55');
  assert.deepEqual(slotView(daily, hist([], posted), at('2026-12-15 14:00'), JLM),
    { due: null, next: iso(at('2026-12-15 18:00')), skip: null }, 'fresh queue + post now: no post for yesterday');
  assert.equal(slotView(daily, hist([], posted), at('2026-12-15 18:05'), JLM).due, iso(at('2026-12-15 18:00')));
  const used = [at('2026-12-14 18:00')];
  const early = at('2026-12-15 17:55');
  assert.equal(slotView(daily, hist(used, early), at('2026-12-15 18:00'), JLM).due, iso(at('2026-12-15 18:00')),
    'post now at 17:55 does not take the 18:00 slot');
  const old = [at('2026-12-12 18:00')];
  assert.deepEqual(slotView(daily, hist(old, posted), at('2026-12-15 14:00'), JLM),
    { due: null, next: iso(at('2026-12-15 18:00')), skip: null }, 'no catch-up after post now');
});

test('every: a post (post now included) moves the next slot', () => {
  const rule: Slots = { every: '8h' };
  const posted = at('2026-12-15 13:55');
  assert.deepEqual(slotView(rule, hist([at('2026-12-12 18:00')], posted), at('2026-12-15 14:00'), JLM),
    { due: null, next: iso(posted + 8 * H), skip: null });
  assert.deepEqual(slotView(rule, hist([], posted), at('2026-12-15 14:00'), JLM),
    { due: null, next: iso(posted + 8 * H), skip: null });
});
