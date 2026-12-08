-- Migration 030: Teams alerts per team and project (P22-3 part 1)
--
-- Every Teams message used to go to one webhook (connections.id = 'teams'). Each team can now
-- have its own Incoming Webhook (encrypted the same way as connections.token_enc) and a channel
-- label, and a project can be routed to a team. A team without a webhook still falls back to
-- the central webhook, so nothing changes until an admin fills these in.

ALTER TABLE teams ADD COLUMN IF NOT EXISTS teams_webhook_enc text;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS teams_channel text;

-- project_id is the OpenProject project id (work_items.data->>'opProject').
CREATE TABLE IF NOT EXISTS project_alert_routes (
  project_id  integer PRIMARY KEY,
  team_id     text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_alert_routes_team_idx ON project_alert_routes (team_id);
