-- On Ground tickets — bought at the venue by the Traveller Experience team, so
-- no ticket is issued from the office (see src/lib/ticket-on-ground.ts).
--
-- Purely additive: four new columns on `tickets` plus one index. Every existing
-- row defaults to 0 (not on ground). Nothing is dropped, renamed or rewritten.
--
-- MUST be applied before the code that reads `onGround` is deployed: Prisma
-- selects every Ticket column by default, so without these columns ticket
-- queries would fail. Apply the same way as 2026-12-04-flight-only.sql.
--
-- A second run errors on the duplicate column — the signal it is already applied.

ALTER TABLE `tickets`
  ADD COLUMN `onGround`     TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `onGroundBy`   VARCHAR(191) NULL,
  ADD COLUMN `onGroundAt`   DATETIME(3) NULL,
  ADD COLUMN `onGroundNote` TEXT NULL;

CREATE INDEX `tickets_onGround_idx` ON `tickets` (`onGround`);
