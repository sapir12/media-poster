import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MIGRATIONS, SCHEMA } from './schema.ts';
import { redact } from '../config/redact.ts';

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
  publish_sent_at: string | null;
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
  db: DatabaseSync;
}

function migrate(db: DatabaseSync): void {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const columns = new Set((db.prepare('PRAGMA table_info(post)').all() as { name: string }[]).map((c) => c.name));
  for (const [v, sql] of MIGRATIONS) {
    if (v <= version) continue;
    const added = /ADD COLUMN (\w+)/.exec(sql)?.[1];
    if (!added || !columns.has(added)) db.exec(sql);
    db.exec(`PRAGMA user_version = ${v}`);
  }
}

// readOnly: for dry runs; the file must exist and is never changed.
export function open(dbPath: string, opts: { readOnly?: boolean } = {}): Store {
  const readOnly = opts.readOnly === true;
  if (dbPath !== ':memory:' && !readOnly) mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath, { readOnly });
  db.exec('PRAGMA busy_timeout = 10000');
  if (!readOnly) {
    db.exec(SCHEMA);
    migrate(db);
  }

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

  let depth = 0;
  // Nested calls join the outer transaction.
  function transaction<T>(fn: () => T): T {
    if (depth > 0) return fn();
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      depth--;
    }
  }

  function logEvent(key: Partial<PostKey>, level: Level, message: string): void {
    eventStmt.run(new Date().toISOString(), key.profile ?? null, key.groupId ?? null, key.platform ?? null, level, redact(message));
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
    db,
  };
}
