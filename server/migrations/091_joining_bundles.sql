-- One PDF holding all of a joiner's documents. The server reads it page by page, recognises
-- each document (PAN, Aadhaar, marksheets, relieving letter…) and files it under the right
-- type. The original stays here so HR can always open it.
CREATE TABLE IF NOT EXISTS preboarding_bundles (
  id SERIAL PRIMARY KEY,
  preboarding_id INTEGER NOT NULL REFERENCES preboarding(id) ON DELETE CASCADE,
  name TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL,
  pages INTEGER, status TEXT NOT NULL DEFAULT 'sorting' CHECK (status IN ('sorting','done','failed')),
  error TEXT, uploaded_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL, finished_at TEXT
);
CREATE INDEX IF NOT EXISTS preboarding_bundles_pre ON preboarding_bundles(preboarding_id);
-- A file cut from a bundle: which bundle, which pages, and why it was put under its type.
ALTER TABLE preboarding_documents ADD COLUMN IF NOT EXISTS bundle_id INTEGER REFERENCES preboarding_bundles(id) ON DELETE SET NULL;
ALTER TABLE preboarding_documents ADD COLUMN IF NOT EXISTS pages TEXT;
ALTER TABLE preboarding_documents ADD COLUMN IF NOT EXISTS sorted_by TEXT;
ALTER TABLE preboarding_documents ADD COLUMN IF NOT EXISTS sort_note TEXT;
