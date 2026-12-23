-- Phase 1: Reversible migration for reusable interview batch imports
-- UP

CREATE TABLE IF NOT EXISTS import_batches (
  id             text PRIMARY KEY,
  source_name    text NOT NULL,
  file_sha256    text NOT NULL,
  status         text NOT NULL CHECK (status IN ('DRY_RUN','COMMITTED','FAILED','ROLLED_BACK')),
  row_count      int  NOT NULL,
  summary        jsonb,
  created_by     text,
  organization_id text NOT NULL DEFAULT 'defaultOrg',
  created_at     timestamptz NOT NULL DEFAULT now(),
  committed_at   timestamptz,
  rolled_back_at timestamptz
);

CREATE TABLE IF NOT EXISTS import_rows (
  id             text PRIMARY KEY,
  batch_id       text NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  import_key     text NOT NULL,
  raw            jsonb NOT NULL,
  action         text NOT NULL CHECK (action IN ('CREATE','UPDATE','SKIP','CONFLICT','ERROR')),
  reason         text,
  resolution     text,
  candidate_id   text,
  application_id text,
  interview_id   text,
  feedback_id    text,
  before_state   jsonb,
  after_state    jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, import_key)
);

CREATE INDEX IF NOT EXISTS idx_import_rows_batch_id ON import_rows (batch_id);
CREATE INDEX IF NOT EXISTS idx_import_rows_import_key ON import_rows (import_key);
CREATE INDEX IF NOT EXISTS idx_import_batches_status ON import_batches (status, created_at DESC);

ALTER TABLE interviews ADD COLUMN IF NOT EXISTS import_key text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_interviews_import_key_unique ON interviews (import_key) WHERE import_key IS NOT NULL;
