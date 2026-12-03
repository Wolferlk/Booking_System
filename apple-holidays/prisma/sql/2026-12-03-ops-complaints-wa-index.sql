-- OPTIONAL, separate approval: speeds up the Complaints WhatsApp sweep (and the
-- AI Messages page), which filter whatsapp_messages by direction + createdAt.
-- Without it each 2-minute sweep scans the table (~45k rows on 2026-12-03).
--
-- Additive (adds one index, changes no data), but it touches an existing live
-- table — run it outside business hours. Check first that it is not already there:
--   SHOW INDEX FROM whatsapp_messages WHERE Key_name = 'whatsapp_messages_direction_createdAt_idx';
CREATE INDEX whatsapp_messages_direction_createdAt_idx ON whatsapp_messages (direction, createdAt);
