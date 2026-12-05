-- Offline-first sync infrastructure shared by every bounded context.

CREATE TABLE IF NOT EXISTS sync_change_log (
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  entity VARCHAR(64) NOT NULL,
  entity_id VARCHAR(100) NOT NULL,
  op ENUM('upsert', 'delete') NOT NULL DEFAULT 'upsert',
  scope VARCHAR(64) NULL,
  payload JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_change_scope_seq (scope, seq),
  KEY idx_change_entity (entity, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per client command: guarantees exactly-once application and doubles as an audit trail.
CREATE TABLE IF NOT EXISTS sync_mutations (
  mutation_id CHAR(36) NOT NULL PRIMARY KEY,
  device_id VARCHAR(64) NOT NULL,
  actor_id VARCHAR(64) NOT NULL,
  entity VARCHAR(64) NOT NULL,
  op VARCHAR(64) NOT NULL,
  status ENUM('applied', 'rejected', 'conflict') NOT NULL,
  result JSON NULL,
  client_created_at DATETIME(3) NULL,
  received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_mutation_actor (actor_id, received_at),
  KEY idx_mutation_device (device_id, received_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
