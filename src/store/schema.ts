export const SCHEMA = `
CREATE TABLE IF NOT EXISTS post (
  profile       TEXT NOT NULL,
  group_id      TEXT NOT NULL,
  platform      TEXT NOT NULL,
  state         TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  paused        INTEGER NOT NULL DEFAULT 0,
  container_id  TEXT,
  remote_id     TEXT,
  url           TEXT,
  error         TEXT,
  queue_pos     REAL,
  published_at  TEXT,
  updated_at    TEXT NOT NULL,
  publish_sent_at TEXT,
  PRIMARY KEY (profile, group_id, platform)
);

CREATE TABLE IF NOT EXISTS slot_used (
  profile TEXT, platform TEXT, slot_at TEXT, group_id TEXT, result TEXT,
  PRIMARY KEY (profile, platform, slot_at)
);

-- YouTube quota used per Pacific-time day (DESIGN §9 step 3). bucket: uploads | units.
CREATE TABLE IF NOT EXISTS yt_quota (
  day TEXT NOT NULL, bucket TEXT NOT NULL, used INTEGER NOT NULL,
  PRIMARY KEY (day, bucket)
);

CREATE TABLE IF NOT EXISTS event (
  at TEXT, profile TEXT, group_id TEXT, platform TEXT, level TEXT, message TEXT
);
`;

// Columns added after the first release: [user_version, SQL].
export const MIGRATIONS: [number, string][] = [
  [1, 'ALTER TABLE post ADD COLUMN publish_sent_at TEXT'],
];
