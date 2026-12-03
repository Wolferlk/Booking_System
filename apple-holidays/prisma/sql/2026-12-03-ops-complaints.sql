-- Complaints hub (/dashboard/complaints) — one case per guest complaint, from
-- AI calls (tbl_te_important_alerts), guest feedback forms (guest_feedback_forms)
-- and WhatsApp chats (whatsapp_messages, classified by AI).
--
-- Additive only: two CREATE TABLE IF NOT EXISTS. Touches no existing table.
-- Safe to run twice. Applied with: bash prisma/sql/apply-ops-complaints.sh

CREATE TABLE IF NOT EXISTS ops_complaints (
  id              VARCHAR(36)  NOT NULL,
  sourceKey       VARCHAR(191) NOT NULL,           -- call:<alertId> | form:<formId> | wa:<messageId>
  source          VARCHAR(12)  NOT NULL,           -- AI_CALL | FORM | WHATSAPP
  bookingRef      VARCHAR(64)  NULL,
  guestName       VARCHAR(255) NULL,
  phone           VARCHAR(32)  NULL,
  country         VARCHAR(32)  NULL,
  category        VARCHAR(32)  NOT NULL DEFAULT 'general',
  severity        VARCHAR(8)   NOT NULL DEFAULT 'medium',  -- high | medium | low
  title           VARCHAR(255) NOT NULL,
  details         TEXT         NULL,
  quote           TEXT         NULL,
  team            VARCHAR(64)  NULL,               -- team id from the complaints settings
  status          VARCHAR(16)  NOT NULL DEFAULT 'OPEN',    -- OPEN | ACKNOWLEDGED | RESOLVED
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
  notifyState     VARCHAR(16)  NULL,               -- pending | sending | sent | partial | failed | skipped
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
  kind         VARCHAR(24)  NOT NULL,              -- raised | ack | resolve | reopen | assign | note | notify | repeat
  byId         VARCHAR(64)  NULL,
  byName       VARCHAR(255) NULL,
  note         TEXT         NULL,
  meta         JSON         NULL,
  createdAt    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_ops_complaint_events (complaintId, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
