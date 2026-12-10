-- HR data sources configured on /admin/data-integration (endpoint template + encrypted API token),
-- staged leave records from them, and the HR employee code that links a person to those records.

CREATE TABLE IF NOT EXISTS data_sources (
  id            text PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('holidays', 'leaves')),
  name          text NOT NULL,
  endpoint_url  text NOT NULL,
  token_enc     text,
  enabled       boolean NOT NULL DEFAULT true,
  auto_sync     boolean NOT NULL DEFAULT true,
  last_sync_at  timestamptz,
  last_status   text CHECK (last_status IN ('ok', 'error')),
  last_message  text,
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- One row per HR leave request. No free-text reason is kept.
CREATE TABLE IF NOT EXISTS hr_leave_records (
  source_id    text NOT NULL REFERENCES data_sources(id) ON DELETE CASCADE,
  record_id    text NOT NULL,
  employee_id  text NOT NULL,
  start_date   date NOT NULL,
  end_date     date NOT NULL,
  leave_type   text NOT NULL,
  type_label   text,
  leave_days   numeric(6,2) NOT NULL DEFAULT 0,
  leave_hours  numeric(6,2) NOT NULL DEFAULT 0,
  synced_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, record_id)
);
CREATE INDEX IF NOT EXISTS hr_leave_records_employee_idx ON hr_leave_records (employee_id);

ALTER TABLE people ADD COLUMN IF NOT EXISTS hr_employee_id text;
CREATE UNIQUE INDEX IF NOT EXISTS people_hr_employee_id_key ON people (hr_employee_id) WHERE hr_employee_id IS NOT NULL;

-- 'manual' rows are entered in the app; synced rows carry their data source id and win nothing
-- over a manual row on the same day.
ALTER TABLE employee_leaves ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';
ALTER TABLE employee_leaves ADD COLUMN IF NOT EXISTS source_ref text;
CREATE INDEX IF NOT EXISTS employee_leaves_source_idx ON employee_leaves (source) WHERE source <> 'manual';
