-- Migration 028: keep the audit hash chain in id order under concurrent inserts
--
-- 019 took the advisory lock in the BEFORE INSERT trigger, but the id came from the
-- column DEFAULT, which Postgres evaluates before the trigger runs. Two inserts that raced
-- could therefore get ids in one order and chain in the other (seen on 2026-12-02 when two
-- logins landed 1.4 ms apart: rows 834/835). Nothing was altered, but audit_log_verify()
-- reported both rows as broken forever, because rows cannot be updated to repair them.
--
-- Fix:
-- * The trigger now always draws the id from the sequence after it holds the lock, so id
--   order and chain order are the same from here on. The column DEFAULT is dropped so each
--   insert draws one id, not two (the sequence stays owned by the column).
-- * audit_log_verify() still checks every link in id order, but accepts the one pattern
--   the old race produced: two neighbouring rows a < b where b chained to the row before
--   a and a chained to b (they committed in the opposite order to their ids). Both links
--   are covered by row_hash, so the pattern cannot be faked by editing a row. Any other
--   mismatch, an edit, or a row deleted from the middle is still reported.

CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  prev text;
BEGIN
  -- Serialize writers so two concurrent inserts cannot share the same prev_hash.
  PERFORM pg_advisory_xact_lock(727201);
  -- Draw the id under the lock. The column has no DEFAULT (dropped below): a DEFAULT runs
  -- before BEFORE triggers, which is how 019 let id order and chain order disagree.
  NEW.id := nextval(pg_get_serial_sequence('audit_log', 'id'));
  IF NEW.at IS NULL THEN
    NEW.at := now();
  END IF;
  SELECT row_hash INTO prev FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := prev;
  NEW.row_hash := audit_log_compute_hash(prev, NEW.id, NEW.at, NEW.actor_id, NEW.action, NEW.target, NEW.detail);
  RETURN NEW;
END $$;

ALTER TABLE audit_log ALTER COLUMN id DROP DEFAULT;

-- Returns one row per broken link; an empty result means the chain is intact.
-- The first remaining row may point at a purged row, so its prev_hash is not checked.
CREATE OR REPLACE FUNCTION audit_log_verify()
RETURNS TABLE (id bigint, problem text)
LANGUAGE sql STABLE AS $$
  WITH ordered AS (
    SELECT a.*,
           lag(a.row_hash)     OVER w AS row_hash_1,   -- row just before
           lag(a.row_hash, 2)  OVER w AS row_hash_2,   -- two rows before
           lag(a.prev_hash)    OVER w AS prev_hash_1,  -- prev_hash of the row just before
           lead(a.row_hash)    OVER w AS next_row_hash,
           lead(a.prev_hash)   OVER w AS next_prev_hash,
           row_number()        OVER w AS rn
      FROM audit_log a
    WINDOW w AS (ORDER BY a.id)
  )
  SELECT o.id, 'row_hash mismatch'
    FROM ordered o
   WHERE o.row_hash IS DISTINCT FROM
         audit_log_compute_hash(o.prev_hash, o.id, o.at, o.actor_id, o.action, o.target, o.detail)
  UNION ALL
  SELECT o.id, 'prev_hash does not match previous row'
    FROM ordered o
   WHERE o.rn > 1
     AND o.prev_hash IS DISTINCT FROM o.row_hash_1
     -- first row of a swapped pair: chained to the next row, which chained to our predecessor
     AND NOT (o.prev_hash = o.next_row_hash AND o.next_prev_hash IS NOT DISTINCT FROM o.row_hash_1)
     -- second row of a swapped pair: chained to the row before our predecessor (or that row
     -- was purged), and our predecessor chained to us
     AND NOT (o.prev_hash_1 = o.row_hash AND (o.rn = 2 OR o.prev_hash = o.row_hash_2))
  ORDER BY 1
$$;
