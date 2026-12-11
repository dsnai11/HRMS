-- Recruiter workspace: a job opening can also be marked "Positions filled" (besides open, on hold, closed).
ALTER TABLE job_openings DROP CONSTRAINT IF EXISTS job_openings_status_check;
ALTER TABLE job_openings ADD CONSTRAINT job_openings_status_check CHECK (status IN ('open','on_hold','closed','filled'));
