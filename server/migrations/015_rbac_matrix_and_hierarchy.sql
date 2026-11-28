-- Migration 015: 5-Role RBAC Matrix & Manager Hierarchy (v2.4.0)

-- 1. Add manager_id to people table for reporting line hierarchy
ALTER TABLE people ADD COLUMN IF NOT EXISTS manager_id text REFERENCES people(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS people_manager_idx ON people (manager_id);

-- 2. Expand access check constraint on people to include 'executive' and 'manager'
DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT tc.constraint_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON tc.constraint_name = ccu.constraint_name
     AND tc.table_schema = ccu.table_schema
    WHERE tc.table_name = 'people'
      AND ccu.column_name = 'access'
      AND tc.constraint_type = 'CHECK'
  LOOP
    EXECUTE 'ALTER TABLE people DROP CONSTRAINT IF EXISTS ' || quote_ident(con_rec.constraint_name);
  END LOOP;
END $$;

ALTER TABLE people ADD CONSTRAINT people_access_check
  CHECK (access IN ('admin', 'executive', 'manager', 'lead', 'member'));

-- 3. Create rbac_role_permissions table
CREATE TABLE IF NOT EXISTS rbac_role_permissions (
  role VARCHAR(32) NOT NULL,
  module_key VARCHAR(64) NOT NULL,
  can_view BOOLEAN NOT NULL DEFAULT true,
  can_create BOOLEAN NOT NULL DEFAULT false,
  can_edit BOOLEAN NOT NULL DEFAULT false,
  can_delete BOOLEAN NOT NULL DEFAULT false,
  can_approve BOOLEAN NOT NULL DEFAULT false,
  can_sync BOOLEAN NOT NULL DEFAULT false,
  can_export BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NULL,
  PRIMARY KEY (role, module_key)
);

CREATE INDEX IF NOT EXISTS rbac_role_permissions_role_idx ON rbac_role_permissions (role);

-- 4. Seed default permissions matrix for all 5 roles across 13 modules
INSERT INTO rbac_role_permissions (role, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_sync, can_export)
VALUES
  -- ADMIN: Full permissions on all modules
  ('admin', 'dashboard', true, true, true, true, true, true, true),
  ('admin', 'work_tickets', true, true, true, true, true, true, true),
  ('admin', 'team_insights', true, true, true, true, true, true, true),
  ('admin', 'quality_qa', true, true, true, true, true, true, true),
  ('admin', 'git_mr', true, true, true, true, true, true, true),
  ('admin', 'kpi_score', true, true, true, true, true, true, true),
  ('admin', 'org_people', true, true, true, true, true, true, true),
  ('admin', 'org_projects', true, true, true, true, true, true, true),
  ('admin', 'rubric_scoring', true, true, true, true, true, true, true),
  ('admin', 'integrations', true, true, true, true, true, true, true),
  ('admin', 'snapshot_kpi', true, true, true, true, true, true, true),
  ('admin', 'rbac_security', true, true, true, true, true, true, true),
  ('admin', 'system_audit', true, true, true, true, true, true, true),

  -- EXECUTIVE: Bird''s-eye view across organization, can export
  ('executive', 'dashboard', true, false, false, false, false, false, true),
  ('executive', 'work_tickets', true, false, false, false, false, false, true),
  ('executive', 'team_insights', true, false, false, false, false, false, true),
  ('executive', 'quality_qa', true, false, false, false, false, false, true),
  ('executive', 'git_mr', true, false, false, false, false, false, true),
  ('executive', 'kpi_score', true, false, false, false, false, false, true),
  ('executive', 'org_people', true, false, false, false, false, false, true),
  ('executive', 'org_projects', true, false, false, false, false, false, true),
  ('executive', 'rubric_scoring', true, false, false, false, false, false, false),
  ('executive', 'integrations', true, false, false, false, false, false, false),
  ('executive', 'snapshot_kpi', true, false, false, false, false, false, true),
  ('executive', 'rbac_security', false, false, false, false, false, false, false),
  ('executive', 'system_audit', true, false, false, false, false, false, true),

  -- MANAGER: Branch/Department scope, create/edit/approve/sync/export
  ('manager', 'dashboard', true, false, false, false, false, false, true),
  ('manager', 'work_tickets', true, true, true, false, true, true, true),
  ('manager', 'team_insights', true, true, true, false, true, false, true),
  ('manager', 'quality_qa', true, false, true, false, true, false, true),
  ('manager', 'git_mr', true, true, false, false, false, true, true),
  ('manager', 'kpi_score', true, false, false, false, true, false, true),
  ('manager', 'org_people', true, false, true, false, false, false, true),
  ('manager', 'org_projects', true, false, true, false, false, true, true),
  ('manager', 'rubric_scoring', true, false, false, false, false, false, false),
  ('manager', 'integrations', true, false, false, false, false, false, false),
  ('manager', 'snapshot_kpi', true, false, false, false, false, false, false),
  ('manager', 'rbac_security', false, false, false, false, false, false, false),
  ('manager', 'system_audit', true, false, false, false, false, false, false),

  -- LEAD / SENIOR: Team & direct reportees scope
  ('lead', 'dashboard', true, false, false, false, false, false, true),
  ('lead', 'work_tickets', true, true, true, false, true, true, true),
  ('lead', 'team_insights', true, false, false, false, true, false, false),
  ('lead', 'quality_qa', true, false, true, false, true, false, false),
  ('lead', 'git_mr', true, true, false, false, false, true, false),
  ('lead', 'kpi_score', true, false, false, false, false, false, false),
  ('lead', 'org_people', true, false, false, false, false, false, false),
  ('lead', 'org_projects', true, false, false, false, false, false, false),
  ('lead', 'rubric_scoring', true, false, false, false, false, false, false),
  ('lead', 'integrations', false, false, false, false, false, false, false),
  ('lead', 'snapshot_kpi', false, false, false, false, false, false, false),
  ('lead', 'rbac_security', false, false, false, false, false, false, false),
  ('lead', 'system_audit', false, false, false, false, false, false, false),

  -- MEMBER: Personal & team collaboration scope
  ('member', 'dashboard', true, false, false, false, false, false, false),
  ('member', 'work_tickets', true, true, true, false, false, false, false),
  ('member', 'team_insights', true, false, false, false, false, false, false),
  ('member', 'quality_qa', true, false, false, false, false, false, false),
  ('member', 'git_mr', true, false, false, false, false, false, false),
  ('member', 'kpi_score', true, false, false, false, false, false, false),
  ('member', 'org_people', false, false, false, false, false, false, false),
  ('member', 'org_projects', false, false, false, false, false, false, false),
  ('member', 'rubric_scoring', false, false, false, false, false, false, false),
  ('member', 'integrations', false, false, false, false, false, false, false),
  ('member', 'snapshot_kpi', false, false, false, false, false, false, false),
  ('member', 'rbac_security', false, false, false, false, false, false, false),
  ('member', 'system_audit', false, false, false, false, false, false, false)
ON CONFLICT (role, module_key) DO NOTHING;
