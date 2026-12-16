// Tunnel back-off (DESIGN §9 step 9): after a tunnel failure, runs hold uploads that need the tunnel for 30 min,
// so a broken tunnel is not started every 5 minutes. data/tunnel-backoff.json = { failed_at, until, reason }.
// Post now ignores it and tries once.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const BACKOFF_MS = 30 * 60_000;

export interface Backoff {
  failed_at: string;
  until: string;
  reason: string;
}

export const backoffPath = (data: string): string => join(data, 'tunnel-backoff.json');

export function setBackoff(data: string, now: Date, reason: string): Backoff {
  const b: Backoff = { failed_at: now.toISOString(), until: new Date(now.getTime() + BACKOFF_MS).toISOString(), reason };
  mkdirSync(data, { recursive: true });
  writeFileSync(backoffPath(data), JSON.stringify(b));
  return b;
}

// The back-off in force at `now`, else null.
export function activeBackoff(data: string, now: Date): Backoff | null {
  const file = backoffPath(data);
  if (!existsSync(file)) return null;
  try {
    const b = JSON.parse(readFileSync(file, 'utf8')) as Backoff;
    return Date.parse(b.until) > now.getTime() ? b : null;
  } catch {
    return null;
  }
}

export function clearBackoff(data: string): void {
  rmSync(backoffPath(data), { force: true });
}
