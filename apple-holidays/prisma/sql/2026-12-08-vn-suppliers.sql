-- VN Suppliers — the Vietnam desk's supplier directory (transport companies,
-- restaurants, hotels, day cruises, ticket suppliers).
--
-- Rows come from the desk's SharePoint supplier workbook (source = SHEET, synced
-- once a day and on "Sync now") or are typed in on the VN Suppliers page
-- (source = MANUAL). A SHEET row the workbook no longer carries is only marked
-- inactive, never deleted. `sheetKey` (kind + normalised name) is how a row is
-- recognised from one sync to the next.
--
-- Additive only: one CREATE TABLE IF NOT EXISTS, no ALTER, no DROP, no write to
-- any existing table. Applied by prisma/sql/apply-vn-agenda-services.sh.

CREATE TABLE IF NOT EXISTS `vn_suppliers` (
  `id`            VARCHAR(191)  NOT NULL,
  `kind`          VARCHAR(24)   NOT NULL,
  `name`          VARCHAR(191)  NOT NULL,
  `contactName`   VARCHAR(191)  NULL,
  `phone`         VARCHAR(64)   NULL,
  `whatsapp`      VARCHAR(64)   NULL,
  `email`         VARCHAR(191)  NULL,
  `ccEmails`      TEXT          NULL,
  `city`          VARCHAR(120)  NULL,
  `address`       TEXT          NULL,
  `notes`         TEXT          NULL,
  `isActive`      TINYINT(1)    NOT NULL DEFAULT 1,
  `source`        VARCHAR(10)   NOT NULL DEFAULT 'MANUAL',
  `sheetTab`      VARCHAR(120)  NULL,
  `sheetRow`      INT           NULL,
  `sheetKey`      VARCHAR(191)  NULL,
  `lastSeenAt`    DATETIME(3)   NULL,
  `createdById`   VARCHAR(191)  NULL,
  `createdByName` VARCHAR(191)  NULL,
  `updatedByName` VARCHAR(191)  NULL,
  `createdAt`     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`     DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `vn_suppliers_sheetKey_key` (`sheetKey`),
  INDEX `vn_suppliers_kind_idx` (`kind`, `isActive`),
  INDEX `vn_suppliers_name_idx` (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
