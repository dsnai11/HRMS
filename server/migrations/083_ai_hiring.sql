-- Automated hiring: AI resume score, an ATS benchmark that moves candidates on by itself,
-- an online screening test, and job-board connectors.

-- Per job: the automation switch, what happens below the benchmark (min_score is the
-- benchmark), and the screening test.
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS auto_pipeline INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS below_action TEXT NOT NULL DEFAULT 'hold';
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_pass INTEGER NOT NULL DEFAULT 60;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_minutes INTEGER NOT NULL DEFAULT 20;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_questions TEXT;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS test_by TEXT;
ALTER TABLE job_openings ADD COLUMN IF NOT EXISTS benchmark_by INTEGER REFERENCES users(id);

-- Per candidate: the AI's read of the resume and where the automation has got to.
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS ai_score INTEGER;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS ai_summary TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS ai_scored_at TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS ai_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS pipeline TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS pipeline_at TEXT;
CREATE INDEX IF NOT EXISTS candidates_pipeline ON candidates(company_id, stage, pipeline);

-- The online screening test a candidate takes from an emailed link.
CREATE TABLE IF NOT EXISTS candidate_tests (
  id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  opening_id INTEGER REFERENCES job_openings(id),
  token_hash TEXT NOT NULL UNIQUE, questions TEXT NOT NULL, minutes INTEGER NOT NULL, pass_mark INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','started','submitted','marked','expired')),
  answers TEXT, marks TEXT, score INTEGER, passed INTEGER, marked_by TEXT,
  sent_at TEXT NOT NULL, started_at TEXT, submitted_at TEXT, marked_at TEXT, expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS candidate_tests_candidate ON candidate_tests(candidate_id);

-- Paid job boards (LinkedIn, Naukri, …) or any job-posting service reached by a web address.
CREATE TABLE IF NOT EXISTS job_boards (
  id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'api', settings TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, auto_post INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL, last_error TEXT
);
CREATE TABLE IF NOT EXISTS job_board_posts (
  id SERIAL PRIMARY KEY, board_id INTEGER NOT NULL REFERENCES job_boards(id) ON DELETE CASCADE,
  opening_id INTEGER NOT NULL REFERENCES job_openings(id) ON DELETE CASCADE,
  status TEXT NOT NULL, external_ref TEXT, error TEXT, posted_at TEXT NOT NULL,
  UNIQUE (board_id, opening_id)
);
