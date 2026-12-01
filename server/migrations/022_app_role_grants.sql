-- Migration 022: Least-privilege runtime role (Enterprise P1 — operations)
--
-- Production runs two database roles:
--   * the schema owner (POSTGRES_USER, e.g. manday) — used only by migrate-cli / backups
--   * manday_app — used by the API and the worker; it does not own any table, so it cannot
--     drop the append-only triggers on audit_log / ticket_score_history
--
-- The role itself is created out of band (scripts/db-create-app-role.sql) because its password
-- must not live in a migration. When the role does not exist this migration only installs the
-- helper functions and changes nothing else. Run `SELECT manday_apply_app_role_grants();` as the
-- owner after creating the role later (the script does it for you).

-- Retention for ticket_score_history goes through this function, so the app role needs no
-- DELETE privilege on the table. Keeps the retention rules RetentionService already had
-- (any RETENTION_SCORE_HISTORY_DAYS > 0); it only refuses a cutoff in the future.
CREATE OR REPLACE FUNCTION ticket_score_history_purge_before(p_cutoff timestamptz)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF p_cutoff IS NULL OR p_cutoff > now() THEN
    RAISE EXCEPTION 'score history purge cutoff must be in the past';
  END IF;
  PERFORM set_config('app.retention_purge', 'on', true);
  DELETE FROM ticket_score_history WHERE recorded_at < p_cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN n;
END $$;

-- The audit purge must also run with the owner's rights once the app loses DELETE.
ALTER FUNCTION audit_log_purge_before(timestamptz, text) SECURITY DEFINER;
ALTER FUNCTION audit_log_purge_before(timestamptz, text) SET search_path = public, pg_temp;

-- Only the owner and the app role may call the purge functions.
REVOKE EXECUTE ON FUNCTION ticket_score_history_purge_before(timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION audit_log_purge_before(timestamptz, text) FROM PUBLIC;

-- Idempotent: safe to call again after new tables appear or after creating the role.
CREATE OR REPLACE FUNCTION manday_apply_app_role_grants(p_role text DEFAULT 'manday_app')
RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_role) THEN
    RETURN false;
  END IF;

  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I', current_database(), p_role);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', p_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', p_role);
  EXECUTE format('GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO %I', p_role);
  EXECUTE format('GRANT EXECUTE ON FUNCTION ticket_score_history_purge_before(timestamptz) TO %I', p_role);
  EXECUTE format('GRANT EXECUTE ON FUNCTION audit_log_purge_before(timestamptz, text) TO %I', p_role);

  -- Tables and sequences that later migrations create (as the current owner) follow suit.
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', p_role);
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO %I', p_role);

  -- Append-only tables: insert and read only. Retention uses the SECURITY DEFINER functions above.
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM %I', p_role);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON ticket_score_history FROM %I', p_role);
  -- The runtime role never needs to read or change migration bookkeeping.
  EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON schema_migrations FROM %I', p_role);
  RETURN true;
END $$;

REVOKE EXECUTE ON FUNCTION manday_apply_app_role_grants(text) FROM PUBLIC;

DO $$
BEGIN
  IF manday_apply_app_role_grants('manday_app') THEN
    RAISE NOTICE 'granted least-privilege access to manday_app';
  END IF;
END $$;
