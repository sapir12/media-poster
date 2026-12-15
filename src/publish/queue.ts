// One queue per (profile, platform). Order: rows with queue_pos first (by queue_pos), then the rest by group ID.
import { queueRows, setFields } from '../store/posts.ts';
import type { Platform, PostRow, State, Store } from '../store/store.ts';

export const IN_FLIGHT = new Set<State>(['converting', 'uploading', 'processing']);

const byId = (a: PostRow, b: PostRow): number => (a.group_id < b.group_id ? -1 : a.group_id > b.group_id ? 1 : 0);

export function compareQueue(a: PostRow, b: PostRow): number {
  if (a.queue_pos !== null && b.queue_pos !== null) return a.queue_pos - b.queue_pos || byId(a, b);
  if (a.queue_pos !== null) return -1;
  if (b.queue_pos !== null) return 1;
  return byId(a, b);
}

export const isPickable = (r: PostRow): boolean => r.state === 'pending' && r.paused === 0;

// Every row not published yet, in queue order.
export function ordered(store: Store, profile: string, platform: Platform): PostRow[] {
  return queueRows(store, profile, platform).sort(compareQueue);
}

export function firstPickable(store: Store, profile: string, platform: Platform): PostRow | undefined {
  return ordered(store, profile, platform).find(isPickable);
}

export function inFlight(store: Store, profile: string, platform: Platform): PostRow[] {
  return ordered(store, profile, platform).filter((r) => IN_FLIGHT.has(r.state));
}

// Writes queue_pos 1…n: the listed groups first, then the others in their current order.
export function setOrder(store: Store, profile: string, platform: Platform, ids: string[]): void {
  const rows = ordered(store, profile, platform);
  const known = new Set(rows.map((r) => r.group_id));
  const listed = ids.filter((id, i) => known.has(id) && ids.indexOf(id) === i);
  const rest = rows.map((r) => r.group_id).filter((id) => !listed.includes(id));
  store.transaction(() => {
    [...listed, ...rest].forEach((groupId, i) => setFields(store, { profile, groupId, platform }, { queue_pos: i + 1 }));
  });
}

// Skip = move to the end of the queue.
export function moveToEnd(store: Store, profile: string, platform: Platform, groupId: string): void {
  const ids = ordered(store, profile, platform).map((r) => r.group_id).filter((id) => id !== groupId);
  setOrder(store, profile, platform, [...ids, groupId]);
}
