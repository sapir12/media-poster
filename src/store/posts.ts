// Row changes used by publish and the Queue page. Each state change checks the state it expects,
// so a row changed by another process (plan, the UI) is left alone.
import { redact } from '../config/redact.ts';
import type { History } from '../publish/slots.ts';
import type { Level, Platform, PostKey, PostRow, State, Store } from './store.ts';

export type RowFields = Partial<Pick<PostRow,
  'state' | 'attempts' | 'error' | 'container_id' | 'remote_id' | 'url' | 'published_at' | 'publish_sent_at' | 'queue_pos'>>;

export interface Note {
  level: Level;
  message: string;
}

const KEY = 'profile = ? AND group_id = ? AND platform = ?';
const keyArgs = (k: PostKey): string[] => [k.profile, k.groupId, k.platform];

// Sets fields when the row is in state `from`. true = changed.
export function change(store: Store, key: PostKey, from: State, fields: RowFields, now: Date, note?: Note): boolean {
  const cols = Object.keys(fields) as (keyof RowFields)[];
  const sets = [...cols.map((c) => `${c} = ?`), 'updated_at = ?'].join(', ');
  const values = cols.map((c) => (c === 'error' && fields.error ? redact(fields.error) : fields[c] ?? null));
  return store.transaction(() => {
    const r = store.db.prepare(`UPDATE post SET ${sets} WHERE ${KEY} AND state = ?`)
      .run(...values, now.toISOString(), ...keyArgs(key), from);
    if (r.changes !== 1) return false;
    if (note) store.logEvent(key, note.level, note.message);
    return true;
  });
}

// Queue page fields (queue_pos, paused) whatever the state. updated_at stays: it times in-flight rows.
export function setFields(store: Store, key: PostKey, fields: { queue_pos?: number; paused?: number }): boolean {
  const cols = Object.keys(fields) as ('queue_pos' | 'paused')[];
  const r = store.db.prepare(`UPDATE post SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE ${KEY}`)
    .run(...cols.map((c) => fields[c] ?? null), ...keyArgs(key));
  return r.changes === 1;
}

export function queueRows(store: Store, profile: string, platform: Platform): PostRow[] {
  return store.db.prepare("SELECT * FROM post WHERE profile = ? AND platform = ? AND state != 'published'")
    .all(profile, platform) as unknown as PostRow[];
}

export function useSlot(store: Store, profile: string, platform: Platform, slotAt: string, groupId: string | null, result: string): boolean {
  const r = store.db.prepare('INSERT OR IGNORE INTO slot_used (profile, platform, slot_at, group_id, result) VALUES (?, ?, ?, ?, ?)')
    .run(profile, platform, slotAt, groupId, result);
  return r.changes === 1;
}

export function slotHistory(store: Store, profile: string, platform: Platform): History {
  const used = (store.db.prepare('SELECT slot_at FROM slot_used WHERE profile = ? AND platform = ?')
    .all(profile, platform) as { slot_at: string }[]).map((r) => r.slot_at);
  const last = store.db.prepare(
    "SELECT MAX(published_at) AS at FROM post WHERE profile = ? AND platform = ? AND state = 'published'",
  ).get(profile, platform) as { at: string | null };
  return { used, lastPublished: last.at };
}
