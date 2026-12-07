-- Google Meet for video interviews: the Google account that owns the meetings (its sign-in kept
-- encrypted), and on each interview the meeting link, the calendar event and the reminder.
CREATE TABLE IF NOT EXISTS meeting_settings (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id),
  provider TEXT NOT NULL DEFAULT 'google_meet',
  account_email TEXT,
  token_enc TEXT,
  copy_email TEXT,
  connected_by INTEGER REFERENCES users(id),
  connected_at TEXT,
  last_error TEXT,
  last_error_at TEXT
);
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS meeting_url TEXT;
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS calendar_event_id TEXT;
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS invite_sequence INTEGER NOT NULL DEFAULT 0;
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS reminder_sent_at TEXT;
CREATE INDEX IF NOT EXISTS interviews_upcoming ON interviews(status, scheduled_at) WHERE reminder_sent_at IS NULL;

-- Each opening's recruiter: the person credited with its hires. Openings without one are
-- credited to whoever created them.
UPDATE job_openings SET recruiter_id = created_by WHERE recruiter_id IS NULL AND created_by IS NOT NULL;
