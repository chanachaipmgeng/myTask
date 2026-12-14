import { Queryable } from '../db/db.service';

export type StoredGitLabStatus = 'ok' | 'not-found';

export interface GitLabStatusRow {
  person_id: string;
  username: string;
  status: StoredGitLabStatus;
  checked_at: Date | string;
}

/** Saves definite results only; "error" / "empty" rows keep the last known status. */
export async function saveGitLabStatuses(
  db: Queryable,
  rows: readonly { personId: string; username: string | null; status: string }[],
): Promise<number> {
  let saved = 0;
  for (const row of rows) {
    const username = (row.username ?? '').trim();
    if (!username || (row.status !== 'ok' && row.status !== 'not-found')) continue;
    await db.query(
      `INSERT INTO person_gitlab_status (person_id, username, status, checked_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (person_id) DO UPDATE SET username = EXCLUDED.username, status = EXCLUDED.status,
         checked_at = EXCLUDED.checked_at`,
      [row.personId, username, row.status],
    );
    saved += 1;
  }
  return saved;
}

export async function listGitLabStatuses(db: Queryable): Promise<GitLabStatusRow[]> {
  return db.query<GitLabStatusRow>('SELECT * FROM person_gitlab_status');
}

/**
 * Lower-cased usernames last found missing on GitLab, still set on the same person.
 * Git lookups skip these; a changed username is looked up again.
 */
export async function missingGitLabUsernames(db: Queryable): Promise<Set<string>> {
  const rows = await db.query<{ username: string }>(
    `SELECT s.username FROM person_gitlab_status s
       JOIN people p ON p.id = s.person_id
      WHERE s.status = 'not-found' AND lower(trim(p.gitlab_username)) = lower(s.username)`,
  );
  return new Set(rows.map((r) => r.username.trim().toLowerCase()));
}
