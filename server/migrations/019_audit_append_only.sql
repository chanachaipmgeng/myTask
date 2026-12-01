-- Migration 019: Append-only audit log with a SHA-256 hash chain (Enterprise P0 #4)
--
-- * Every row stores prev_hash (row_hash of the previous row by id) and row_hash.
-- * UPDATE and TRUNCATE are always rejected.
-- * DELETE is rejected unless it goes through audit_log_purge_before(), which is the
--   single retention path (it sets a transaction-local flag the trigger checks).
-- * Verify with: SELECT * FROM audit_log_verify();  (empty result = chain intact)
--
-- Note: the table owner can still drop these triggers. In production run the API with a
-- database role that does NOT own audit_log (see docs/ความเป็นส่วนตัว-PDPA.md).

ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash text;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS row_hash text;

CREATE OR REPLACE FUNCTION audit_log_compute_hash(
  p_prev text, p_id bigint, p_at timestamptz, p_actor text, p_action text, p_target text, p_detail jsonb
) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(
    sha256(convert_to(
      coalesce(p_prev, '') || '|' || p_id::text || '|' ||
      to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' ||
      coalesce(p_actor, '') || '|' || p_action || '|' || coalesce(p_target, '') || '|' ||
      coalesce(p_detail, '{}'::jsonb)::text,
      'UTF8')),
    'hex')
$$;

-- Backfill existing rows in id order.
DO $$
DECLARE
  r record;
  prev text := NULL;
BEGIN
  FOR r IN SELECT id, at, actor_id, action, target, detail FROM audit_log ORDER BY id LOOP
    UPDATE audit_log
       SET prev_hash = prev,
           row_hash = audit_log_compute_hash(prev, r.id, r.at, r.actor_id, r.action, r.target, r.detail)
     WHERE id = r.id
     RETURNING row_hash INTO prev;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  prev text;
BEGIN
  -- Serialize writers so two concurrent inserts cannot share the same prev_hash.
  PERFORM pg_advisory_xact_lock(727201);
  IF NEW.id IS NULL THEN
    NEW.id := nextval(pg_get_serial_sequence('audit_log', 'id'));
  END IF;
  IF NEW.at IS NULL THEN
    NEW.at := now();
  END IF;
  SELECT row_hash INTO prev FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := prev;
  NEW.row_hash := audit_log_compute_hash(prev, NEW.id, NEW.at, NEW.actor_id, NEW.action, NEW.target, NEW.detail);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION audit_log_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.audit_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

DROP TRIGGER IF EXISTS audit_log_chain_insert_trg ON audit_log;
CREATE TRIGGER audit_log_chain_insert_trg
  BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_chain_insert();

DROP TRIGGER IF EXISTS audit_log_block_update_trg ON audit_log;
CREATE TRIGGER audit_log_block_update_trg
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_block_mutation();

DROP TRIGGER IF EXISTS audit_log_block_truncate_trg ON audit_log;
CREATE TRIGGER audit_log_block_truncate_trg
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_block_mutation();

-- The only sanctioned delete path: retention purge of rows older than the cutoff.
-- Writes its own audit row so the purge itself stays on the record.
CREATE OR REPLACE FUNCTION audit_log_purge_before(p_cutoff timestamptz, p_actor text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  n integer;
BEGIN
  IF p_cutoff > now() - interval '365 days' THEN
    RAISE EXCEPTION 'audit retention must keep at least 365 days';
  END IF;
  PERFORM set_config('app.audit_purge', 'on', true);
  DELETE FROM audit_log WHERE at < p_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.audit_purge', 'off', true);
  INSERT INTO audit_log (actor_id, action, target, detail)
  VALUES (p_actor, 'audit.retention_purge', NULL,
          jsonb_build_object('cutoff', p_cutoff, 'deleted', n));
  RETURN n;
END $$;

-- Returns one row per broken link. The first remaining row may point at a purged row,
-- so its prev_hash is not checked against a predecessor.
CREATE OR REPLACE FUNCTION audit_log_verify()
RETURNS TABLE (id bigint, problem text)
LANGUAGE sql STABLE AS $$
  WITH ordered AS (
    SELECT a.*, lag(a.row_hash) OVER (ORDER BY a.id) AS expected_prev,
           row_number() OVER (ORDER BY a.id) AS rn
      FROM audit_log a
  )
  SELECT o.id, 'row_hash mismatch'
    FROM ordered o
   WHERE o.row_hash IS DISTINCT FROM
         audit_log_compute_hash(o.prev_hash, o.id, o.at, o.actor_id, o.action, o.target, o.detail)
  UNION ALL
  SELECT o.id, 'prev_hash does not match previous row'
    FROM ordered o
   WHERE o.rn > 1 AND o.prev_hash IS DISTINCT FROM o.expected_prev
  ORDER BY 1
$$;
