-- Videos uploaded for course lessons. A video is sent in parts (so a big file never hits the
-- request size limit) and kept in parts, so playback can fetch just the part a viewer seeks to.
-- play_key signs the short-lived play links (the phone app opens them in its browser).
CREATE TABLE IF NOT EXISTS training_media (
  id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL, mime TEXT NOT NULL, size BIGINT NOT NULL, part_size INTEGER NOT NULL,
  complete INTEGER NOT NULL DEFAULT 0, play_key TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS training_media_company ON training_media(company_id);
CREATE TABLE IF NOT EXISTS training_media_parts (
  media_id INTEGER NOT NULL REFERENCES training_media(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY (media_id, seq)
);
