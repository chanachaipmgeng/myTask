/**
 * GitLab username health check (admin tool in /integrations → GitLab).
 *
 * Many `people.gitlab_username` values are e-mail addresses or names that do not exist on
 * GitLab. Each one costs 1–2 GitLab calls whenever /mygit or /team/time looks it up, so the
 * admin checks them here and either applies the suggested username or clears the bad value.
 */

export type GitLabUsernameStatus = 'ok' | 'not-found' | 'empty' | 'error';

export type GitLabUsernameSuggestionSource = 'local-part' | 'search-email' | 'search-name';

export interface GitLabUsernameCheckRow {
  personId: string;
  nickname: string;
  fullName: string;
  /** Value stored today (null when not set). */
  username: string | null;
  status: GitLabUsernameStatus;
  /** A GitLab username that exists and is not used by anyone else. */
  suggestion?: string | null;
  suggestionSource?: GitLabUsernameSuggestionSource | null;
  /** Error text when status = 'error' (GitLab unreachable etc.). */
  message?: string;
}

export interface GitLabUsernameCheckCounts {
  total: number;
  ok: number;
  notFound: number;
  empty: number;
  error: number;
  withSuggestion: number;
}

export interface GitLabUsernameCheckResult {
  ok: boolean;
  message?: string;
  checkedAt: string;
  counts: GitLabUsernameCheckCounts;
  rows: GitLabUsernameCheckRow[];
}

export interface GitLabUsernameFixItem {
  personId: string;
  /** New username, or null to clear the stored value. */
  username: string | null;
}

export interface GitLabUsernameFixRejection {
  personId: string;
  username: string | null;
  reason: string;
}

export interface GitLabUsernameFixChange {
  personId: string;
  from: string | null;
  to: string | null;
}

export interface GitLabUsernameFixResult {
  ok: boolean;
  message?: string;
  /** Rows actually written (0 when anything was rejected — the batch is all-or-nothing). */
  changed: number;
  changes: GitLabUsernameFixChange[];
  rejected: GitLabUsernameFixRejection[];
}

/** GitLab usernames: letters, digits, `_`, `.`, `-`; must not start with `-`. */
const GITLAB_USERNAME_RE = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,254}$/;

export function isPlausibleGitLabUsername(value: string): boolean {
  return GITLAB_USERNAME_RE.test(value) && !value.endsWith('.') && !/\.(git|atom)$/i.test(value);
}

/**
 * The username hidden inside an e-mail / domain-style value, or null when there is nothing to try:
 * - `aimjit.k@myhr.co.th` → `aimjit.k`
 * - `@aimjit` (mention style) → `aimjit`
 * - `MYHR\aimjit` → `aimjit`
 * - `https://gitlab.example.com/aimjit` → `aimjit`
 */
export function gitlabUsernameCandidate(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  let candidate: string | null = null;
  const url = /^https?:\/\/[^/]+\/(.+)$/i.exec(value);
  if (url) {
    const segments = url[1]!.split(/[/?#]/).filter((s) => s.length > 0);
    candidate = segments[0] ?? null;
  } else if (value.includes('\\')) {
    candidate = value.slice(value.lastIndexOf('\\') + 1);
  } else if (value.startsWith('@') && !value.slice(1).includes('@')) {
    candidate = value.slice(1);
  } else if (value.includes('@')) {
    candidate = value.slice(0, value.indexOf('@'));
  }
  candidate = candidate?.trim() ?? null;
  if (!candidate || candidate.toLowerCase() === value.toLowerCase()) return null;
  return isPlausibleGitLabUsername(candidate) ? candidate : null;
}

export function looksLikeEmailOrDomain(raw: string | null | undefined): boolean {
  return gitlabUsernameCandidate(raw) !== null || (raw ?? '').includes('@');
}

/** What the people pages show about a person's GitLab (mygitplus) link. */
export type GitLabLinkStatus = 'ok' | 'not-found' | 'empty' | 'unchecked';

/**
 * Status for display: the last check only counts while the person still has the username
 * that was checked; a changed username shows as "unchecked" until the next check.
 */
export function gitlabLinkStatus(
  currentUsername: string | null | undefined,
  last: { username: string; status: 'ok' | 'not-found' } | null | undefined,
): GitLabLinkStatus {
  const current = (currentUsername ?? '').trim().toLowerCase();
  if (!current) return 'empty';
  if (!last || last.username.trim().toLowerCase() !== current) return 'unchecked';
  return last.status;
}

export interface GitLabLinkStatusItem {
  personId: string;
  username: string | null;
  status: GitLabLinkStatus;
  checkedAt: string | null;
}

/**
 * Keeps merge requests that someone in `usernames` wrote or reviews. Used to narrow the MR
 * review queue to one team; usernames are compared case-insensitively.
 */
export function mrsInvolving<T extends { author: string; reviewers: readonly string[] }>(
  items: readonly T[],
  usernames: Iterable<string>,
): T[] {
  const set = new Set([...usernames].map((u) => u.trim().toLowerCase()).filter(Boolean));
  return items.filter(
    (mr) =>
      set.has(mr.author.trim().toLowerCase()) || mr.reviewers.some((r) => set.has(r.trim().toLowerCase())),
  );
}
