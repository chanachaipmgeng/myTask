-- Migration 023: Real columns for the hot fields of work_items.data (Enterprise P1)
--
-- Stored generated columns: Postgres fills them from `data` on every INSERT/UPDATE, so no
-- application write path changes. Queries filter/sort on plain columns with ordinary
-- indexes instead of jsonb expressions, and numeric fields are typed.
-- (022 is reserved for app role grants.)

-- Safe text -> numeric for generated columns: bad or empty values become NULL instead of
-- failing the whole row write.
CREATE OR REPLACE FUNCTION work_item_num(t text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  RETURN NULLIF(btrim(t), '')::numeric;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

ALTER TABLE work_items
  ADD COLUMN IF NOT EXISTS track text GENERATED ALWAYS AS (data->>'track') STORED,
  ADD COLUMN IF NOT EXISTS title text GENERATED ALWAYS AS (data->>'title') STORED,
  ADD COLUMN IF NOT EXISTS module text GENERATED ALWAYS AS (data->>'module') STORED,
  ADD COLUMN IF NOT EXISTS op_project text GENERATED ALWAYS AS (data->>'opProject') STORED,
  ADD COLUMN IF NOT EXISTS op_type text GENERATED ALWAYS AS (COALESCE(data->>'opType', data->>'type')) STORED,
  ADD COLUMN IF NOT EXISTS project_key text GENERATED ALWAYS AS (
    COALESCE(NULLIF(data->>'opProject', ''), NULLIF(data->>'project', ''), NULLIF(data->>'module', ''), '')
  ) STORED,
  ADD COLUMN IF NOT EXISTS workflow_status text GENERATED ALWAYS AS (
    COALESCE(data->>'workflowStatus', CASE WHEN closed THEN 'Done' ELSE 'In Progress' END)
  ) STORED,
  ADD COLUMN IF NOT EXISTS due_on text GENERATED ALWAYS AS (data->>'dueOn') STORED,
  ADD COLUMN IF NOT EXISTS first_due_on text GENERATED ALWAYS AS (data->>'firstDueOn') STORED,
  ADD COLUMN IF NOT EXISTS estimate_md numeric GENERATED ALWAYS AS (work_item_num(data->>'estimateMd')) STORED,
  ADD COLUMN IF NOT EXISTS actual_md numeric GENERATED ALWAYS AS (work_item_num(data->>'actualMd')) STORED;

-- Replace jsonb expression indexes (012/013/014) with column indexes.
DROP INDEX IF EXISTS work_items_track_idx;
DROP INDEX IF EXISTS work_items_op_project_idx;
DROP INDEX IF EXISTS work_items_workflow_status_idx;
DROP INDEX IF EXISTS work_items_due_on_idx;
DROP INDEX IF EXISTS work_items_first_due_on_idx;
DROP INDEX IF EXISTS work_items_op_type_idx;
DROP INDEX IF EXISTS work_items_module_idx;
DROP INDEX IF EXISTS work_items_project_idx;
DROP INDEX IF EXISTS work_items_type_idx;
DROP INDEX IF EXISTS work_items_search_trgm_idx;

CREATE INDEX IF NOT EXISTS work_items_track_col_idx ON work_items (track);
CREATE INDEX IF NOT EXISTS work_items_op_project_col_idx ON work_items (op_project);
CREATE INDEX IF NOT EXISTS work_items_project_key_idx ON work_items (project_key);
CREATE INDEX IF NOT EXISTS work_items_op_type_col_idx ON work_items (op_type);
CREATE INDEX IF NOT EXISTS work_items_module_col_idx ON work_items (module);
CREATE INDEX IF NOT EXISTS work_items_workflow_status_col_idx ON work_items (workflow_status);
CREATE INDEX IF NOT EXISTS work_items_due_on_col_idx ON work_items (due_on);
CREATE INDEX IF NOT EXISTS work_items_first_due_on_col_idx ON work_items (first_due_on);
CREATE INDEX IF NOT EXISTS work_items_estimate_md_idx ON work_items (estimate_md);
CREATE INDEX IF NOT EXISTS work_items_actual_md_idx ON work_items (actual_md);
CREATE INDEX IF NOT EXISTS work_items_search_col_trgm_idx
  ON work_items USING gin ((id || ' ' || COALESCE(title, '') || ' ' || COALESCE(module, '')) gin_trgm_ops);

