-- Letters that state a person's pay. Offer letters always do; salary revision letters are marked.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS salary INTEGER NOT NULL DEFAULT 0;
UPDATE documents SET salary=1 WHERE kind='hr_document' AND uploaded_by IS NULL AND lower(name) LIKE '%salary%';
