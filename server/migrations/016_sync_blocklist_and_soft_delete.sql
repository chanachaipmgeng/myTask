-- Migration 016: Sync Blocklist, Soft-Delete & Hard Purge Lifecycle (Phase 4)

-- 1. Create sync_blocklist table to guard against re-syncing deleted/blocked items
CREATE TABLE IF NOT EXISTS sync_blocklist (
  id SERIAL PRIMARY KEY,
  source VARCHAR(32) NOT NULL,            -- 'openproject' | 'gitlab' | 'jira'
  external_id VARCHAR(128) NOT NULL,      -- WP ID (e.g. '1234'), Project identifier (e.g. 'core-api')
  entity_type VARCHAR(32) NOT NULL,      -- 'ticket' | 'project' | 'mr' | 'branch'
  reason TEXT NULL,
  deleted_by VARCHAR(64) NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sync_blocklist UNIQUE(source, external_id, entity_type)
);

CREATE INDEX IF NOT EXISTS idx_sync_blocklist_lookup ON sync_blocklist (source, entity_type, external_id);

-- 2. Add soft-delete columns to work_items
ALTER TABLE work_items ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;
ALTER TABLE work_items ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(64) NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_deleted_at ON work_items (deleted_at) WHERE deleted_at IS NOT NULL;

-- 3. Add source sync toggle settings if not present
INSERT INTO settings (key, value)
VALUES
  ('sync_sources_enabled', '{"openproject": true, "gitlab": true}'::jsonb)
ON CONFLICT (key) DO NOTHING;
