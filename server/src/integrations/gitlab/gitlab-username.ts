import {
  GitLabUsernameCheckResult,
  GitLabUsernameCheckRow,
  GitLabUsernameFixChange,
  GitLabUsernameFixItem,
  GitLabUsernameFixRejection,
  GitLabUsernameFixResult,
  GitLabUsernameSuggestionSource,
  gitlabUsernameCandidate,
  isPlausibleGitLabUsername,
} from '../../../../shared/domain/gitlab-username';
import { mapPool } from '../../common/ttl-cache';
import type { GitLabUserSummary } from './gitlab.client';

/** The slice of GitLabClient this tool needs (stubbed in tests). */
export interface GitLabUserLookup {
  resolveUserId(user: string): Promise<number | null>;
  searchUsers(term: string): Promise<GitLabUserSummary[]>;
  forgetUsers(usernames: readonly (string | null | undefined)[]): void;
}

export interface GitLabUsernamePerson {
  id: string;
  nickname: string;
  fullName?: string | null;
  email?: string | null;
  gitlabUsername?: string | null;
  /** Inactive people do not block a username (fix check). */
  active?: boolean | null;
}

/** Few parallel lookups so the check never floods GitLab (≈200 people). */
export const GITLAB_USERNAME_CHECK_CONCURRENCY = 4;
/** Upper bound on rows in one fix call. */
export const GITLAB_USERNAME_FIX_MAX = 500;

function clean(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The single active GitLab user a search returns, preferring an exact username / e-mail hit.
 * Returns null when there are zero or several plausible matches.
 */
function singleMatch(users: readonly GitLabUserSummary[], exact: string): GitLabUserSummary | null {
  const active = users.filter((u) => !u.state || u.state === 'active');
  const lower = exact.toLowerCase();
  const exactHits = active.filter(
    (u) =>
      u.username.toLowerCase() === lower ||
      [u.email, u.public_email, u.commit_email].some((e) => clean(e).toLowerCase() === lower),
  );
  if (exactHits.length === 1) return exactHits[0]!;
  if (exactHits.length > 1) return null;
  return active.length === 1 ? active[0]! : null;
}

async function suggestFor(
  person: GitLabUsernamePerson,
  username: string,
  gitlab: GitLabUserLookup,
  isTaken: (candidate: string) => boolean,
): Promise<{ suggestion: string; source: GitLabUsernameSuggestionSource } | null> {
  const candidate = gitlabUsernameCandidate(username);
  if (!candidate) return null;
  const accept = (name: string | null | undefined) =>
    Boolean(name) && isPlausibleGitLabUsername(name!) && !isTaken(name!);

  if (accept(candidate) && (await gitlab.resolveUserId(candidate)) != null) {
    return { suggestion: candidate, source: 'local-part' };
  }
  // Search by the stored e-mail, then by the person's e-mail on file, then by full name.
  const emailTerms = [username.includes('@') ? username : '', clean(person.email)].filter(
    (t, i, all) => t.includes('@') && all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i,
  );
  for (const term of emailTerms) {
    const hit = singleMatch(await gitlab.searchUsers(term), term);
    if (hit && accept(hit.username)) return { suggestion: hit.username, source: 'search-email' };
  }
  const name = clean(person.fullName);
  if (name.length >= 3) {
    const hit = singleMatch(await gitlab.searchUsers(name), candidate);
    if (hit && accept(hit.username)) return { suggestion: hit.username, source: 'search-name' };
  }
  return null;
}

/**
 * Resolve every person's stored GitLab username (through the shared id/miss cache) and, for
 * e-mail / domain-style values that do not exist, suggest a real GitLab username nobody else uses.
 */
export async function checkGitLabUsernames(
  people: readonly GitLabUsernamePerson[],
  gitlab: GitLabUserLookup,
  concurrency = GITLAB_USERNAME_CHECK_CONCURRENCY,
): Promise<GitLabUsernameCheckResult> {
  const usedBy = new Map<string, string>();
  for (const p of people) {
    const u = clean(p.gitlabUsername).toLowerCase();
    if (u && !usedBy.has(u)) usedBy.set(u, p.id);
  }

  const rows = await mapPool(people, concurrency, async (person): Promise<GitLabUsernameCheckRow> => {
    const username = clean(person.gitlabUsername);
    const base = {
      personId: person.id,
      nickname: person.nickname,
      fullName: clean(person.fullName),
      username: username || null,
    };
    if (!username) return { ...base, status: 'empty' };
    try {
      if ((await gitlab.resolveUserId(username)) != null) return { ...base, status: 'ok' };
      const isTaken = (candidate: string) => {
        const owner = usedBy.get(candidate.toLowerCase());
        return owner !== undefined && owner !== person.id;
      };
      const hit = await suggestFor(person, username, gitlab, isTaken);
      return {
        ...base,
        status: 'not-found',
        suggestion: hit?.suggestion ?? null,
        suggestionSource: hit?.source ?? null,
      };
    } catch (err) {
      return { ...base, status: 'error', message: errorText(err) };
    }
  });

  // Two people must not both be offered the same username.
  const offered = new Map<string, number>();
  for (const r of rows) {
    if (r.suggestion) offered.set(r.suggestion.toLowerCase(), (offered.get(r.suggestion.toLowerCase()) ?? 0) + 1);
  }
  for (const r of rows) {
    if (r.suggestion && (offered.get(r.suggestion.toLowerCase()) ?? 0) > 1) {
      r.suggestion = null;
      r.suggestionSource = null;
    }
  }

  const counts = {
    total: rows.length,
    ok: rows.filter((r) => r.status === 'ok').length,
    notFound: rows.filter((r) => r.status === 'not-found').length,
    empty: rows.filter((r) => r.status === 'empty').length,
    error: rows.filter((r) => r.status === 'error').length,
    withSuggestion: rows.filter((r) => r.status === 'not-found' && r.suggestion).length,
  };
  return {
    ok: counts.error === 0,
    ...(counts.error > 0 ? { message: `ตรวจไม่สำเร็จ ${counts.error} คน (ติดต่อ GitLab ไม่ได้)` } : {}),
    checkedAt: new Date().toISOString(),
    counts,
    rows,
  };
}

/** Persistence + audit for the fix (the controller wires it to Postgres). */
export interface GitLabUsernameFixStore {
  /** Every person (active or not) — used for lookup and the "already used" check. */
  listPeople(): Promise<GitLabUsernamePerson[]>;
  /** Write all changes atomically. */
  saveUsernames(changes: readonly GitLabUsernameFixChange[]): Promise<void>;
  audit(actorId: string | null, action: string, target: string | null, detail: unknown): Promise<void>;
}

export const GITLAB_USERNAME_FIX_AUDIT_ACTION = 'person.gitlab_username_fix';

/**
 * Set (suggested) or clear GitLab usernames. All-or-nothing: if any row is invalid — unknown
 * person, malformed / e-mail value, username GitLab does not know, or one already used by
 * someone else — nothing is written and the rejected rows are returned.
 */
export async function applyGitLabUsernameFixes(
  rawItems: unknown,
  gitlab: GitLabUserLookup,
  store: GitLabUsernameFixStore,
  actorId: string | null,
): Promise<GitLabUsernameFixResult> {
  const fail = (message: string, rejected: GitLabUsernameFixRejection[] = []): GitLabUsernameFixResult => ({
    ok: false,
    message,
    changed: 0,
    changes: [],
    rejected,
  });
  if (!Array.isArray(rawItems) || rawItems.length === 0) return fail('ไม่มีรายการให้แก้');
  if (rawItems.length > GITLAB_USERNAME_FIX_MAX) return fail(`แก้ได้ครั้งละไม่เกิน ${GITLAB_USERNAME_FIX_MAX} คน`);

  const items: GitLabUsernameFixItem[] = [];
  const seen = new Set<string>();
  for (const raw of rawItems as Array<Partial<GitLabUsernameFixItem> | null>) {
    const personId = typeof raw?.personId === 'string' ? raw.personId.trim() : '';
    if (!personId) return fail('ทุกแถวต้องมี personId');
    if (seen.has(personId)) return fail(`personId ซ้ำ: ${personId}`);
    seen.add(personId);
    if (raw?.username != null && typeof raw.username !== 'string') return fail(`username ของ ${personId} ต้องเป็นข้อความหรือ null`);
    items.push({ personId, username: clean(raw?.username) || null });
  }

  const people = await store.listPeople();
  const byId = new Map(people.map((p) => [p.id, p]));
  const batchIds = new Set(items.map((i) => i.personId));
  const usedOutside = new Set(
    people
      .filter((p) => !batchIds.has(p.id) && p.active !== false)
      .map((p) => clean(p.gitlabUsername).toLowerCase())
      .filter((u) => u.length > 0),
  );

  const rejected: GitLabUsernameFixRejection[] = [];
  const changes: GitLabUsernameFixChange[] = [];
  const newNames = new Map<string, string>();
  const toValidate: GitLabUsernameFixItem[] = [];

  for (const item of items) {
    const person = byId.get(item.personId);
    if (!person) {
      rejected.push({ ...item, reason: 'ไม่พบบุคคลนี้' });
      continue;
    }
    const from = clean(person.gitlabUsername) || null;
    if (item.username !== null) {
      const lower = item.username.toLowerCase();
      if (!isPlausibleGitLabUsername(item.username)) {
        rejected.push({ ...item, reason: 'ชื่อผู้ใช้ GitLab ไม่ถูกรูปแบบ (ห้ามใช้อีเมล)' });
        continue;
      }
      if (usedOutside.has(lower)) {
        rejected.push({ ...item, reason: 'มีคนอื่นใช้ชื่อนี้อยู่แล้ว' });
        continue;
      }
      const dup = newNames.get(lower);
      if (dup) {
        rejected.push({ ...item, reason: `ซ้ำกับ ${dup} ในรายการเดียวกัน` });
        continue;
      }
      newNames.set(lower, item.personId);
      toValidate.push(item);
    }
    if ((from ?? '') !== (item.username ?? '')) changes.push({ personId: item.personId, from, to: item.username });
  }

  // Re-check against GitLab now (drop any cached miss first so a freshly created account counts).
  gitlab.forgetUsers(toValidate.map((i) => i.username));
  const checks = await mapPool(toValidate, GITLAB_USERNAME_CHECK_CONCURRENCY, async (item) => {
    try {
      return { item, id: await gitlab.resolveUserId(item.username!), error: null as string | null };
    } catch (err) {
      return { item, id: null, error: errorText(err) };
    }
  });
  for (const c of checks) {
    if (c.id == null) {
      rejected.push({
        ...c.item,
        reason: c.error ? `ตรวจกับ GitLab ไม่สำเร็จ: ${c.error}` : 'ไม่พบชื่อผู้ใช้นี้ใน GitLab',
      });
    }
  }

  if (rejected.length > 0) {
    return fail(`ยังไม่ได้บันทึก — มี ${rejected.length} รายการไม่ผ่านการตรวจ`, rejected);
  }
  if (changes.length === 0) {
    return { ok: true, message: 'ไม่มีอะไรเปลี่ยน', changed: 0, changes: [], rejected: [] };
  }

  await store.saveUsernames(changes);
  gitlab.forgetUsers(changes.flatMap((c) => [c.from, c.to]));
  for (const c of changes) {
    await store.audit(actorId, GITLAB_USERNAME_FIX_AUDIT_ACTION, c.personId, {
      from: c.from,
      to: c.to,
      mode: c.to === null ? 'clear' : 'set',
    });
  }
  return {
    ok: true,
    message: `บันทึกแล้ว ${changes.length} คน`,
    changed: changes.length,
    changes,
    rejected: [],
  };
}
