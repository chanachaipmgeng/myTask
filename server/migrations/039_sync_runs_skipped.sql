-- Migration 039: a sync run says how many tickets it left out.
--
-- In the pilot stage (OPENPROJECT_TEAM_STAGING=rd) tickets of people who are switched off are not
-- stored. Nothing said so, and the missing tickets were only found by counting them in myProject.

ALTER TABLE sync_runs ADD COLUMN IF NOT EXISTS skipped INTEGER NOT NULL DEFAULT 0;
