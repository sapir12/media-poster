// YouTube quota of the one Google project, for all profiles (DESIGN §9 step 3, §14.2).
// Two buckets per Pacific-time day: uploads (videos.insert) and units (all other calls).
import type { Settings } from '../config/settings.ts';
import { addDays, instant, localText, wall } from '../publish/time.ts';
import type { Store } from '../store/store.ts';

export const PACIFIC = 'America/Los_Angeles';
export type Bucket = 'uploads' | 'units';

// Costs from Google's quota table (checked Dec 2026, DESIGN §18).
export const COST = { insert: 1, thumbnail: 50, list: 1 } as const;
// A list call or two may follow an upload (recovery); kept free in the units bucket.
const LIST_RESERVE = 2;

const pad = (n: number): string => String(n).padStart(2, '0');

export function pacificDay(ms: number): string {
  const w = wall(ms, PACIFIC);
  return `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
}

// The next midnight in Pacific Time, as an instant.
export function nextReset(ms: number): number {
  const w = wall(ms, PACIFIC);
  const d = addDays(w.y, w.mo, w.d, 1);
  return instant(d.y, d.mo, d.d, 0, 0, PACIFIC);
}

export interface QuotaUse {
  day: string;
  uploads: number;
  uploadsMax: number;
  units: number;
  unitsMax: number;
  // ISO time of the next reset.
  resetsAt: string;
}

export class QuotaLedger {
  private store: Store | null;
  private limits: Settings['youtube'];
  private now: () => Date;

  constructor(store: Store | null, limits: Settings['youtube'], now: () => Date = () => new Date()) {
    this.store = store;
    this.limits = limits;
    this.now = now;
  }

  private read(day: string, bucket: Bucket): number {
    if (!this.store) return 0;
    try {
      const r = this.store.db.prepare('SELECT used FROM yt_quota WHERE day = ? AND bucket = ?').get(day, bucket) as { used: number } | undefined;
      return r?.used ?? 0;
    } catch {
      return 0;
    }
  }

  use(): QuotaUse {
    const ms = this.now().getTime();
    const day = pacificDay(ms);
    return {
      day,
      uploads: this.read(day, 'uploads'),
      uploadsMax: this.limits.uploads_per_day,
      units: this.read(day, 'units'),
      unitsMax: this.limits.quota_per_day,
      resetsAt: new Date(nextReset(ms)).toISOString(),
    };
  }

  add(bucket: Bucket, n: number): void {
    if (!this.store || n <= 0) return;
    const day = pacificDay(this.now().getTime());
    this.store.db.prepare(
      'INSERT INTO yt_quota (day, bucket, used) VALUES (?, ?, ?) ON CONFLICT (day, bucket) DO UPDATE SET used = used + excluded.used',
    ).run(day, bucket, n);
  }

  // Google answered quotaExceeded: count the bucket as full until the reset.
  fill(bucket: Bucket): void {
    const u = this.use();
    const left = bucket === 'uploads' ? u.uploadsMax - u.uploads : u.unitsMax - u.units;
    this.add(bucket, left);
  }

  // Uploads still allowed today.
  uploadsLeft(): number {
    const u = this.use();
    if (u.units + COST.thumbnail + LIST_RESERVE > u.unitsMax) return 0;
    return Math.max(0, u.uploadsMax - u.uploads);
  }

  canUpload(thumbnail: boolean): boolean {
    const u = this.use();
    const units = (thumbnail ? COST.thumbnail : 0) + LIST_RESERVE;
    return u.uploads + COST.insert <= u.uploadsMax && u.units + units <= u.unitsMax;
  }

  canSpend(units: number): boolean {
    const u = this.use();
    return u.units + units <= u.unitsMax;
  }

  reachedText(tz: string): string {
    return `YouTube daily quota reached; resets at midnight Pacific Time (${localText(this.use().resetsAt, tz)})`;
  }
}
