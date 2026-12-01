-- Migration 021: Corporate SSO (OIDC / Microsoft Entra ID) identity link (Enterprise P0 #2)
-- oidc_subject holds the issuer's stable `sub` (Entra: per-app pairwise id). First login links
-- by email; later logins match by subject so an email rename does not lock anyone out.

ALTER TABLE people ADD COLUMN IF NOT EXISTS oidc_subject text;
CREATE UNIQUE INDEX IF NOT EXISTS people_oidc_subject_uq ON people (oidc_subject) WHERE oidc_subject IS NOT NULL;
CREATE INDEX IF NOT EXISTS people_email_lower_idx ON people (lower(email)) WHERE email IS NOT NULL;
