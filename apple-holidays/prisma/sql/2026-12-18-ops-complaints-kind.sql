-- Complaints hub: separate guest REQUESTS (AI WhatsApp: "send the driver number",
-- "flight delayed, move my pickup") from COMPLAINTS. 2026-12-18.
--
-- Additive only: one new column with a default. No row is changed, no column is
-- dropped or renamed. Every existing row reads 'complaint' (as today).
-- On MariaDB 10.11 ADD COLUMN with a constant default is INSTANT (no table copy).
-- Safe to run twice (IF NOT EXISTS).
--
-- Target: apple_booking_system (OPS). Needs the user's explicit approval to run.

ALTER TABLE ops_complaints
  ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'complaint' AFTER source;

-- Check:
-- SHOW COLUMNS FROM ops_complaints LIKE 'kind';
