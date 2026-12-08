-- Vietnam agenda services — booking requests emailed to suppliers.
--
-- One row per email sent from the movement chart to a supplier (transport
-- company, restaurant, hotel, cruise, ticket supplier). The email carries a
-- confirmation link; the supplier opens it, confirms each part (with their own
-- confirmation number) or says they cannot do it, and the answers land here and
-- on the services themselves (agenda_item_services.status = CONFIRMED).
--
--   tokenHash   SHA-256 of the link token. The token itself is only ever in
--               the email; a leaked database row cannot be turned into a link.
--   serviceIds  JSON array of agenda_item_services ids the email covers.
--   responses   JSON map serviceId → { answer, ref, note, at } from the
--               supplier's page.
--   mailThreadId  the Mail Box thread (mail_threads) the email was sent as, so
--               the supplier's email replies are picked up too.
--
-- No foreign keys by design, like agenda_item_services. Additive only: one
-- CREATE TABLE IF NOT EXISTS, no ALTER, no DROP, no write to any existing table.
-- Applied together with 2026-12-08-vn-agenda-services.sql by
-- prisma/sql/apply-vn-agenda-services.sh. Safe to run twice.

CREATE TABLE IF NOT EXISTS `agenda_service_requests` (
  `id`            VARCHAR(191)  NOT NULL,
  `bookingRef`    VARCHAR(191)  NOT NULL,
  `providerName`  VARCHAR(191)  NOT NULL,
  `tokenHash`     VARCHAR(64)   NOT NULL,
  `serviceIds`    JSON          NOT NULL,
  `toAddresses`   TEXT          NOT NULL,
  `ccAddresses`   TEXT          NOT NULL,
  `subject`       VARCHAR(500)  NOT NULL,
  `note`          TEXT          NULL,
  `status`        VARCHAR(20)   NOT NULL DEFAULT 'SENT',
  `error`         TEXT          NULL,
  `mailThreadId`  VARCHAR(191)  NULL,
  `responses`     JSON          NULL,
  `responderName` VARCHAR(191)  NULL,
  `aiVerdict`     JSON          NULL,
  `aiCheckedMessageId` VARCHAR(255) NULL,
  `aiCheckedAt`   DATETIME(3)   NULL,
  `notifiedAt`    DATETIME(3)   NULL,
  `sentByEmail`   VARCHAR(191)  NULL,
  `openedAt`      DATETIME(3)   NULL,
  `respondedAt`   DATETIME(3)   NULL,
  `expiresAt`     DATETIME(3)   NOT NULL,
  `sentById`      VARCHAR(191)  NULL,
  `sentByName`    VARCHAR(191)  NULL,
  `sentAt`        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt`     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `agenda_service_requests_tokenHash_key` (`tokenHash`),
  INDEX `agenda_service_requests_bookingRef_idx` (`bookingRef`, `sentAt`),
  INDEX `agenda_service_requests_status_idx` (`status`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
