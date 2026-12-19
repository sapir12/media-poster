// What the Queue page, the dry run and the wizard Preview show. Reads only.
import { join } from 'node:path';
import type { Slots } from '../config/profile.ts';
import { storyVideoSeconds } from '../plan/plan.ts';
import { shownError } from '../shared/shownError.ts';
import type { Registry } from '../platforms/platform.ts';
import { slotHistory } from '../store/posts.ts';
import { PLATFORMS, type Platform, type PostRow, type State, type Store } from '../store/store.ts';
import { accountOf, listProfileInfos, ruleOf } from './profiles.ts';
import { compareQueue, IN_FLIGHT, isPickable, ordered } from './queue.ts';
import { groupFolders } from './rename.ts';
import { slotView, upcoming } from './slots.ts';

export interface QueueEntry {
  id: string;
  folder: string | null;
  state: State;
  attempts: number;
  // Final errors only (DESIGN §12); a non-final error is in the Log.
  error: string | null;
  paused: boolean;
  // Expected post time if nothing fails; null when the group will not post as things are.
  at: string | null;
  // Instagram: the image story goes out as a still video of this many seconds (DESIGN §10.1); else null.
  storyVideoSeconds: number | null;
}

export interface QueueView {
  profile: string;
  platform: Platform;
  adapter: boolean;
  // Why the queue is skipped now (e.g. the token or sign-in is marked invalid), or null.
  blocked: string | null;
  rule: Slots | null;
  due: string | null;
  next: string | null;
  groups: QueueEntry[];
}

// Rows that take a slot: in flight first, then pickable, each in queue order.
function slotTakers(rows: PostRow[]): PostRow[] {
  return [...rows.filter((r) => IN_FLIGHT.has(r.state)), ...rows.filter(isPickable)];
}

function times(store: Store, profile: string, platform: Platform, rule: Slots | null, nowMs: number, tz: string, count: number): string[] {
  if (!rule) return [];
  return upcoming(rule, slotHistory(store, profile, platform), nowMs, tz, count);
}

export function queueViews(media: string, store: Store, adapters: Registry, nowMs: number, tz: string): QueueView[] {
  const out: QueueView[] = [];
  for (const p of listProfileInfos(media)) {
    if (!p.profile) continue;
    const folders = new Map(groupFolders(p.dir).map((g) => [g.name.id, g.folder]));
    for (const platform of PLATFORMS) {
      if (!accountOf(p.profile, platform)) continue;
      const rule = ruleOf(p.profile, platform);
      const rows = ordered(store, p.id, platform);
      const takers = slotTakers(rows);
      const at = times(store, p.id, platform, rule, nowMs, tz, takers.length);
      const slot = rule ? slotView(rule, slotHistory(store, p.id, platform), nowMs, tz) : null;
      const adapter = adapters(platform, p.id);
      out.push({
        profile: p.id,
        platform,
        adapter: adapter !== null,
        blocked: adapter?.blocked?.() ?? null,
        rule,
        due: slot?.due ?? null,
        next: slot?.next ?? null,
        groups: rows.map((r) => {
          const i = takers.indexOf(r);
          const folder = folders.get(r.group_id) ?? null;
          return {
            id: r.group_id, folder, state: r.state, attempts: r.attempts,
            error: shownError(r.state, r.error), paused: r.paused === 1, at: i >= 0 ? (at[i] ?? null) : null,
            storyVideoSeconds: platform === 'instagram' && folder ? storyVideoSeconds(join(p.dir, folder)) : null,
          };
        }),
      });
    }
  }
  return out;
}

const virtual = (profile: string, groupId: string, platform: Platform): PostRow => ({
  profile, group_id: groupId, platform, state: 'pending', attempts: 0, paused: 0, container_id: null, remote_id: null,
  url: null, error: null, queue_pos: null, published_at: null, updated_at: '', publish_sent_at: null,
});

// Where groups would land in a queue: the existing row of a group (invalid counts as fixed), or a new pending row.
export function landing(
  store: Store, profile: string, platform: Platform, rule: Slots | null, ids: string[], nowMs: number, tz: string,
): Map<string, string | null> {
  const asked = new Set(ids);
  const rows = ordered(store, profile, platform)
    .map((r) => (asked.has(r.group_id) && r.state === 'invalid' ? { ...r, state: 'pending' as const } : r));
  const known = new Set(rows.map((r) => r.group_id));
  const all = [...rows, ...ids.filter((id) => !known.has(id)).map((id) => virtual(profile, id, platform))].sort(compareQueue);
  const takers = slotTakers(all);
  const at = times(store, profile, platform, rule, nowMs, tz, takers.length);
  const out = new Map<string, string | null>();
  for (const id of ids) {
    const i = takers.findIndex((r) => r.group_id === id);
    out.set(id, i >= 0 ? (at[i] ?? null) : null);
  }
  return out;
}
