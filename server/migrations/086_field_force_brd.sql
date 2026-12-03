-- Field Force, the rest of the Synoriq BRD: the day plan (To-Do) by 9:30, automatic leave at
-- the report time, WhatsApp delivery receipts, and a WhatsApp no-movement alert. Field Force
-- tables only, plus a Cc column on the shared email outbox (the report goes to HR with the
-- manager in copy).
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS cc TEXT;

ALTER TABLE ff_settings ADD COLUMN IF NOT EXISTS plan_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ff_settings ADD COLUMN IF NOT EXISTS plan_by TEXT NOT NULL DEFAULT '09:30';
ALTER TABLE ff_settings ADD COLUMN IF NOT EXISTS auto_leave INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ff_settings ADD COLUMN IF NOT EXISTS auto_leave_type_id INTEGER REFERENCES leave_types(id);
ALTER TABLE ff_settings ADD COLUMN IF NOT EXISTS wa_still_template TEXT NOT NULL DEFAULT 'ff_no_movement';

-- The person's plan for the day: where they will go and why. One row per person per day.
CREATE TABLE IF NOT EXISTS ff_plans (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  day TEXT NOT NULL,
  items TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS ff_plans_company_day ON ff_plans(company_id, day);

-- When the "update your day plan" reminder went, and the leave marked automatically (and
-- undone, if they punched in later that day).
ALTER TABLE ff_days ADD COLUMN IF NOT EXISTS plan_chased_at TEXT;
ALTER TABLE ff_days ADD COLUMN IF NOT EXISTS leave_request_id INTEGER REFERENCES leave_requests(id) ON DELETE SET NULL;
ALTER TABLE ff_days ADD COLUMN IF NOT EXISTS leave_marked_at TEXT;
ALTER TABLE ff_days ADD COLUMN IF NOT EXISTS leave_note TEXT;
ALTER TABLE ff_days ADD COLUMN IF NOT EXISTS leave_undone_at TEXT;

-- WhatsApp receipts on each message, and a new step for the no-movement alert.
ALTER TABLE ff_contacts ADD COLUMN IF NOT EXISTS delivered_at TEXT;
ALTER TABLE ff_contacts ADD COLUMN IF NOT EXISTS read_at TEXT;
ALTER TABLE ff_contacts DROP CONSTRAINT IF EXISTS ff_contacts_step_check;
ALTER TABLE ff_contacts ADD CONSTRAINT ff_contacts_step_check CHECK (step IN ('nudge','remind','ivr','ai','plan','still'));
CREATE INDEX IF NOT EXISTS ff_contacts_external ON ff_contacts(external_id) WHERE external_id IS NOT NULL;
