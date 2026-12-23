import { AccessRole, Department, Person, Team } from '../../../shared/domain/models';
import { Queryable } from '../db/db.service';
import {
  DepartmentRow,
  OpUserSeenRow,
  PersonRow,
  TeamRow,
  departmentFromRow,
  personFromRow,
  teamFromRow,
} from './types';

export async function listPeople(db: Queryable, activeOnly = true): Promise<Person[]> {
  const rows = await db.query<PersonRow>(
    `SELECT * FROM people ${activeOnly ? 'WHERE active = true' : ''} ORDER BY nickname`,
  );
  return rows.map(personFromRow);
}

export async function getPerson(db: Queryable, id: string): Promise<Person | null> {
  const rows = await db.query<PersonRow>('SELECT * FROM people WHERE id = $1', [id]);
  return rows[0] ? personFromRow(rows[0]) : null;
}

export async function findPersonByOidcSubject(db: Queryable, subject: string): Promise<Person | null> {
  const rows = await db.query<PersonRow>('SELECT * FROM people WHERE oidc_subject = $1', [subject]);
  return rows[0] ? personFromRow(rows[0]) : null;
}

/** Returns null when no person or more than one person has this email (ambiguous - never guess). */
export async function findPersonByEmail(db: Queryable, email: string): Promise<Person | null> {
  const rows = await db.query<PersonRow>('SELECT * FROM people WHERE lower(email) = lower($1) LIMIT 2', [email]);
  return rows.length === 1 && rows[0] ? personFromRow(rows[0]) : null;
}

export async function linkPersonOidcSubject(db: Queryable, personId: string, subject: string): Promise<void> {
  await db.query('UPDATE people SET oidc_subject = $2 WHERE id = $1', [personId, subject]);
}

export async function upsertPerson(
  db: Queryable,
  person: Person & { access?: AccessRole; active?: boolean },
): Promise<Person> {
  const rows = await db.query<PersonRow>(
    `INSERT INTO people (
       id, nickname, full_name, role_title, level, track, planned_md, team_id, access,
       email, gitlab_username, openproject_user_id, active, avatar_url, department, unit, job_title, manager_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (id) DO UPDATE SET
       nickname = EXCLUDED.nickname,
       full_name = EXCLUDED.full_name,
       role_title = EXCLUDED.role_title,
       level = EXCLUDED.level,
       track = EXCLUDED.track,
       planned_md = EXCLUDED.planned_md,
       team_id = EXCLUDED.team_id,
       access = EXCLUDED.access,
       email = EXCLUDED.email,
       gitlab_username = EXCLUDED.gitlab_username,
       openproject_user_id = EXCLUDED.openproject_user_id,
       active = EXCLUDED.active,
       avatar_url = COALESCE(EXCLUDED.avatar_url, people.avatar_url),
       department = COALESCE(EXCLUDED.department, people.department),
       unit = COALESCE(EXCLUDED.unit, people.unit),
       job_title = COALESCE(EXCLUDED.job_title, people.job_title),
       manager_id = COALESCE(EXCLUDED.manager_id, people.manager_id)
     RETURNING *`,
    [
      person.id,
      person.nickname,
      person.fullName,
      person.role,
      person.level,
      person.track,
      person.plannedMd,
      person.teamId ?? null,
      person.access ?? 'member',
      person.email ?? null,
      person.gitlabUsername ?? null,
      person.openprojectUserId ?? null,
      person.active ?? true,
      person.avatarUrl ?? null,
      person.department ?? null,
      person.unit ?? null,
      person.jobTitle ?? null,
      person.managerId ?? null,
    ],
  );
  if (!rows[0]) {
    throw new Error(`failed to upsert person ${person.id}`);
  }
  return personFromRow(rows[0]);
}

export async function setPersonOpenProjectUser(
  db: Queryable,
  personId: string,
  openprojectUserId: number | null,
): Promise<void> {
  await db.query('UPDATE people SET openproject_user_id = $2 WHERE id = $1', [personId, openprojectUserId]);
}

/** Set or clear (null) `people.gitlab_username` only — nothing else on the row changes. */
export async function setPersonGitLabUsername(
  db: Queryable,
  personId: string,
  gitlabUsername: string | null,
): Promise<void> {
  await db.query('UPDATE people SET gitlab_username = $2 WHERE id = $1', [personId, gitlabUsername]);
}

export async function listDepartments(db: Queryable): Promise<Department[]> {
  const rows = await db.query<DepartmentRow>('SELECT * FROM departments ORDER BY name');
  return rows.map(departmentFromRow);
}

export async function listTeams(db: Queryable): Promise<Team[]> {
  const rows = await db.query<TeamRow>('SELECT * FROM teams ORDER BY name');
  return rows.map(teamFromRow);
}

export async function upsertDepartment(db: Queryable, department: Department): Promise<void> {
  await db.query(
    `INSERT INTO departments (id, name) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
    [department.id, department.name],
  );
}

export async function upsertTeam(db: Queryable, team: Team): Promise<void> {
  await db.query(
    `INSERT INTO teams (id, department_id, name, lead_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET
       department_id = EXCLUDED.department_id,
       name = EXCLUDED.name,
       lead_id = COALESCE(EXCLUDED.lead_id, teams.lead_id)`,
    [team.id, team.departmentId, team.name, team.leadId],
  );
}

export async function peopleCount(db: Queryable): Promise<number> {
  const rows = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM people');
  return Number(rows[0]?.count ?? 0);
}

export async function upsertOpUserSeen(
  db: Queryable,
  user: { opUserId: number; name: string; login?: string | null; email?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO op_users_seen (op_user_id, name, login, email, last_seen)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (op_user_id) DO UPDATE SET
       name = EXCLUDED.name,
       login = COALESCE(EXCLUDED.login, op_users_seen.login),
       email = COALESCE(EXCLUDED.email, op_users_seen.email),
       last_seen = now()`,
    [user.opUserId, user.name, user.login ?? null, user.email ?? null],
  );
}

export async function listUnmappedOpUsers(db: Queryable): Promise<OpUserSeenRow[]> {
  return db.query<OpUserSeenRow>(
    `SELECT u.*
     FROM op_users_seen u
     LEFT JOIN people p ON p.openproject_user_id = u.op_user_id
     WHERE p.id IS NULL
     ORDER BY u.name`,
  );
}

/**
 * People switched off in a team where others are on: they left or moved, and their tickets are still
 * the team's work. In a team with nobody on, the team itself is not in use yet.
 */
export const FORMER_MEMBERS_SQL = `SELECT former.id FROM people former
  WHERE NOT former.active
    AND EXISTS (SELECT 1 FROM people mate WHERE mate.active AND mate.team_id = former.team_id)`;

/** myProject user id -> person id. `teamsInUse` leaves out the people of teams where nobody is switched on. */
export async function personByOpUserMap(db: Queryable, teamsInUse: boolean): Promise<Map<number, string>> {
  const rows = await db.query<{ id: string; openproject_user_id: number }>(
    `SELECT id, openproject_user_id FROM people
     WHERE openproject_user_id IS NOT NULL ${teamsInUse ? `AND (active OR id IN (${FORMER_MEMBERS_SQL}))` : ''}`,
  );
  return new Map(rows.map((row) => [row.openproject_user_id, row.id]));
}
