-- Temp WhatsApp (WhatsApp Web desk): chat ↔ booking links and the send log.
--
-- SAFETY: additive only. Two brand-new tables, no foreign keys, no ALTER, DROP,
-- TRUNCATE, DELETE or UPDATE of anything existing. Safe to run twice.

CREATE TABLE IF NOT EXISTS `temp_wa_chat_links` (
  `id`           VARCHAR(191) NOT NULL,
  `sessionId`    VARCHAR(48)  NOT NULL,
  `chatJid`      VARCHAR(191) NOT NULL,
  `chatName`     VARCHAR(191) NULL,
  `bookingRef`   VARCHAR(191) NOT NULL,
  -- guest | driver | agent | staff
  `audience`     VARCHAR(16)  NOT NULL DEFAULT 'guest',
  `linkedByName` VARCHAR(191) NULL,
  `createdAt`    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE KEY `temp_wa_chat_links_unique` (`sessionId`, `chatJid`, `bookingRef`),
  KEY `temp_wa_chat_links_ref_idx` (`bookingRef`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `temp_wa_sends` (
  `id`          VARCHAR(191) NOT NULL,
  `sessionId`   VARCHAR(48)  NOT NULL,
  `chatJid`     VARCHAR(191) NOT NULL,
  `chatName`    VARCHAR(191) NULL,
  `bookingRef`  VARCHAR(191) NULL,
  -- daily | day7 | day3 | flights | hotels | itinerary | driver | feedback | free
  `kind`        VARCHAR(16)  NOT NULL,
  `targetDate`  VARCHAR(10)  NULL,
  `audience`    VARCHAR(16)  NULL,
  `body`        TEXT         NULL,
  `fileName`    VARCHAR(191) NULL,
  -- sending | sent | failed
  `status`      VARCHAR(16)  NOT NULL,
  `detail`      TEXT         NULL,
  `waMessageId` VARCHAR(191) NULL,
  `sentByName`  VARCHAR(191) NULL,
  `createdAt`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  KEY `temp_wa_sends_ref_kind_idx` (`bookingRef`, `kind`),
  KEY `temp_wa_sends_session_idx` (`sessionId`, `createdAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
