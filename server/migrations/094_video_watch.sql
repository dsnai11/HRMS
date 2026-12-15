-- How much of an uploaded lesson video a learner has really played. A lesson with an
-- uploaded video can be marked done only after (nearly) all of it has been watched.
CREATE TABLE IF NOT EXISTS training_watch (
  record_id INTEGER NOT NULL REFERENCES training_records(id) ON DELETE CASCADE,
  lesson_id INTEGER NOT NULL REFERENCES training_lessons(id) ON DELETE CASCADE,
  duration DOUBLE PRECISION NOT NULL,
  seen DOUBLE PRECISION NOT NULL,
  first_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (record_id, lesson_id)
);
