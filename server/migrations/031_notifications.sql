-- Migration 031: in-app notifications and read state for the bell (P22-3 parts 3-4)
--
-- notifications: messages to one person about something that happened (a score review request
-- to the team lead, a rubric change waiting for another admin, a ticket sent back from QA to
-- its assignee). Before this those events were silent.
-- alert_reads: which ticket alerts (computed, e.g. "OP-1:deadline") a person has already read,
-- so the bell can count only new ones. A key stays read while the alert keeps existing.

CREATE TABLE IF NOT EXISTS notifications (
  id            bigserial PRIMARY KEY,
  recipient_id  text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('dispute-opened', 'rubric-change', 'qa-bounce')),
  title         text NOT NULL,
  body          text NOT NULL DEFAULT '',
  link          text,
  ticket_id     text,
  -- Same event twice (e.g. a sync run seeing the same bounce) does not notify twice.
  dedupe_key    text,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  read_at       timestamptz
);

CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (recipient_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_idx
  ON notifications (recipient_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS alert_reads (
  person_id  text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  alert_key  text NOT NULL,
  read_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, alert_key)
);
