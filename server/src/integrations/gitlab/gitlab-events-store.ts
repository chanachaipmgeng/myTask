import { Logger } from '@nestjs/common';
import { gitActivityWindow } from '../../../../shared/domain/gitlab-activity';
import { Db } from '../../db/db.service';
import { GitLabClient, GitLabUserEvent } from './gitlab.client';

/** A stored copy older than this is still served, and refreshed in the background. */
export const GIT_EVENTS_STALE_MS = 15 * 60_000;
/** Widest window kept per person (the heatmap allows up to 98 days). */
export const STORE_SPAN_DAYS = 98;
/** Most events one refresh pulls (GitLab sends newest first, so a cap cuts the oldest days). */
const EVENTS_PAGE_SIZE = 100;
const EVENTS_MAX_PAGES = 100;
/** Smallest cap a stored copy was ever fetched with (older copies stopped at 50 pages). */
const EVENTS_CAP_FLOOR = 5_000;

/**
 * When a copy looks cut off by the cap (that many events, and none reaching back to the window
 * start): the oldest day it still holds; days before it may be missing.
 */
export function gitEventsHistoryFrom(events: readonly GitLabUserEvent[], after: string): string | undefined {
  if (events.length < EVENTS_CAP_FLOOR) return undefined;
  let oldest = '';
  for (const event of events) {
    const day = (event.created_at ?? '').slice(0, 10);
    if (day && (!oldest || day < oldest)) oldest = day;
  }
  return oldest && oldest > after ? oldest : undefined;
}

const log = new Logger('GitLabEventsStore');
const refreshing = new Map<string, Promise<GitLabUserEvent[]>>();

export interface StoredGitEventsRow {
  username: string;
  after: string;
  before: string;
  events: GitLabUserEvent[];
  fetchedAt: string;
}

export interface GitEventsWindow {
  after: string;
  before: string;
}

function isoDate(raw: unknown): string {
  return raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw ?? '').slice(0, 10);
}

function keyOf(username: string): string {
  return username.trim().toLowerCase();
}

/** Stored rows for these usernames (lower-cased keys). */
export async function loadStoredGitEvents(
  db: Db,
  usernames: readonly string[],
): Promise<Map<string, StoredGitEventsRow>> {
  const keys = [...new Set(usernames.map(keyOf).filter(Boolean))];
  const out = new Map<string, StoredGitEventsRow>();
  if (!keys.length) return out;
  const rows = await db.query<{
    username: string;
    after_date: Date | string;
    before_date: Date | string;
    events: GitLabUserEvent[];
    fetched_at: Date | string;
  }>(
    'SELECT username, after_date, before_date, events, fetched_at FROM gitlab_user_events WHERE username = ANY($1)',
    [keys],
  );
  for (const row of rows) {
    out.set(row.username, {
      username: row.username,
      after: isoDate(row.after_date),
      before: isoDate(row.before_date),
      events: Array.isArray(row.events) ? row.events : [],
      fetchedAt: row.fetched_at instanceof Date ? row.fetched_at.toISOString() : String(row.fetched_at),
    });
  }
  return out;
}

/** Fetch the stored window (at least the widest heatmap span) from GitLab and save it. One call per user at a time. */
export function refreshGitEvents(
  db: Db,
  client: GitLabClient,
  username: string,
  window?: GitEventsWindow,
): Promise<GitLabUserEvent[]> {
  const key = keyOf(username);
  const pending = refreshing.get(key);
  if (pending) return pending;
  const wide = gitActivityWindow(STORE_SPAN_DAYS);
  const after = window && window.after < wide.after ? window.after : wide.after;
  const before = window && window.before > wide.before ? window.before : wide.before;
  const task = (async () => {
    const events = await client.getUserEvents(username.trim(), {
      after,
      before,
      perPage: EVENTS_PAGE_SIZE,
      maxPages: EVENTS_MAX_PAGES,
    });
    await db.query(
      `INSERT INTO gitlab_user_events (username, after_date, before_date, events, fetched_at)
       VALUES ($1, $2, $3, $4::jsonb, now())
       ON CONFLICT (username) DO UPDATE
         SET after_date = EXCLUDED.after_date, before_date = EXCLUDED.before_date,
             events = EXCLUDED.events, fetched_at = EXCLUDED.fetched_at`,
      [key, after, before, JSON.stringify(events)],
    );
    return events;
  })().finally(() => refreshing.delete(key));
  refreshing.set(key, task);
  return task;
}

/**
 * Events for one person in (after, before): the stored copy when it covers the window
 * (refreshed in the background once stale or a day behind), otherwise fetched now.
 */
export async function gitEventsFromStore(
  db: Db,
  client: GitLabClient,
  username: string,
  window: GitEventsWindow,
  stored: StoredGitEventsRow | undefined,
  opts: { force?: boolean; staleMs?: number } = {},
): Promise<{ events: GitLabUserEvent[]; fetchedAt: string; stale: boolean; historyFrom?: string }> {
  const covers = stored && stored.after <= window.after;
  if (stored && covers && !opts.force) {
    const age = Date.now() - new Date(stored.fetchedAt).getTime();
    const stale = age > (opts.staleMs ?? GIT_EVENTS_STALE_MS) || stored.before < window.before;
    if (stale) {
      void refreshGitEvents(db, client, username, window).catch((err) =>
        log.warn(`refresh ${username} failed: ${err instanceof Error ? err.message : err}`),
      );
    }
    const events = stored.events.filter((event) => {
      const day = (event.created_at ?? '').slice(0, 10);
      return day > window.after && day < window.before;
    });
    return { events, fetchedAt: stored.fetchedAt, stale, historyFrom: gitEventsHistoryFrom(stored.events, stored.after) };
  }
  const events = await refreshGitEvents(db, client, username, window);
  const inWindow = events.filter((event) => {
    const day = (event.created_at ?? '').slice(0, 10);
    return day > window.after && day < window.before;
  });
  return { events: inWindow, fetchedAt: new Date().toISOString(), stale: false, historyFrom: gitEventsHistoryFrom(events, window.after) };
}
