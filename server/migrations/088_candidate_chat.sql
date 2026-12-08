-- Private chats between a recruiter and a candidate, opened from a link emailed to the candidate.
-- A chat stays open until HR closes it; HR can open as many as needed for one candidate.
CREATE TABLE IF NOT EXISTS candidate_chats (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  topic TEXT NOT NULL,
  -- Who the candidate is, as known when the chat was opened (kept even if the record changes).
  identity TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT,
  -- The candidate proves who they are once per device (last 4 digits of their mobile).
  verify_fails INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  closed_at TEXT,
  closed_by INTEGER REFERENCES users(id),
  last_message_at TEXT,
  staff_read_id INTEGER NOT NULL DEFAULT 0,
  candidate_read_id INTEGER NOT NULL DEFAULT 0,
  candidate_seen_at TEXT,
  staff_mailed_at TEXT,
  candidate_mailed_at TEXT
);
CREATE INDEX IF NOT EXISTS candidate_chats_company ON candidate_chats(company_id, status, last_message_at);
CREATE INDEX IF NOT EXISTS candidate_chats_candidate ON candidate_chats(candidate_id);

-- Devices a candidate has confirmed on (a random key kept in their browser; only its hash here).
CREATE TABLE IF NOT EXISTS candidate_chat_devices (
  id SERIAL PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES candidate_chats(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS candidate_chat_messages (
  id SERIAL PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES candidate_chats(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('staff','candidate','system')),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','file','voice','request')),
  body TEXT NOT NULL DEFAULT '',
  -- For a document request: the list of documents asked for (JSON array of names).
  items TEXT,
  -- For a file sent in answer to a request: which document it is.
  for_item TEXT,
  file_name TEXT,
  file_mime TEXT,
  file_size INTEGER,
  file_data TEXT,
  seconds INTEGER,
  saved_file_id INTEGER,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS candidate_chat_messages_chat ON candidate_chat_messages(chat_id, id);
