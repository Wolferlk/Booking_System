-- Activity Only bookings: tours, activities and transfers, with no hotel and no
-- flights. It sits next to Hotel Only and Flight Only.
--
-- Additive only. It adds four new columns to `bookings` and one index. Nothing
-- is dropped, renamed or rewritten. Every existing row defaults to 0 (not
-- activity-only).
--
-- Apply this BEFORE deploying the code that reads `activityOnly`. Prisma selects
-- every Booking column by default, so booking queries fail without the columns.
--
-- Apply it the same way as 2026-12-04-flight-only.sql (prisma db execute with
-- --file), never with db push.
--
-- If it has already been applied, it fails with a duplicate-column error.

ALTER TABLE `bookings`
  ADD COLUMN `activityOnly`     TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `activityOnlyAt`   DATETIME(3) NULL,
  ADD COLUMN `activityOnlyBy`   VARCHAR(191) NULL,
  ADD COLUMN `activityOnlyNote` TEXT NULL;

CREATE INDEX `bookings_activityOnly_idx` ON `bookings` (`activityOnly`);
