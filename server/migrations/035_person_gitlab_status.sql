-- Last GitLab (mygitplus) check per person: does the GitLab username exist?
-- Written by the username check and after each GitLab MR sync. People whose username was
-- not found are skipped by Git lookups (heatmap, team time, person events) until their
-- username changes or a later check finds it, so leavers no longer slow those pages down.

CREATE TABLE IF NOT EXISTS person_gitlab_status (
  person_id   text PRIMARY KEY REFERENCES people(id) ON DELETE CASCADE,
  username    text NOT NULL,
  status      text NOT NULL CHECK (status IN ('ok', 'not-found')),
  checked_at  timestamptz NOT NULL DEFAULT now()
);
