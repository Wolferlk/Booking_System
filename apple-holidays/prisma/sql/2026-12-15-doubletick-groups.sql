-- DoubleTick booking groups: which DoubleTick WhatsApp group belongs to which
-- booking, and the log of every message the OPS posted into it.
--
-- SAFETY: additive only. Two brand-new tables, no foreign keys, no ALTER, DROP,
-- TRUNCATE, DELETE or UPDATE of anything existing. Safe to run twice.
-- Both tables also have a model in prisma/schema.prisma (DoubleTickGroup,
-- DoubleTickGroupSend), so a schema push can never see them as strangers.

CREATE TABLE IF NOT EXISTS `doubletick_groups` (
  `id`            VARCHAR(191) NOT NULL,
  `bookingRef`    VARCHAR(191) NOT NULL,
  -- DoubleTick's group id (ours when we created it, theirs when linked)
  `groupId`       VARCHAR(64)  NOT NULL,
  `wabaNumber`    VARCHAR(32)  NOT NULL,
  `subject`       VARCHAR(191) NOT NULL,
  -- PENDING | SUCCESS | FAILED (DoubleTick's own creation status)
  `status`        VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
  `inviteLink`    TEXT         NULL,
  `participants`  INT          NOT NULL DEFAULT 0,
  -- JSON {"pre":true,"on":true,"post":true,"chat":false}
  `streams`       VARCHAR(255) NOT NULL DEFAULT '{"pre":true,"on":true,"post":true,"chat":false}',
  `paused`        TINYINT(1)   NOT NULL DEFAULT 0,
  `pinDaily`      TINYINT(1)   NOT NULL DEFAULT 1,
  -- Only messages the guest got after this moment are copied automatically
  `mirrorFrom`    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- created | linked
  `origin`        VARCHAR(16)  NOT NULL DEFAULT 'created',
  `createdByName` VARCHAR(191) NULL,
  `lastError`     TEXT         NULL,
  `lastSyncAt`    DATETIME(3)  NULL,
  `archivedAt`    DATETIME(3)  NULL,
  `createdAt`     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  KEY `doubletick_groups_ref_idx` (`bookingRef`),
  KEY `doubletick_groups_group_idx` (`groupId`),
  KEY `doubletick_groups_active_idx` (`archivedAt`, `paused`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `doubletick_group_sends` (
  `id`          VARCHAR(191) NOT NULL,
  `linkId`      VARCHAR(191) NOT NULL,
  `bookingRef`  VARCHAR(191) NOT NULL,
  `groupId`     VARCHAR(64)  NOT NULL,
  -- whatsapp_messages.id this is a copy of (null for desk sends)
  `sourceId`    VARCHAR(191) NULL,
  -- One copy per message per group: unique with linkId
  `dedupeKey`   VARCHAR(64)  NOT NULL,
  -- pre | on | post | chat | desk
  `stage`       VARCHAR(8)   NOT NULL,
  -- daily | feedback | docs | ... (see src/lib/doubletick/shared.ts)
  `kind`        VARCHAR(24)  NOT NULL,
  -- auto | catchup | manual
  `trigger`     VARCHAR(8)   NOT NULL,
  `body`        TEXT         NULL,
  `mediaUrl`    TEXT         NULL,
  `mediaType`   VARCHAR(16)  NULL,
  -- sending | sent | failed
  `status`      VARCHAR(16)  NOT NULL,
  `dtMessageId` VARCHAR(64)  NULL,
  `detail`      TEXT         NULL,
  `pinned`      TINYINT(1)   NOT NULL DEFAULT 0,
  `sentByName`  VARCHAR(191) NULL,
  `createdAt`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE KEY `doubletick_group_sends_dedupe` (`linkId`, `dedupeKey`),
  KEY `doubletick_group_sends_link_idx` (`linkId`, `createdAt`),
  KEY `doubletick_group_sends_status_idx` (`status`, `createdAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
