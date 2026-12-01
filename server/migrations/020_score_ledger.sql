-- Migration 020: Server-authoritative Score Ledger (Enterprise P0 #1)
--
-- ticket_scores           current score per ticket, computed by the API from shared/domain/scoring.ts
-- ticket_score_history    append-only: one row each time a ticket's total or formula/rubric version changes
-- kpi_snapshots           now records which formula and rubric set produced the frozen score

CREATE TABLE IF NOT EXISTS ticket_scores (
  ticket_id        text PRIMARY KEY REFERENCES work_items(id) ON DELETE CASCADE,
  assignee_id      text NOT NULL DEFAULT '',
  closed           boolean NOT NULL DEFAULT false,
  total            numeric(6, 2),
  score            jsonb NOT NULL,
  formula_version  text NOT NULL,
  rubric_version   text NOT NULL,
  input_hash       text NOT NULL,
  computed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_scores_assignee_idx ON ticket_scores (assignee_id);
CREATE INDEX IF NOT EXISTS ticket_scores_versions_idx ON ticket_scores (formula_version, rubric_version);

CREATE TABLE IF NOT EXISTS ticket_score_history (
  id               bigserial PRIMARY KEY,
  ticket_id        text NOT NULL,
  assignee_id      text NOT NULL DEFAULT '',
  previous_total   numeric(6, 2),
  total            numeric(6, 2),
  score            jsonb NOT NULL,
  formula_version  text NOT NULL,
  rubric_version   text NOT NULL,
  input_hash       text NOT NULL,
  reason           text NOT NULL,
  recorded_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ticket_score_history_ticket_idx ON ticket_score_history (ticket_id, recorded_at DESC);

CREATE OR REPLACE FUNCTION ticket_score_history_block_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ticket_score_history is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

DROP TRIGGER IF EXISTS ticket_score_history_block_trg ON ticket_score_history;
CREATE TRIGGER ticket_score_history_block_trg
  BEFORE UPDATE OR DELETE ON ticket_score_history
  FOR EACH ROW EXECUTE FUNCTION ticket_score_history_block_update();

ALTER TABLE kpi_snapshots ADD COLUMN IF NOT EXISTS formula_version text;
ALTER TABLE kpi_snapshots ADD COLUMN IF NOT EXISTS rubric_version text;
