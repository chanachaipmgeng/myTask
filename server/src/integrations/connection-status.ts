import {
  ConnectionCredentialStatus,
  IntegrationStatusSummary,
  connectionCredentialStatus,
} from '../../../shared/domain/integration-status';
import type { AppConfig } from '../config';
import { connectionToken, getConnection } from '../data/settings.repo';
import type { Queryable } from '../db/db.service';
import { parseGitLabBaseUrl, pickGitLabSettings } from './gitlab/gitlab-resolver';

/**
 * One reading of "is this connection usable" per integration, shared by the admin detail
 * endpoints and the all-roles summary, so a page never says "connected" while another says
 * "not configured". A saved secret only counts when it decrypts with the current keys.
 */
export async function readOpenProjectStatus(db: Queryable, config: AppConfig) {
  const connection = await getConnection(db, 'openproject');
  const envConfigured = Boolean(config.openproject.url && config.openproject.token);
  const credentials = connectionCredentialStatus({
    url: config.openproject.url || connection?.base_url || '',
    envSecret: config.openproject.token,
    savedSecret: connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev),
    hasSavedSecret: Boolean(connection?.token_enc),
  });
  return {
    connection,
    ...credentials,
    enabled: envConfigured || Boolean(connection?.enabled),
    baseUrl: config.openproject.url || connection?.base_url || '',
  };
}

export async function readGitLabStatus(db: Queryable, config: AppConfig) {
  const connection = await getConnection(db, 'gitlab');
  const stored = parseGitLabBaseUrl(connection?.base_url ?? '');
  const savedToken = connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev);
  const picked = pickGitLabSettings(config.gitlab, { ...stored, token: savedToken ? 'saved' : null });
  const credentials = connectionCredentialStatus({
    url: picked.baseUrl,
    envSecret: config.gitlab.apiToken,
    savedSecret: savedToken,
    hasSavedSecret: Boolean(connection?.token_enc),
  });
  return {
    connection,
    ...credentials,
    // Sync needs at least one project, so "configured" keeps that requirement.
    configured: credentials.configured && picked.projectIds.length > 0,
    enabled: Boolean(config.gitlab.apiToken || connection?.enabled),
    baseUrl: picked.baseUrl,
    projectIds: picked.projectIds,
    tokenSource: picked.tokenSource,
  };
}

export async function readTeamsStatus(
  db: Queryable,
  config: AppConfig,
): Promise<ConnectionCredentialStatus & { connection: Awaited<ReturnType<typeof getConnection>>; enabled: boolean }> {
  const connection = await getConnection(db, 'teams');
  const credentials = connectionCredentialStatus({
    url: 'webhook',
    envSecret: config.teams.webhookUrl,
    savedSecret: connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev),
    hasSavedSecret: Boolean(connection?.token_enc),
  });
  return {
    connection,
    ...credentials,
    enabled: Boolean(config.teams.webhookUrl || connection?.enabled),
  };
}

/** Secret-free summary every signed-in role may read. */
export async function readIntegrationStatusSummary(db: Queryable, config: AppConfig): Promise<IntegrationStatusSummary> {
  const [openproject, gitlab, teams] = await Promise.all([
    readOpenProjectStatus(db, config),
    readGitLabStatus(db, config),
    readTeamsStatus(db, config),
  ]);
  return {
    openproject: {
      configured: openproject.configured,
      enabled: openproject.enabled,
      writeback: config.openproject.writeback,
    },
    gitlab: { configured: gitlab.configured, enabled: gitlab.enabled },
    teams: { configured: teams.configured, enabled: teams.enabled },
  };
}
