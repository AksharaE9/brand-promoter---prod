-- Phase 1: Add structured interview_form JSONB column on interviews
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS interview_form jsonb;
