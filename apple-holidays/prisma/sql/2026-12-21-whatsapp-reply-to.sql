-- WhatsApp quoted replies ("reply to this message", like WhatsApp Web).
--
-- Purely additive: ONE new nullable column on `whatsapp_messages`. Nothing is
-- dropped, renamed or rewritten. Every existing row gets NULL (= not a reply),
-- so old messages look exactly as before. No index: it is only ever read by
-- primary key (`id`) and written by `waMessageId`, which is already indexed.
--
-- Safe in either order with the code: OPS reads/writes this column only through
-- raw SQL in src/lib/whatsapp-reply.ts, which does nothing while the column is
-- missing. It is deliberately NOT in schema.prisma yet (Prisma selects every
-- column, so listing it before this runs would break WhatsApp queries).
--
-- Apply by hand on the server (never with `db push`):
--
--   npx prisma db execute --file prisma/sql/2026-12-21-whatsapp-reply-to.sql --schema prisma/schema.prisma
--
-- Check first / after (read-only):
--   SHOW COLUMNS FROM `whatsapp_messages` LIKE 'replyToWaId';
--
-- Re-runnable: a second run errors with "Duplicate column name", which just
-- means it is already applied.

ALTER TABLE `whatsapp_messages`
  ADD COLUMN `replyToWaId` VARCHAR(191) NULL;
