import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA } from './schema.ts';

export const PLATFORMS = ['instagram', 'youtube'] as const;
export type Platform = (typeof PLATFORMS)[number];
export type State =
  | 'invalid' | 'pending' | 'converting' | 'uploading' | 'processing' | 'published' | 'failed';
export type Level = 'info' | 'warn' | 'error';

export interface PostKey {
  profile: string;
  groupId: string;
  platform: Platform;
}

export interface PostRow {
  profile: string;
  group_id: string;
  platform: Platform;
  state: State;
  attempts: number;
  paused: number;
  container_id: string | null;
  remote_id: string | null;
  url: string | null;
  error: string | null;
  queue_pos: number | null;
  published_at: string | null;
  updated_at: string;
}

export interface EventRow {
  at: string;
  profile: string | null;
  group_id: string | null;
  platform: string | null;
  level: Level;
  message: string;
}

export interface EventFilter {
  profile?: string;
  platform?: string;
  level?: string;
  limit?: number;
}

export interface Store {
  getPost(key: PostKey): PostRow | undefined;
  listPosts(profile: string, groupId: string): PostRow[];
  setState(key: PostKey, state: State, error: string | null, event?: { level: Level; message: string }): void;
  setPaused(key: PostKey, paused: boolean): void;
  deletePost(key: PostKey): void;
  logEvent(key: Partial<PostKey>, level: Level, message: string): void;
  listEvents(): EventRow[];
  queryEvents(filter: EventFilter): EventRow[];
  transaction<T>(fn: () => T): T;
  close(): void;
}

export function open(dbPath: string): Store {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);

  const getStmt = db.prepare('SELECT * FROM post WHERE profile = ? AND group_id = ? AND platform = ?');
  const listStmt = db.prepare('SELECT * FROM post WHERE profile = ? AND group_id = ? ORDER BY platform');
  const upsertStmt = db.prepare(`
    INSERT INTO post (profile, group_id, platform, state, error, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (profile, group_id, platform)
    DO UPDATE SET state = excluded.state, error = excluded.error, updated_at = excluded.updated_at`);
  const pausedStmt = db.prepare(
    'UPDATE post SET paused = ?, updated_at = ? WHERE profile = ? AND group_id = ? AND platform = ?');
  const deleteStmt = db.prepare('DELETE FROM post WHERE profile = ? AND group_id = ? AND platform = ?');
  const eventStmt = db.prepare(
    'INSERT INTO event (at, profile, group_id, platform, level, message) VALUES (?, ?, ?, ?, ?, ?)');
  const eventsStmt = db.prepare('SELECT * FROM event ORDER BY rowid');
  const queryStmt = db.prepare(`
    SELECT at, profile, group_id, platform, level, message FROM event
    WHERE (:profile = '' OR profile = :profile)
      AND (:platform = '' OR platform = :platform)
      AND (:level = '' OR level = :level)
    ORDER BY rowid DESC LIMIT :limit`);

  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function logEvent(key: Partial<PostKey>, level: Level, message: string): void {
    eventStmt.run(new Date().toISOString(), key.profile ?? null, key.groupId ?? null, key.platform ?? null, level, message);
  }

  return {
    getPost: (k) => getStmt.get(k.profile, k.groupId, k.platform) as PostRow | undefined,
    listPosts: (profile, groupId) => listStmt.all(profile, groupId) as unknown as PostRow[],
    setState(key, state, error, event) {
      transaction(() => {
        upsertStmt.run(key.profile, key.groupId, key.platform, state, error, new Date().toISOString());
        if (event) logEvent(key, event.level, event.message);
      });
    },
    setPaused: (k, paused) => {
      pausedStmt.run(paused ? 1 : 0, new Date().toISOString(), k.profile, k.groupId, k.platform);
    },
    deletePost: (k) => { deleteStmt.run(k.profile, k.groupId, k.platform); },
    logEvent,
    listEvents: () => eventsStmt.all() as unknown as EventRow[],
    queryEvents: (f) => queryStmt.all({
      profile: f.profile ?? '', platform: f.platform ?? '', level: f.level ?? '', limit: f.limit ?? 500,
    }) as unknown as EventRow[],
    transaction,
    close: () => db.close(),
  };
}
