-- Migration 033: company public-holiday calendar
--
-- One row per day off. source 'hrplus' rows come from the HRPlus public-holiday API
-- (POST /api/holidays/sync); 'manual' rows are added by an admin.
-- locally_edited: an admin changed or switched off an HRPlus row, so later syncs leave it alone
-- (a sync would otherwise put the HRPlus name back or bring a switched-off day back).

CREATE TABLE IF NOT EXISTS public_holidays (
  holiday_date    date PRIMARY KEY,
  name_th         text NOT NULL,
  name_en         text NOT NULL DEFAULT '',
  source          text NOT NULL DEFAULT 'manual' CHECK (source IN ('hrplus', 'manual')),
  calendar_id     text,
  active          boolean NOT NULL DEFAULT true,
  note            text,
  locally_edited  boolean NOT NULL DEFAULT false,
  synced_at       timestamptz,
  updated_by      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS public_holidays_active_idx ON public_holidays (holiday_date) WHERE active;
