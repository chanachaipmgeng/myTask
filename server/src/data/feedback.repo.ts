import {
  FeedbackKind,
  FeedbackStatus,
  UserFeedback,
} from '../../../shared/domain/feedback';
import { Db } from '../db/db.service';

const RETURNING = `
  id,
  kind,
  status,
  message,
  route,
  person_id AS "personId",
  person_name AS "personName",
  created_at AS "createdAt",
  updated_at AS "updatedAt"
`;

interface FeedbackSqlRow {
  id: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  message: string;
  route: string;
  personId: string;
  personName: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function iso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function mapFeedback(row: FeedbackSqlRow): UserFeedback {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    message: row.message,
    route: row.route,
    personId: row.personId,
    personName: row.personName,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function insertUserFeedback(
  db: Db,
  input: {
    id: string;
    kind: FeedbackKind;
    message: string;
    route: string;
    personId: string;
    personName: string;
  },
): Promise<UserFeedback> {
  const rows = await db.query<FeedbackSqlRow>(
    `INSERT INTO user_feedback (id, kind, status, message, route, person_id, person_name)
     VALUES ($1, $2, 'new', $3, $4, $5, $6)
     RETURNING ${RETURNING}`,
    [input.id, input.kind, input.message, input.route, input.personId, input.personName],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('feedback insert returned no row');
  }
  return mapFeedback(row);
}

export async function listUserFeedback(
  db: Db,
  filter: { kind?: FeedbackKind | null; status?: FeedbackStatus | null } = {},
): Promise<UserFeedback[]> {
  const rows = await db.query<FeedbackSqlRow>(
    `SELECT ${RETURNING}
     FROM user_feedback
     WHERE ($1::text IS NULL OR kind = $1)
       AND ($2::text IS NULL OR status = $2)
     ORDER BY created_at DESC
     LIMIT 500`,
    [filter.kind ?? null, filter.status ?? null],
  );
  return rows.map(mapFeedback);
}

export async function getUserFeedback(db: Db, id: string): Promise<UserFeedback | null> {
  const rows = await db.query<FeedbackSqlRow>(
    `SELECT ${RETURNING} FROM user_feedback WHERE id = $1`,
    [id],
  );
  return rows[0] ? mapFeedback(rows[0]) : null;
}

export async function updateUserFeedbackStatus(
  db: Db,
  id: string,
  status: FeedbackStatus,
): Promise<UserFeedback | null> {
  const rows = await db.query<FeedbackSqlRow>(
    `UPDATE user_feedback
     SET status = $2, updated_at = now()
     WHERE id = $1
     RETURNING ${RETURNING}`,
    [id, status],
  );
  return rows[0] ? mapFeedback(rows[0]) : null;
}
