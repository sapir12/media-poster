// Wall-clock time in a named time zone, without changing the process time zone.

export interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  // 0 = Sunday.
  wd: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formats = new Map<string, Intl.DateTimeFormat>();

export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(tz, f);
  }
  return f;
}

export function wall(ms: number, tz: string): Wall {
  const p: Record<string, string> = {};
  for (const part of format(tz).formatToParts(ms)) p[part.type] = part.value;
  return {
    y: Number(p.year), mo: Number(p.month), d: Number(p.day),
    h: Number(p.hour) % 24, mi: Number(p.minute), s: Number(p.second), wd: WEEKDAYS.indexOf(p.weekday),
  };
}

function offset(ms: number, tz: string): number {
  const w = wall(ms, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

// The instant of a wall time. A time skipped by a clock change moves forward by the change;
// a time that occurs twice gives the later one.
export function instant(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const local = Date.UTC(y, mo - 1, d, h, mi);
  const day = 86_400_000;
  const candidates = [offset(local - day, tz), offset(local + day, tz)].map((o) => local - o);
  const valid = candidates.filter((t) => local - offset(t, tz) === t);
  return Math.max(...(valid.length > 0 ? valid : candidates));
}

// The calendar date n days after (y, mo, d).
export function addDays(y: number, mo: number, d: number, n: number): { y: number; mo: number; d: number; wd: number } {
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
}

const pad = (n: number): string => String(n).padStart(2, '0');

// "2026-12-15 18:00" in the zone.
export function localText(iso: string, tz: string): string {
  const w = wall(Date.parse(iso), tz);
  return `${w.y}-${pad(w.mo)}-${pad(w.d)} ${pad(w.h)}:${pad(w.mi)}`;
}
