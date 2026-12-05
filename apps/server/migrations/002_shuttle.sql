-- Shared shuttle corridors, seats by leg, ride passes, parcels and crew cash-up.
-- Riders and senders are never identified: tickets, passes and parcels carry codes only.

CREATE TABLE IF NOT EXISTS routes (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'CDF',
  fares JSON NOT NULL,
  parcel_bands JSON NOT NULL,
  cash_tolerance INT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stops (
  route_code VARCHAR(32) NOT NULL,
  seq TINYINT UNSIGNED NOT NULL,
  code VARCHAR(32) NOT NULL,
  zone TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (route_code, seq),
  CONSTRAINT fk_stop_route FOREIGN KEY (route_code) REFERENCES routes (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS departures (
  id CHAR(36) NOT NULL PRIMARY KEY,
  route_code VARCHAR(32) NOT NULL,
  service_date DATE NOT NULL,
  depart_time CHAR(5) NOT NULL,
  capacity TINYINT UNSIGNED NOT NULL,
  vehicle_code VARCHAR(32) NOT NULL,
  status ENUM('SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
  UNIQUE KEY uq_departure_slot (route_code, service_date, depart_time, vehicle_code),
  CONSTRAINT fk_departure_route FOREIGN KEY (route_code) REFERENCES routes (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS passes (
  code VARCHAR(20) NOT NULL PRIMARY KEY,
  route_code VARCHAR(32) NOT NULL,
  product VARCHAR(16) NOT NULL,
  rides_left SMALLINT NOT NULL,
  valid_until DATE NOT NULL,
  price BIGINT NOT NULL,
  pay ENUM('CASH', 'MOBILE_MONEY') NOT NULL,
  issued_by VARCHAR(64) NOT NULL,
  issued_on DATE NOT NULL,
  CONSTRAINT fk_pass_route FOREIGN KEY (route_code) REFERENCES routes (code),
  CONSTRAINT chk_pass_rides CHECK (rides_left >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bookings (
  id CHAR(36) NOT NULL PRIMARY KEY,
  departure_id CHAR(36) NOT NULL,
  route_code VARCHAR(32) NOT NULL,
  ticket_code CHAR(6) NOT NULL,
  from_seq TINYINT UNSIGNED NOT NULL,
  to_seq TINYINT UNSIGNED NOT NULL,
  seats TINYINT UNSIGNED NOT NULL,
  fare BIGINT NOT NULL,
  pay ENUM('CASH', 'MOBILE_MONEY', 'PASS') NOT NULL,
  pass_code VARCHAR(20) NULL,
  channel ENUM('AGENT', 'ON_BOARD') NOT NULL,
  status ENUM('BOOKED', 'BOARDED', 'NO_SHOW', 'CANCELLED') NOT NULL,
  sold_by VARCHAR(64) NOT NULL,
  sold_on DATE NOT NULL,
  UNIQUE KEY uq_ticket (ticket_code),
  KEY idx_booking_departure (departure_id, status),
  KEY idx_booking_seller (sold_by, sold_on),
  CONSTRAINT fk_booking_departure FOREIGN KEY (departure_id) REFERENCES departures (id),
  CONSTRAINT chk_booking_legs CHECK (to_seq > from_seq)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS parcels (
  id CHAR(36) NOT NULL PRIMARY KEY,
  route_code VARCHAR(32) NOT NULL,
  from_seq TINYINT UNSIGNED NOT NULL,
  to_seq TINYINT UNSIGNED NOT NULL,
  grams INT UNSIGNED NOT NULL,
  fee BIGINT NOT NULL,
  pay ENUM('CASH', 'MOBILE_MONEY') NOT NULL,
  collect_code CHAR(4) NOT NULL,
  status ENUM('ACCEPTED', 'LOADED', 'UNLOADED', 'COLLECTED', 'RETURNED') NOT NULL DEFAULT 'ACCEPTED',
  departure_id CHAR(36) NULL,
  accepted_by VARCHAR(64) NOT NULL,
  accepted_on DATE NOT NULL,
  history JSON NOT NULL,
  KEY idx_parcel_route (route_code, status),
  KEY idx_parcel_agent (accepted_by, accepted_on),
  CONSTRAINT fk_parcel_route FOREIGN KEY (route_code) REFERENCES routes (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cashups (
  id CHAR(36) NOT NULL PRIMARY KEY,
  route_code VARCHAR(32) NOT NULL,
  actor_id VARCHAR(64) NOT NULL,
  service_date DATE NOT NULL,
  expected BIGINT NOT NULL,
  declared BIGINT NOT NULL,
  variance BIGINT NOT NULL,
  status ENUM('BALANCED', 'SHORT', 'OVER') NOT NULL,
  needs_review TINYINT(1) NOT NULL,
  UNIQUE KEY uq_cashup (actor_id, service_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS incidents (
  id CHAR(36) NOT NULL PRIMARY KEY,
  departure_id CHAR(36) NOT NULL,
  kind ENUM('DELAY', 'BREAKDOWN', 'ACCIDENT', 'ROAD_CLOSED', 'OVERLOAD_REFUSED') NOT NULL,
  delay_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  at_seq TINYINT UNSIGNED NOT NULL,
  reported_by VARCHAR(64) NOT NULL,
  reported_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_incident_departure FOREIGN KEY (departure_id) REFERENCES departures (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
