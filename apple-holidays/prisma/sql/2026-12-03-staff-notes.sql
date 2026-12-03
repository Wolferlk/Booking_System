-- Staff Notes — short sticky notes one staff member leaves for others (or for
-- themselves), shown from the note icon next to the header bell.
--
--   staff_notes            one row per note (who wrote it, what it says, when it fades)
--   staff_note_recipients  one row per person the note is for — read / done /
--                          pinned / hidden / reaction, and that person's own reminder
--
-- A note "fades" at `expiresAt` (default two days after it is written, chosen in
-- the composer; NULL = never). A faded note stops showing in recipients' lists;
-- the author still sees it under Sent and can extend it.
--
-- Deleting is soft: the author's delete sets `deletedAt`, a recipient's "hide"
-- sets their own `hiddenAt`. Nothing in the app hard-deletes these rows.
--
-- SAFETY
--   * Additive only. Two brand-new tables. No ALTER, DROP, TRUNCATE, DELETE or
--     UPDATE of any existing table or row anywhere in this file.
--   * No foreign keys (live schema carries drift).
--   * Idempotent via IF NOT EXISTS — safe to run twice.
--
--   bash prisma/sql/apply-staff-notes.sh --check   # show the target, run nothing
--   bash prisma/sql/apply-staff-notes.sh           # apply (asks first)

CREATE TABLE IF NOT EXISTS `staff_notes` (
  `id`          VARCHAR(191)  NOT NULL,
  `authorId`    VARCHAR(191)  NOT NULL,
  `authorName`  VARCHAR(191)  NOT NULL,
  `title`       VARCHAR(160)  NULL,
  `body`        TEXT          NOT NULL,
  -- sticky colour: amber | rose | sky | mint | violet | slate
  `color`       VARCHAR(16)   NOT NULL DEFAULT 'amber',
  -- NORMAL | IMPORTANT | URGENT
  `priority`    VARCHAR(16)   NOT NULL DEFAULT 'NORMAL',
  `bookingRef`  VARCHAR(64)   NULL,
  `expiresAt`   DATETIME(3)   NULL,
  `deletedAt`   DATETIME(3)   NULL,
  `createdAt`   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`   DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  INDEX `staff_notes_author_idx` (`authorId`, `createdAt`),
  INDEX `staff_notes_expires_idx` (`expiresAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_note_recipients` (
  `id`                VARCHAR(191)  NOT NULL,
  `noteId`            VARCHAR(191)  NOT NULL,
  `userId`            VARCHAR(191)  NOT NULL,
  `userName`          VARCHAR(191)  NOT NULL,
  `readAt`            DATETIME(3)   NULL,
  `doneAt`            DATETIME(3)   NULL,
  `pinnedAt`          DATETIME(3)   NULL,
  `hiddenAt`          DATETIME(3)   NULL,
  `reaction`          VARCHAR(16)   NULL,
  `remindAt`          DATETIME(3)   NULL,
  `reminderFiredAt`   DATETIME(3)   NULL,
  `reminderSetByName` VARCHAR(191)  NULL,
  `createdAt`         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE INDEX `staff_note_recipients_note_user_key` (`noteId`, `userId`),
  INDEX `staff_note_recipients_user_idx` (`userId`, `hiddenAt`),
  INDEX `staff_note_recipients_remind_idx` (`remindAt`, `reminderFiredAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
