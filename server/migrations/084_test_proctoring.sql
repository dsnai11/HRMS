-- Proctored screening tests: the camera stays on, photos are taken during the test, and
-- tab switches, leaving full screen, copy/paste and the camera going off are recorded.
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_proctored INTEGER NOT NULL DEFAULT 1;
ALTER TABLE candidate_tests ADD COLUMN IF NOT EXISTS proctored INTEGER NOT NULL DEFAULT 0;
ALTER TABLE candidate_tests ADD COLUMN IF NOT EXISTS consent_at TEXT;
ALTER TABLE candidate_tests ADD COLUMN IF NOT EXISTS proctor_events TEXT;
ALTER TABLE candidate_tests ADD COLUMN IF NOT EXISTS proctor_flags INTEGER NOT NULL DEFAULT 0;
ALTER TABLE candidate_tests ADD COLUMN IF NOT EXISTS proctor_review TEXT;
CREATE TABLE IF NOT EXISTS candidate_test_snaps (
  id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  test_id INTEGER NOT NULL REFERENCES candidate_tests(id) ON DELETE CASCADE,
  taken_at TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS candidate_test_snaps_test ON candidate_test_snaps(test_id);
