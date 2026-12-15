// DESIGN §8. Pure: the clock (nowMs) and the time zone (tz) are inputs.
import { DAYS, type Slots } from '../config/profile.ts';
import { addDays, instant, wall } from './time.ts';

export interface History {
  // slot_used.slot_at of this queue (ISO).
  used: string[];
  // Latest published_at of this queue (ISO), or null.
  lastPublished: string | null;
}

export interface SlotView {
  // The slot to serve now (≤ now, not used), or null.
  due: string | null;
  // The next slot after now, when none is due.
  next: string | null;
  // `at`, first run of the queue: the latest past slot, to record as skipped.
  skip: string | null;
}

const SEARCH_DAYS = 8;
const iso = (ms: number): string => new Date(ms).toISOString();

export function intervalMs(every: string): number {
  const n = Number(every.slice(0, -1));
  return every.endsWith('m') ? n * 60_000 : n * 3_600_000;
}

type AtRule = { at: string[]; days: string[] };

// Slot instants of the local day `offset` days from the day of nowMs, earliest first.
function dayTimes(rule: AtRule, nowMs: number, offset: number, tz: string): number[] {
  const today = wall(nowMs, tz);
  const day = addDays(today.y, today.mo, today.d, offset);
  if (!rule.days.includes(DAYS[day.wd])) return [];
  return rule.at
    .map((t) => instant(day.y, day.mo, day.d, Number(t.slice(0, 2)), Number(t.slice(3, 5)), tz))
    .sort((a, b) => a - b);
}

function latestAt(rule: AtRule, nowMs: number, tz: string): number | null {
  for (let o = 0; o >= -SEARCH_DAYS; o--) {
    const past = dayTimes(rule, nowMs, o, tz).filter((t) => t <= nowMs);
    if (past.length > 0) return past[past.length - 1];
  }
  return null;
}

function nextAt(rule: AtRule, afterMs: number, tz: string): number | null {
  for (let o = -1; o <= SEARCH_DAYS; o++) {
    const later = dayTimes(rule, afterMs, o, tz).filter((t) => t > afterMs);
    if (later.length > 0) return later[0];
  }
  return null;
}

const maxOf = (list: string[]): number | null =>
  list.length === 0 ? null : Math.max(...list.map((s) => Date.parse(s)));

export function slotView(rule: Slots, h: History, nowMs: number, tz: string): SlotView {
  const used = new Set(h.used);
  if ('every' in rule) {
    const step = intervalMs(rule.every);
    const anchor = maxOf([...h.used, ...(h.lastPublished ? [h.lastPublished] : [])]);
    if (anchor === null) return { due: iso(nowMs), next: null, skip: null };
    if (anchor + step > nowMs) return { due: null, next: iso(anchor + step), skip: null };
    const slot = anchor + Math.floor((nowMs - anchor) / step) * step;
    return used.has(iso(slot))
      ? { due: null, next: iso(slot + step), skip: null }
      : { due: iso(slot), next: null, skip: null };
  }
  const next = nextAt(rule, nowMs, tz);
  const nextIso = next === null ? null : iso(next);
  const latest = latestAt(rule, nowMs, tz);
  if (latest === null) return { due: null, next: nextIso, skip: null };
  if (h.used.length === 0 && h.lastPublished === null) return { due: null, next: nextIso, skip: iso(latest) };
  // A slot at or before the newest used slot or the newest post (post now included) is spent.
  const floor = maxOf([...h.used, ...(h.lastPublished ? [h.lastPublished] : [])]);
  if (used.has(iso(latest)) || (floor !== null && latest <= floor)) return { due: null, next: nextIso, skip: null };
  return { due: iso(latest), next: null, skip: null };
}

// The next `count` slot times, one post each, starting with the due slot if there is one.
export function upcoming(rule: Slots, h: History, nowMs: number, tz: string, count: number): string[] {
  const view = slotView(rule, h, nowMs, tz);
  const first = view.due ?? view.next;
  if (first === null || count <= 0) return [];
  const out = [first];
  if ('every' in rule) {
    const step = intervalMs(rule.every);
    while (out.length < count) out.push(iso(Date.parse(out[out.length - 1]) + step));
    return out;
  }
  let t = view.due ? nowMs : Date.parse(first);
  while (out.length < count) {
    const n = nextAt(rule, t, tz);
    if (n === null) break;
    out.push(iso(n));
    t = n;
  }
  return out;
}
