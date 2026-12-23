import { CronTime } from 'cron';

/**
 * How far back an incremental sync re-reads before the previous run started.
 * Covers clock skew between this server and OpenProject in either direction (a Docker host
 * clock was seen 5.5 min slow before it was corrected) and work packages updated while the
 * previous run was listing. The sync skips the ones that are not newer than what is stored.
 */
export const SYNC_OVERLAP_MS = 10 * 60_000;

/** Extra time a scheduled run may be late before the watchdog starts a catch-up run. */
export const SYNC_STALE_GRACE_MS = 2 * 60_000;

const DEFAULT_INTERVAL_MS = 15 * 60_000;

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Lower bound for the next incremental sync: when the last successful run *started*
 * (work packages updated while it ran may have been missed), minus the overlap.
 * Null means a full window.
 */
export function incrementalSince(
  last: { started_at?: Date | string | null; finished_at?: Date | string | null } | null,
  overlapMs = SYNC_OVERLAP_MS,
): Date | null {
  const anchor = toDate(last?.started_at) ?? toDate(last?.finished_at);
  return anchor ? new Date(anchor.getTime() - overlapMs) : null;
}

/** Tickets the last run could not read (its errors start with `WP <id>:`). */
export function failedTickets(last: { errors?: unknown } | null): number[] {
  const errors = Array.isArray(last?.errors) ? last.errors : [];
  const ids = errors.map((message) => Number(/^WP (\d+):/.exec(String(message))?.[1]));
  return [...new Set(ids.filter((id) => id > 0))];
}

/**
 * Upper bound for the `updatedAt` filter. OpenProject stamps updates with its own clock,
 * so bounding by this server's "now" drops anything stamped ahead of it when our clock is
 * slow; a day ahead keeps the filter valid without excluding fresh updates.
 */
export function updatedWindowEnd(now: Date): string {
  return new Date(now.getTime() + 86_400_000).toISOString();
}

/** Time between two consecutive runs of a cron expression (falls back to 15 minutes). */
export function cronIntervalMs(expr: string): number {
  try {
    const next = new CronTime(expr).sendAt(2);
    const [a, b] = next.map((d) => d.toMillis());
    if (typeof a === 'number' && typeof b === 'number' && b > a) {
      return b - a;
    }
  } catch {
    // invalid expressions are reported where the job is registered
  }
  return DEFAULT_INTERVAL_MS;
}

/** True when no successful sync started within one cron interval plus grace. */
export function isSyncStale(
  lastStartedAt: Date | string | null | undefined,
  now: Date,
  intervalMs: number,
  graceMs = SYNC_STALE_GRACE_MS,
): boolean {
  const started = toDate(lastStartedAt);
  if (!started) {
    return true;
  }
  return now.getTime() - started.getTime() > intervalMs + graceMs;
}
