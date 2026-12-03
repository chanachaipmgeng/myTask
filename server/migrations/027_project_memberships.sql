-- Phase 2: Project Memberships (Users & Groups assigned to a Project with Master Roles)

CREATE TABLE IF NOT EXISTS project_memberships (
  id                  text PRIMARY KEY,
  op_membership_id    integer UNIQUE,
  project_id          integer NOT NULL,
  project_identifier  text NOT NULL DEFAULT '',
  principal_type      text NOT NULL CHECK (principal_type IN ('user', 'group')),
  person_id           text REFERENCES people(id) ON DELETE CASCADE,
  group_id            text REFERENCES master_groups(id) ON DELETE CASCADE,
  op_principal_id     integer,
  principal_name      text NOT NULL DEFAULT '',
  role_ids            text[] NOT NULL DEFAULT '{}',
  source              text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_memberships_project_id_idx ON project_memberships (project_id);
CREATE INDEX IF NOT EXISTS project_memberships_project_ident_idx ON project_memberships (project_identifier);
CREATE INDEX IF NOT EXISTS project_memberships_person_idx ON project_memberships (person_id);
CREATE INDEX IF NOT EXISTS project_memberships_group_idx ON project_memberships (group_id);
CREATE UNIQUE INDEX IF NOT EXISTS project_memberships_principal_uniq
  ON project_memberships (project_id, principal_type, COALESCE(person_id, ''), COALESCE(group_id, ''), COALESCE(op_principal_id, 0));
