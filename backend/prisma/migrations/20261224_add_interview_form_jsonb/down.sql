-- Phase 1 DOWN: Remove interview_form JSONB column from interviews
ALTER TABLE interviews DROP COLUMN IF EXISTS interview_form;
