-- Phase 1: Reversible migration DOWN script
DROP INDEX IF EXISTS idx_interviews_import_key_unique;
ALTER TABLE interviews DROP COLUMN IF EXISTS import_key;
DROP TABLE IF EXISTS import_rows;
DROP TABLE IF EXISTS import_batches;
