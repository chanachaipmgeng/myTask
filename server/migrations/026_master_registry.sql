-- Migration 026: Master Registry Hub (myProject-aligned Groups, Types, Statuses, Priorities, Roles & Per-Role RBAC)

CREATE TABLE IF NOT EXISTS master_groups (
  id           text PRIMARY KEY,
  op_group_id  integer UNIQUE,
  name         text NOT NULL UNIQUE,
  description  text NOT NULL DEFAULT '',
  team_id      text,
  active       boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 100,
  source       text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS master_group_members (
  group_id   text NOT NULL REFERENCES master_groups(id) ON DELETE CASCADE,
  person_id  text NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  source     text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, person_id)
);
CREATE INDEX IF NOT EXISTS master_group_members_person_idx ON master_group_members (person_id);

CREATE TABLE IF NOT EXISTS master_types (
  id                text PRIMARY KEY,
  op_type_id        integer UNIQUE,
  name              text NOT NULL UNIQUE,
  color             text,
  is_milestone      boolean NOT NULL DEFAULT false,
  scoring_category  text NOT NULL DEFAULT 'Feature'
                    CHECK (scoring_category IN ('Feature','Bug-Fix','Bug-Investigate','CR','Ops','TechDebt','Spike')),
  default_track     text,
  active            boolean NOT NULL DEFAULT true,
  sort_order        integer NOT NULL DEFAULT 100,
  source            text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS master_statuses (
  id                 text PRIMARY KEY,
  op_status_id       integer UNIQUE,
  name               text NOT NULL UNIQUE,
  color              text,
  is_closed          boolean NOT NULL DEFAULT false,
  stage_bucket       text NOT NULL DEFAULT 'Backlog'
                     CHECK (stage_bucket IN ('Backlog','In Progress','Code Review','Ready for QA','In QA','Reopened','Done')),
  is_fair_cutoff     boolean NOT NULL DEFAULT false,
  is_reopen_trigger  boolean NOT NULL DEFAULT false,
  active             boolean NOT NULL DEFAULT true,
  sort_order         integer NOT NULL DEFAULT 100,
  source             text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS master_priorities (
  id              text PRIMARY KEY,
  op_priority_id  integer UNIQUE,
  name            text NOT NULL UNIQUE,
  color           text,
  rank_order      integer NOT NULL DEFAULT 100,
  is_default      boolean NOT NULL DEFAULT false,
  active          boolean NOT NULL DEFAULT true,
  source          text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS master_roles (
  id           text PRIMARY KEY,
  op_role_id   integer UNIQUE,
  name         text NOT NULL UNIQUE,
  code         text,
  base_access  text NOT NULL DEFAULT 'member'
               CHECK (base_access IN ('admin','executive','manager','lead','member')),
  description  text NOT NULL DEFAULT '',
  active       boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 100,
  source       text NOT NULL DEFAULT 'local' CHECK (source IN ('openproject', 'local')),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS master_role_permissions (
  role_id     text NOT NULL REFERENCES master_roles(id) ON DELETE CASCADE,
  module_key  text NOT NULL,
  can_view    boolean NOT NULL DEFAULT false,
  can_create  boolean NOT NULL DEFAULT false,
  can_edit    boolean NOT NULL DEFAULT false,
  can_delete  boolean NOT NULL DEFAULT false,
  can_approve boolean NOT NULL DEFAULT false,
  can_sync    boolean NOT NULL DEFAULT false,
  can_export  boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  PRIMARY KEY (role_id, module_key)
);
