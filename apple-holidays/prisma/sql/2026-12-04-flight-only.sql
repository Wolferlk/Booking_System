-- Flight Only bookings — air tickets and nothing else (mirror of Hotel Only).
--
-- Purely additive: four new columns on `bookings` plus one index. Nothing is
-- dropped, renamed or rewritten, and every existing row defaults to 0 (not
-- flight-only), so the flag is invisible until an operator sets it.
--
-- MUST be applied before the code that reads `flightOnly` is deployed: Prisma
-- selects every Booking column by default, so without these columns booking
-- queries would fail.
--
-- Applied with `prisma db execute` rather than `db push` because the live
-- database carries schema drift that `db push` would try to "correct".
--
--   npx prisma db execute --file prisma/sql/2026-12-04-flight-only.sql --schema prisma/schema.prisma
--
-- Re-runnable: MariaDB/MySQL 8 will error on a duplicate column, which is the
-- intended signal that it has already been applied.

ALTER TABLE `bookings`
  ADD COLUMN `flightOnly`     TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `flightOnlyAt`   DATETIME(3) NULL,
  ADD COLUMN `flightOnlyBy`   VARCHAR(191) NULL,
  ADD COLUMN `flightOnlyNote` TEXT NULL;

CREATE INDEX `bookings_flightOnly_idx` ON `bookings` (`flightOnly`);
