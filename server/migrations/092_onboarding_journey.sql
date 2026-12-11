-- Onboarding journey: the appointment letter the joiner must accept, the welcome mail on the
-- joining day, and the company's list of department contacts (SPoCs) sent with it.
ALTER TABLE preboarding ADD COLUMN IF NOT EXISTS appointment_sent_at TEXT;
ALTER TABLE preboarding ADD COLUMN IF NOT EXISTS appointment_accepted_at TEXT;
ALTER TABLE preboarding ADD COLUMN IF NOT EXISTS appointment_accepted_name TEXT;
ALTER TABLE preboarding ADD COLUMN IF NOT EXISTS appointment_accepted_ip TEXT;
-- A hired joiner who has not yet accepted it is asked to on first sign-in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS appointment_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS appointment_accepted_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_due INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_sent_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS personal_email TEXT;
-- How many days before joining the appointment letter goes out (0 turns the automatic mail off).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS appointment_days_before INTEGER NOT NULL DEFAULT 3;
CREATE TABLE IF NOT EXISTS onboarding_spocs (
  id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  area TEXT NOT NULL, name TEXT NOT NULL, email TEXT, phone TEXT, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS onboarding_spocs_company ON onboarding_spocs(company_id, sort);
