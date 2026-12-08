-- Vietnam agenda services — the suppliers a movement is booked with.
--
-- Why: a Vietnam movement is more than its driver. The same day can need a
-- transport company (GoAir, HK Bus…), a restaurant for lunch, a hotel night, a
-- Ha Long day cruise (Cozy…) and one or several attraction tickets. Each is
-- booked with a different supplier and confirmed on its own. The movement chart
-- already assigns drivers; this table holds the other suppliers, one row per
-- service, with its own Planned → Requested → Confirmed status.
--
-- One table:
--
--   agenda_item_services  Keyed by `bookingRef` and carrying a snapshot of the
--                         movement (date, activity, service type), because the
--                         chart is deleted and recreated on every save — the
--                         service must outlive the agenda row id it was added
--                         to. The chart save moves `agendaItemId` to the new
--                         row; if that ever misses, the read re-attaches by date
--                         + activity, and anything still unplaced is shown to
--                         the operator rather than lost.
--
-- No foreign key by design (the agenda rows are recreated). Nothing else reads
-- or writes this table: it does not touch tickets, P&L, Accounts or any
-- automation.
--
-- Additive only: one CREATE TABLE IF NOT EXISTS. No ALTER, no DROP, no write to
-- any existing table. Safe to run twice.
-- Apply with: bash prisma/sql/apply-vn-agenda-services.sh

CREATE TABLE IF NOT EXISTS `agenda_item_services` (
  `id`              VARCHAR(191)  NOT NULL,
  `bookingRef`      VARCHAR(191)  NOT NULL,
  `agendaItemId`    VARCHAR(191)  NULL,
  `itemDate`        DATE          NOT NULL,
  `itemServiceType` VARCHAR(64)   NULL,
  `itemLocation`    VARCHAR(191)  NULL,
  `itemActivity`    TEXT          NULL,
  `kind`            VARCHAR(24)   NOT NULL,
  `status`          VARCHAR(16)   NOT NULL DEFAULT 'PLANNED',
  `title`           VARCHAR(500)  NOT NULL,
  `providerName`    VARCHAR(191)  NULL,
  `contactName`     VARCHAR(191)  NULL,
  `contactPhone`    VARCHAR(64)   NULL,
  `contactEmail`    VARCHAR(191)  NULL,
  `serviceDate`     DATE          NOT NULL,
  `endDate`         DATE          NULL,
  `timeFrom`        VARCHAR(16)   NULL,
  `timeTo`          VARCHAR(16)   NULL,
  `adults`          INT           NULL,
  `children`        INT           NULL,
  `quantity`        INT           NOT NULL DEFAULT 1,
  `meta`            JSON          NULL,
  `confirmationRef` VARCHAR(191)  NULL,
  `costAmount`      DECIMAL(16,2) NULL,
  `currency`        VARCHAR(8)    NOT NULL DEFAULT 'VND',
  `notes`           TEXT          NULL,
  `position`        INT           NOT NULL DEFAULT 0,
  `requestedAt`     DATETIME(3)   NULL,
  `confirmedAt`     DATETIME(3)   NULL,
  `createdById`     VARCHAR(191)  NULL,
  `createdByName`   VARCHAR(191)  NULL,
  `updatedById`     VARCHAR(191)  NULL,
  `updatedByName`   VARCHAR(191)  NULL,
  `createdAt`       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `agenda_item_services_bookingRef_idx` (`bookingRef`, `itemDate`),
  INDEX `agenda_item_services_agendaItemId_idx` (`agendaItemId`),
  INDEX `agenda_item_services_kind_date_idx` (`kind`, `serviceDate`),
  INDEX `agenda_item_services_provider_idx` (`providerName`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
