-- What one TV shows, as one JSON file: its pages, settings, the menu and the media list.
-- The key is a SHA-256 of the content, so the file at /bundle/<hash>.json never changes and the TV can keep it offline.
CREATE TABLE bundles (
  hash TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Bundle of each TV right now; old bundles are deleted after 7 days if no TV uses them.
ALTER TABLE screens ADD COLUMN bundle_hash TEXT;
