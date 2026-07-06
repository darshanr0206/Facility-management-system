-- Migration 003: Per-session validation support
-- Run this after 001 and 002

ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS validated_by INT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS validated_at TIMESTAMPTZ;
