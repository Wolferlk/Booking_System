-- Booking quoted vehicle: the vehicle an AppleSystem booking was sold on
-- (quote transport.vehicle.vehicle_type → apple_vehicle_rate name + pax band),
-- saved when the booking is created in OPS and refreshed on re-sync.
--
-- SAFETY: additive only. One brand-new table, no foreign keys, no ALTER, DROP,
-- TRUNCATE, DELETE or UPDATE of anything existing. Safe to run twice.

CREATE TABLE IF NOT EXISTS `booking_quoted_vehicles` (
  `id`                VARCHAR(191) NOT NULL,
  `bookingRef`        VARCHAR(191) NOT NULL,
  `source`            VARCHAR(24)  NOT NULL DEFAULT 'applesystem',
  `quotationNo`       VARCHAR(64)  NULL,
  `revision`          INT          NULL,
  `vehicleCode`       VARCHAR(32)  NOT NULL,
  `countryId`         VARCHAR(8)   NULL,
  `vehicleName`       VARCHAR(191) NULL,
  `label`             VARCHAR(255) NOT NULL,
  `typeId`            INT          NULL,
  `paxMin`            INT          NULL,
  `paxMax`            INT          NULL,
  `distanceKm`        DOUBLE       NULL,
  `quoteCurrency`     VARCHAR(8)   NULL,
  `ratePerKm`         DOUBLE       NULL,
  `bata`              DOUBLE       NULL,
  `paging`            DOUBLE       NULL,
  `catalogueCurrency` VARCHAR(8)   NULL,
  `cataloguePerKm`    DOUBLE       NULL,
  `catalogueBata`     DOUBLE       NULL,
  `resolved`          BOOLEAN      NOT NULL DEFAULT false,
  `createdAt`         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt`         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE KEY `booking_quoted_vehicles_ref_key` (`bookingRef`),
  KEY `booking_quoted_vehicles_code_idx` (`vehicleCode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
