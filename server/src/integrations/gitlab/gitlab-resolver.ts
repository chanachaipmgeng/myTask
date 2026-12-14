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

export async function resolveGitLabConnection(
  db: Db,
  config: AppConfig,
): Promise<{
  client: GitLabClient;
  projectIds: string[];
  baseUrl: string;
} | null> {
  const connection = await getConnection(db, 'gitlab');
  const stored = parseGitLabBaseUrl(connection?.base_url ?? '');
  const { baseUrl, projectIds, token } = pickGitLabSettings(config.gitlab, {
    ...stored,
    token: connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev),
  });
  if (!baseUrl || !token) {
    return null;
  }
  return {
    client: new GitLabClient(baseUrl, token),
    projectIds,
    baseUrl,
  };
}
