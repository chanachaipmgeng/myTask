-- Migration 032: app access can follow myProject (OpenProject) roles
--
-- access_source: 'manual' = an admin set this person's access by hand, so syncing roles from
-- myProject never changes it; 'myproject' = access follows the highest myProject role the
-- person holds (mapped through master_roles.base_access).
-- People who are not plain members today keep what they have: they start as 'manual'.
-- op_admin: the myProject admin flag from the last user sync; it counts as an admin role.

ALTER TABLE people ADD COLUMN IF NOT EXISTS access_source text NOT NULL DEFAULT 'myproject';
ALTER TABLE people ADD COLUMN IF NOT EXISTS op_admin boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'people_access_source_check'
  ) THEN
    ALTER TABLE people
      ADD CONSTRAINT people_access_source_check CHECK (access_source IN ('manual', 'myproject'));
    UPDATE people SET access_source = 'manual' WHERE access <> 'member';
  END IF;
END $$;
