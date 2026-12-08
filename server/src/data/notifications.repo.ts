import type { AppNotification, NotificationKind } from '../../../shared/domain/notifications';
import type { Queryable } from '../db/db.service';

export interface NewNotification {
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string | null;
  ticketId?: string | null;
  /** Skips a recipient who already has a notification with this key. */
  dedupeKey?: string | null;
  createdBy?: string | null;
}

/** Inserts one row per recipient; returns how many were new. */
export async function insertNotifications(db: Queryable, recipients: readonly string[], n: NewNotification): Promise<number> {
  const unique = [...new Set(recipients.map((r) => r.trim()).filter(Boolean))];
  if (unique.length === 0) return 0;
  const rows = await db.query<{ id: string }>(
    `INSERT INTO notifications (recipient_id, kind, title, body, link, ticket_id, dedupe_key, created_by)
     SELECT r, $2, $3, $4, $5, $6, $7, $8 FROM unnest($1::text[]) AS r
      WHERE EXISTS (SELECT 1 FROM people p WHERE p.id = r)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      unique,
      n.kind,
      n.title.slice(0, 300),
      (n.body ?? '').slice(0, 2000),
      n.link ?? null,
      n.ticketId ?? null,
      n.dedupeKey ?? null,
      n.createdBy ?? null,
    ],
  );
  return rows.length;
}

export async function listNotifications(db: Queryable, personId: string, limit = 50): Promise<{ items: AppNotification[]; unread: number }> {
  const [rows, counts] = await Promise.all([
    db.query<{
      id: string; kind: NotificationKind; title: string; body: string; link: string | null;
      ticket_id: string | null; created_at: Date; read_at: Date | null;
    }>(
      `SELECT id, kind, title, body, link, ticket_id, created_at, read_at FROM notifications
        WHERE recipient_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
      [personId, Math.max(1, Math.min(200, limit))],
    ),
    db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM notifications WHERE recipient_id = $1 AND read_at IS NULL',
      [personId],
    ),
  ]);
  return {
    unread: counts[0]?.n ?? 0,
    items: rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      title: r.title,
      body: r.body,
      link: r.link,
      ticketId: r.ticket_id,
      createdAt: new Date(r.created_at).toISOString(),
      readAt: r.read_at ? new Date(r.read_at).toISOString() : null,
    })),
  };
}

/** ids empty = all of mine. Only the recipient's own rows are touched. */
export async function markNotificationsRead(db: Queryable, personId: string, ids: readonly number[] | 'all'): Promise<number> {
  const rows =
    ids === 'all'
      ? await db.query<{ id: string }>(
          'UPDATE notifications SET read_at = now() WHERE recipient_id = $1 AND read_at IS NULL RETURNING id',
          [personId],
        )
      : await db.query<{ id: string }>(
          `UPDATE notifications SET read_at = now()
            WHERE recipient_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[]) RETURNING id`,
          [personId, ids.filter((id) => Number.isInteger(id) && id > 0)],
        );
  return rows.length;
}

export async function listAlertReads(db: Queryable, personId: string): Promise<string[]> {
  const rows = await db.query<{ alert_key: string }>('SELECT alert_key FROM alert_reads WHERE person_id = $1', [personId]);
  return rows.map((r) => r.alert_key);
}

export const ALERT_KEY_PATTERN = /^[A-Za-z0-9._-]{1,80}:(deadline|overrun|policy-alert|policy-breach)$/;

export async function markAlertsRead(db: Queryable, personId: string, keys: readonly string[]): Promise<number> {
  const clean = [...new Set(keys.filter((k) => typeof k === 'string' && ALERT_KEY_PATTERN.test(k)))].slice(0, 20_000);
  if (clean.length === 0) return 0;
  const rows = await db.query<{ alert_key: string }>(
    `INSERT INTO alert_reads (person_id, alert_key) SELECT $1, k FROM unnest($2::text[]) AS k
     ON CONFLICT DO NOTHING RETURNING alert_key`,
    [personId, clean],
  );
  return rows.length;
}
