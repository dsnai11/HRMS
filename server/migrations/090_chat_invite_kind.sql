-- Which invitation email a candidate chat uses: the usual one, or the approach email for
-- someone HR is reaching out to (who has not applied). "Send link again" uses the same one.
ALTER TABLE candidate_chats ADD COLUMN IF NOT EXISTS invite_key TEXT NOT NULL DEFAULT 'chat_invite';
