-- Barvysta TV menu: TVs, their page lists, pages, pairing and admin sessions.

-- One row per TV. The device token is stored only as a SHA-256 hash.
CREATE TABLE screens (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  device_id TEXT,
  device_token_hash TEXT UNIQUE,
  page_seconds INTEGER NOT NULL DEFAULT 30 CHECK (page_seconds BETWEEN 10 AND 120),
  paired_at INTEGER,
  last_seen INTEGER,
  last_version TEXT,
  app_version TEXT,
  resolution TEXT,
  offline_status TEXT,            -- JSON from the TV: {ready, bytes, missing, version}
  command TEXT,                   -- 'reload' | 'restart', cleared when the TV reports it
  created_at INTEGER NOT NULL
);

-- A page is one 1920x1080 screen. Draft and published JSON are validated with src/board/types.ts.
CREATE TABLE pages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  published_json TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE page_history (
  page_id INTEGER NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  json TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  published_by INTEGER,           -- Telegram id
  PRIMARY KEY (page_id, version)
);

-- The ordered pages of a TV. With 2 or more pages the TV shows them in turn.
CREATE TABLE screen_pages (
  screen_id INTEGER NOT NULL REFERENCES screens (id) ON DELETE CASCADE,
  page_id INTEGER NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (screen_id, position)
);
CREATE INDEX screen_pages_page ON screen_pages (page_id);

-- Short-lived codes that a new TV shows. screen_id is set when an admin enters the code.
CREATE TABLE pairings (
  code TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  screen_id INTEGER REFERENCES screens (id) ON DELETE CASCADE,
  token TEXT                      -- the new device token, handed to the TV once, then deleted
);

-- Settings for all TVs: hidden Poster categories and items, season choice, and so on (key -> JSON).
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Admin sign-ins (Telegram, through the mobile bot). Only a hash of the session id is stored.
CREATE TABLE admin_sessions (
  id_hash TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin')),
  expires_at INTEGER NOT NULL,
  role_checked_at INTEGER NOT NULL
);
