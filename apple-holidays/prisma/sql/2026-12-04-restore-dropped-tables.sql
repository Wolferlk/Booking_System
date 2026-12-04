-- Repair after the 2026-12-04 11:42 UTC deploy.
--
-- The server deploy script ran `prisma db push --accept-data-loss` on the live
-- apple_booking_system. That push:
--   * DROPPED five tables that are not Prisma models (their rows are lost,
--     accepted by the owner on 2026-12-04):
--       ops_complaints, ops_complaint_events   (Complaints hub)
--       staff_notes, staff_note_recipients     (Header Notes)
--       tbl_te_inbound_call                    (AI-call server, inbound calls)
--   * made service_id / booking_ref NOT NULL again on tbl_te_feedback,
--     tbl_te_reconfirmation and tbl_te_post_tour (the AI-call server needs
--     them nullable for bookingless test calls)
--   * removed the one-row-per-call key uk_schedule from tbl_te_feedback
--
-- This file puts the structure back, empty. It is the same DDL as
-- 2026-12-03-ops-complaints.sql, 2026-12-03-staff-notes.sql and the AI-call
-- server's own startup code (traveller-experience.repository.js).
--
-- SAFETY
--   * No DROP, TRUNCATE, DELETE, UPDATE or INSERT anywhere in this file.
--   * CREATE TABLE IF NOT EXISTS: never touches a table that is already there.
--   * MODIFY ... NULL only relaxes a NOT NULL rule; no row changes.
--   * ADD UNIQUE KEY is last: checked 2026-12-04 there are no duplicate
--     schedule_id values (739 rows, 738 distinct non-null). If it ever fails
--     (key already present, or a duplicate arrived since), everything above it
--     has already been applied and nothing is lost.
--   * Safe to run twice (only the last statement would report "Duplicate key name").
--
-- Apply on the server, from apple-holidays/:
--   bash prisma/sql/apply-restore-dropped-tables.sh --check   # show target, run nothing
--   bash prisma/sql/apply-restore-dropped-tables.sh           # apply (asks first)

-- ── Complaints hub ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ops_complaints (
  id              VARCHAR(36)  NOT NULL,
  sourceKey       VARCHAR(191) NOT NULL,
  source          VARCHAR(12)  NOT NULL,
  bookingRef      VARCHAR(64)  NULL,
  guestName       VARCHAR(255) NULL,
  phone           VARCHAR(32)  NULL,
  country         VARCHAR(32)  NULL,
  category        VARCHAR(32)  NOT NULL DEFAULT 'general',
  severity        VARCHAR(8)   NOT NULL DEFAULT 'medium',
  title           VARCHAR(255) NOT NULL,
  details         TEXT         NULL,
  quote           TEXT         NULL,
  team            VARCHAR(64)  NULL,
  status          VARCHAR(16)  NOT NULL DEFAULT 'OPEN',
  raisedAt        DATETIME(3)  NOT NULL,
  ackById         VARCHAR(64)  NULL,
  ackByName       VARCHAR(255) NULL,
  ackAt           DATETIME(3)  NULL,
  ackNote         TEXT         NULL,
  resolvedById    VARCHAR(64)  NULL,
  resolvedByName  VARCHAR(255) NULL,
  resolvedAt      DATETIME(3)  NULL,
  resolutionNote  TEXT         NULL,
  repeatCount     INT          NOT NULL DEFAULT 1,
  notifyState     VARCHAR(16)  NULL,
  notifiedAt      DATETIME(3)  NULL,
  notifyLog       JSON         NULL,
  createdAt       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updatedAt       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_ops_complaints_source (sourceKey),
  KEY idx_ops_complaints_raised (raisedAt),
  KEY idx_ops_complaints_status (status, raisedAt),
  KEY idx_ops_complaints_booking (bookingRef),
  KEY idx_ops_complaints_phone (phone, raisedAt),
  KEY idx_ops_complaints_notify (notifyState)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ops_complaint_events (
  id           VARCHAR(36)  NOT NULL,
  complaintId  VARCHAR(36)  NOT NULL,
  kind         VARCHAR(24)  NOT NULL,
  byId         VARCHAR(64)  NULL,
  byName       VARCHAR(255) NULL,
  note         TEXT         NULL,
  meta         JSON         NULL,
  createdAt    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_ops_complaint_events (complaintId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Header Notes ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `staff_notes` (
  `id`          VARCHAR(191)  NOT NULL,
  `authorId`    VARCHAR(191)  NOT NULL,
  `authorName`  VARCHAR(191)  NOT NULL,
  `title`       VARCHAR(160)  NULL,
  `body`        TEXT          NOT NULL,
  `color`       VARCHAR(16)   NOT NULL DEFAULT 'amber',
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

-- ── AI-call server: inbound support calls ────────────────────────────────────
CREATE TABLE IF NOT EXISTS tbl_te_inbound_call (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id VARCHAR(128) NULL,
  caller_phone VARCHAR(32) NULL,
  booking_ref VARCHAR(64) NULL,
  customer_name VARCHAR(255) NULL,
  verified TINYINT NOT NULL DEFAULT 0,
  concern TEXT NULL,
  requested_change TEXT NULL,
  outcome VARCHAR(24) NULL,
  callback_needed TINYINT NOT NULL DEFAULT 0,
  sentiment VARCHAR(16) NULL,
  notes TEXT NULL,
  summary TEXT NULL,
  transcript JSON NULL,
  raw JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_conversation (conversation_id),
  KEY idx_ref (booking_ref),
  KEY idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── AI-call server: nullable again (as its startup code sets them) ───────────
ALTER TABLE tbl_te_feedback       MODIFY service_id BIGINT UNSIGNED NULL, MODIFY booking_ref VARCHAR(64) NULL;
ALTER TABLE tbl_te_reconfirmation MODIFY service_id BIGINT UNSIGNED NULL, MODIFY booking_ref VARCHAR(64) NULL;
ALTER TABLE tbl_te_post_tour      MODIFY service_id BIGINT UNSIGNED NULL, MODIFY booking_ref VARCHAR(64) NULL;

-- ── AI-call server: one feedback row per call (keep LAST, see SAFETY) ────────
ALTER TABLE tbl_te_feedback ADD UNIQUE KEY uk_schedule (schedule_id);
