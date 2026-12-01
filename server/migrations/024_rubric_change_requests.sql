-- Migration 024: Maker-checker for scoring rubrics (Enterprise P2 #15)
--
-- A rubric edit becomes a change request. A different admin approves or rejects it; an
-- approved request applies immediately or on effective_from (the worker applies due ones).
-- KPI snapshots already captured stay frozen; the Score Ledger re-scores open/live tickets
-- under the new rubric version once it is applied.

CREATE TABLE IF NOT EXISTS rubric_change_requests (
  id              bigserial PRIMARY KEY,
  rubric_id       varchar(40) NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('create', 'update')),
  proposed        jsonb NOT NULL,
  before          jsonb,
  reason          text NOT NULL DEFAULT '',
  effective_from  date,
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'applied', 'rejected', 'cancelled')),
  proposed_by     text NOT NULL,
  proposed_at     timestamptz NOT NULL DEFAULT now(),
  decided_by      text,
  decided_at      timestamptz,
  decision_note   text,
  applied_at      timestamptz,
  -- The checker can never be the maker.
  CONSTRAINT rubric_change_four_eyes CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);

-- At most one open request per rubric, so two edits cannot silently overwrite each other.
CREATE UNIQUE INDEX IF NOT EXISTS rubric_change_one_open_idx
  ON rubric_change_requests (rubric_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS rubric_change_status_idx ON rubric_change_requests (status, proposed_at DESC);
