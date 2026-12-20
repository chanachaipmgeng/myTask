-- Stored GitLab (mygitplus) user events, so the Git activity heatmap reads from the database
-- instead of calling GitLab person by person on every page load (~7 s cold for a team).
-- One row per GitLab username covering [after_date, before_date) — the widest window asked for.
-- Requests serve the stored copy at once and refresh it in the background when it is old;
-- the worker also refreshes everyone on GITLAB_EVENTS_SYNC_CRON.

CREATE TABLE IF NOT EXISTS gitlab_user_events (
  username     text PRIMARY KEY,
  after_date   date NOT NULL,
  before_date  date NOT NULL,
  events       jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at   timestamptz NOT NULL DEFAULT now()
);
