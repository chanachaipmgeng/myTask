import { TtlCache } from '../../common/ttl-cache';
import { AppConfig } from '../../config';
import { connectionToken, getConnection } from '../../data/settings.repo';
import { Db } from '../../db/db.service';
import { GitLabClient, GitLabUserEvent } from './gitlab.client';

/** One entry per person per window (team-time week / heatmap), ~200 people → room for several windows. */
export const gitlabEventsCache = new TtlCache<GitLabUserEvent[]>(60_000, 2_000);

export function encodeGitLabBaseUrl(baseUrl: string, projectIds: readonly string[]): string {
  if (projectIds.length === 0) {
    return baseUrl;
  }
  return `${baseUrl}#projects=${projectIds.join(',')}`;
}

export function parseGitLabBaseUrl(stored: string): { baseUrl: string; projectIds: string[] } {
  const [baseUrl = '', hash = ''] = stored.split('#projects=');
  const projectIds = hash
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return { baseUrl: baseUrl.trim(), projectIds };
}

const TOKEN_CHECK_TTL_MS = 10 * 60_000;

/** Last saved-token check, in memory only; a different token or URL is checked again. */
let lastTokenCheck: {
  baseUrl: string;
  token: string;
  expiresAt: number;
  rejected: Promise<boolean>;
} | null = null;

/** Test hook: forget the last saved-token check. */
export function clearGitLabTokenChecks(): void {
  lastTokenCheck = null;
}

/**
 * True only when GitLab answers 401 for this token (revoked, expired or wrong).
 * Network errors and other statuses count as usable, so an outage does not switch tokens.
 */
export async function gitlabTokenRejected(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`${baseUrl}/api/v4/personal_access_tokens/self`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
      headers: { Accept: 'application/json', 'PRIVATE-TOKEN': token },
    });
    return res.status === 401;
  } catch {
    return false;
  }
}

/**
 * Saved settings from /integrations win over .env: an admin who saves a new token there must not
 * keep getting the old (maybe revoked) GITLAB_API_TOKEN. .env fills in whatever was not saved.
 */
export function pickGitLabSettings(
  env: { url: string; apiToken: string; projectIds: readonly string[] },
  saved: { baseUrl: string; projectIds: readonly string[]; token: string | null },
): { baseUrl: string; projectIds: string[]; token: string; tokenSource: 'saved' | 'env' | 'none' } {
  const savedToken = (saved.token ?? '').trim();
  const envToken = env.apiToken.trim();
  return {
    baseUrl: (saved.baseUrl.trim() || env.url).replace(/\/+$/, ''),
    projectIds: [...(saved.projectIds.length > 0 ? saved.projectIds : env.projectIds)],
    token: savedToken || envToken,
    tokenSource: savedToken ? 'saved' : envToken ? 'env' : 'none',
  };
}

/**
 * The saved token, unless GitLab rejects it (401) and .env has a different token: then .env.
 * The check runs at most once per 10 minutes for the current saved token, and only when there is a .env token to fall back to.
 */
export async function usableGitLabToken(
  baseUrl: string,
  token: string,
  tokenSource: 'saved' | 'env' | 'none',
  envToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const fallback = envToken.trim();
  if (tokenSource !== 'saved' || !fallback || fallback === token) return token;
  const now = Date.now();
  if (!lastTokenCheck || lastTokenCheck.baseUrl !== baseUrl || lastTokenCheck.token !== token || lastTokenCheck.expiresAt <= now) {
    lastTokenCheck = { baseUrl, token, expiresAt: now + TOKEN_CHECK_TTL_MS, rejected: gitlabTokenRejected(baseUrl, token, fetchImpl) };
  }
  return (await lastTokenCheck.rejected) ? fallback : token;
}

export async function resolveGitLabConnection(
  db: Db,
  config: AppConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  client: GitLabClient;
  projectIds: string[];
  baseUrl: string;
} | null> {
  const connection = await getConnection(db, 'gitlab');
  const stored = parseGitLabBaseUrl(connection?.base_url ?? '');
  const picked = pickGitLabSettings(config.gitlab, {
    ...stored,
    token: connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev),
  });
  const { baseUrl, projectIds } = picked;
  if (!baseUrl || !picked.token) {
    return null;
  }
  const token = await usableGitLabToken(baseUrl, picked.token, picked.tokenSource, config.gitlab.apiToken, fetchImpl);
  return {
    client: new GitLabClient(baseUrl, token),
    projectIds,
    baseUrl,
  };
}
