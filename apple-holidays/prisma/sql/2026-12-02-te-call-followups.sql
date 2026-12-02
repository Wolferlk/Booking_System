-- AI Call Bot → Calls Overview — follow-up on BAD calls.
--
-- When an answered AI call comes back with a "Bad" verdict, a TE / ops person
-- has to (1) acknowledge they have seen it and (2) resolve it with a note of
-- what was done. One row per answered call record:
--
--   callKey = '<kind>:<id>'  — the same key the board uses for the result row
--             (on_tour:<tbl_te_feedback.id>, reconfirm:<tbl_te_reconfirmation.id>,
--              post_tour:<tbl_te_post_tour.id>)
--
-- No row = still open. `status` is ACKNOWLEDGED or RESOLVED; reopening a
-- resolved call puts it back to ACKNOWLEDGED (history of who did what stays
-- in the *_By / *_At columns of the latest action only).
--
-- `alertIds` remembers which tbl_te_important_alerts rows were closed through
-- the call server when this call was resolved, so a reopen can reopen them.
--
-- SAFETY
--   * Additive only. One brand-new table. No ALTER, DROP, TRUNCATE, DELETE or
--     UPDATE of any existing table or row anywhere in this file.
--   * No foreign keys (live schema carries drift).
--   * Idempotent via IF NOT EXISTS — safe to run twice.
--
--   bash prisma/sql/apply-te-call-followups.sh --check   # show the target, run nothing
--   bash prisma/sql/apply-te-call-followups.sh           # apply (asks first)

CREATE TABLE IF NOT EXISTS `te_call_followups` (
  `id`                 VARCHAR(191)  NOT NULL,
  `callKey`            VARCHAR(64)   NOT NULL,
  `bookingRef`         VARCHAR(64)   NOT NULL,
  `scheduleId`         BIGINT        NULL,
  `verdict`            VARCHAR(16)   NULL,
  -- 'ACKNOWLEDGED' | 'RESOLVED'
  `status`             VARCHAR(16)   NOT NULL,
  `ackNote`            TEXT          NULL,
  `acknowledgedById`   VARCHAR(191)  NULL,
  `acknowledgedByName` VARCHAR(191)  NULL,
  `acknowledgedAt`     DATETIME(3)   NULL,
  `resolutionNote`     TEXT          NULL,
  `resolvedById`       VARCHAR(191)  NULL,
  `resolvedByName`     VARCHAR(191)  NULL,
  `resolvedAt`         DATETIME(3)   NULL,
  `alertIds`           JSON          NULL,
  `createdAt`          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`          DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE INDEX `te_call_followups_callKey_key` (`callKey`),
  INDEX `te_call_followups_ref_idx` (`bookingRef`),
  INDEX `te_call_followups_status_idx` (`status`, `updatedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
