import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Walks up from `start` until it finds `name`. Used for .env and migrations. */
export function findUp(name: string, start = __dirname): string | null {
  let dir = resolve(start);
  for (;;) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

let loaded = false;

/** Loads server/.env first, then the repo .env. Existing process env wins. */
export function loadEnv(): void {
  if (loaded) {
    return;
  }
  loaded = true;
  const serverPkg = findUp('package.json');
  const serverDir = serverPkg ? dirname(serverPkg) : process.cwd();
  for (const file of [join(serverDir, '.env'), join(serverDir, '..', '.env')]) {
    if (existsSync(file)) {
      process.loadEnvFile(file);
    }
  }
}

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonNegativeInt(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function trimSlash(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

/**
 * What this process does.
 * - `all`: HTTP API and scheduled jobs (dev / single instance).
 * - `api`: HTTP API only; scale this one out.
 * - `worker`: scheduled jobs only, no HTTP (run one, or more — jobs take advisory locks).
 */
export type AppRole = 'all' | 'api' | 'worker';

export function parseAppRole(value: string | undefined): AppRole {
  const role = (value ?? '').trim().toLowerCase();
  if (role === '' || role === 'all') return 'all';
  if (role === 'api' || role === 'worker') return role;
  throw new Error(`APP_ROLE must be all, api or worker (got "${value}")`);
}

/** True when this process should run crons and other background jobs. */
export function jobsEnabled(config: Pick<AppConfig, 'appRole'>): boolean {
  return config.appRole !== 'api';
}

export interface AppConfig {
  production: boolean;
  /** Which copy of the system this is (uat, prd, …). Shown on screen unless it is the real one. */
  appEnv: string;
  /** Release tag of the running image. */
  appVersion: string;
  appRole: AppRole;
  /** Apply pending migrations when the process starts. Off in production: run migrate-cli instead. */
  runMigrationsOnBoot: boolean;
  /** Connection used for migrations (schema owner). Falls back to DATABASE_URL. */
  databaseMigrationUrl: string;
  /** Shared rate-limit store. Empty = in-memory per instance. */
  redisUrl: string;
  /** Bearer token for GET /metrics (Prometheus). Required in production; open in dev when empty. */
  metricsToken: string;
  /** Teams alerts when scheduled jobs fail (default on when a Teams webhook is configured). */
  opsAlerts: boolean;
  /** Rubric edits need a second admin's approval (maker-checker). Default: on in production. */
  rubricRequireApproval: boolean;
  port: number;
  /** Bind address. Use 0.0.0.0 inside Docker so other containers can reach the API. */
  host: string;
  databaseUrl: string;
  dbPoolMax: number;
  /** pg `ssl` option: false, or TLS settings (see readDbSsl). */
  dbSsl: DbSslConfig;
  /** Public URL of the web app, used for the sign-in redirects. */
  appUrl: string;
  corsOrigins: string[];
  allowedIntegrationHosts: string[];
  sessionDays: number;
  devLogin: boolean;
  /** UAT only: people sign in with their user name and this shared password. Empty = off. */
  testLoginPassword: string;
  tokenEncKey: string;
  tokenEncKeyPrev: string[];
  geminiApiKey: string;
  /**
   * Shared ai-core-service gateway base. Cutover on when API key is set and a
   * gateway URL resolves from AI_CORE_URL or AI_CORE_MGMT_URL (explicit wins).
   */
  aiCoreUrl: string;
  /** Optional mgmt BFF (:8093). Empty AI_CORE_URL → `{mgmt}/v1/core/gateway`. */
  aiCoreMgmtUrl: string;
  aiCoreApiKey: string;
  gitlab: {
    url: string;
    apiToken: string;
    webhookSecret: string;
    projectIds: string[];
    /** Cron that refreshes stored GitLab user events (Git activity). Empty disables it. */
    eventsCron: string;
  };
  openproject: {
    url: string;
    token: string;
    writeback: boolean;
    /** Cron for scheduled sync. Empty disables it. */
    cron: string;
    /**
     * Team staging: `all` = เปิดสมาชิก/ใบงานทุกทีม (ค่าเริ่ม), `rd` = POC เฉพาะแผนก R&D
     * Env: OPENPROJECT_TEAM_STAGING=rd|all
     */
    teamStaging: 'rd' | 'all';
    /** Per-request timeout (ms). Env: OPENPROJECT_TIMEOUT_MS (default 15000) */
    timeoutMs: number;
    /** Timeout for one sync page (ms). Env: OPENPROJECT_PAGE_TIMEOUT_MS (default 45000) */
    pageTimeoutMs: number;
    /** Extra retries for a sync page on timeout/5xx. Env: OPENPROJECT_PAGE_RETRIES (default 6) */
    pageRetries: number;
  };
  teams: {
    webhookUrl: string;
    defaultChannel: string;
  };
  /** HRPlus (company HR system): public-holiday calendar sync. */
  hrplus: {
    url: string;
    /** Bearer token for the HRPlus API. Empty disables sync. */
    token: string;
    /** Cron for the scheduled holiday sync. Empty disables it. */
    holidayCron: string;
    /** Cron for the scheduled leave sync of /admin/data-integration sources. Empty disables it. */
    leaveCron: string;
  };
  /** Corporate SSO via OpenID Connect (Microsoft Entra ID or any OIDC issuer). */
  oidc: {
    enabled: boolean;
    issuerUrl: string;
    clientId: string;
    clientSecret: string;
    scopes: string;
    callbackUrl: string;
    displayName: string;
    bootstrapAdminEmails: string[];
    allowedEmailDomains: string[];
  };
  /** PDPA controls for personal data that leaves the system. */
  privacy: {
    /** Replace people's names/emails with aliases before any LLM call. */
    aiMaskPersonalData: boolean;
    /** Allow direct calls to the public Gemini API (outside the org gateway). */
    aiAllowExternalProvider: boolean;
    /** Retention in days; 0 disables purge for that dataset. */
    retentionDays: {
      audit: number;
      scoreHistory: number;
      syncRuns: number;
      feedback: number;
    };
  };
}

export const INSECURE_DEV_TOKEN_ENC_KEY = 'dev-only-insecure-key-change-me-please';

/**
 * Secrets that may also be given as `<NAME>_FILE` (Docker/Kubernetes secrets, Vault Agent,
 * Azure Key Vault CSI driver). The file wins over the plain variable. Enterprise P2 #14.
 */
export const SECRET_ENV_NAMES = [
  'TOKEN_ENC_KEY',
  'TOKEN_ENC_KEY_PREV',
  'DATABASE_URL',
  'DATABASE_MIGRATION_URL',
  'REDIS_URL',
  'OIDC_CLIENT_SECRET',
  'GITLAB_API_TOKEN',
  'GITLAB_WEBHOOK_SECRET',
  'OPENPROJECT_API_TOKEN',
  'TEAMS_WEBHOOK_URL',
  'GEMINI_API_KEY',
  'AI_CORE_API_KEY',
  'METRICS_TOKEN',
  'HRPLUS_TOKEN',
  'AUTH_TEST_PASSWORD',
] as const;

/** Returns a copy of `env` with every `<SECRET>_FILE` read into `<SECRET>`. Fails fast on unreadable files. */
export function resolveSecretFiles(
  env: NodeJS.ProcessEnv,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of SECRET_ENV_NAMES) {
    const path = (env[`${name}_FILE`] ?? '').trim();
    if (!path) continue;
    try {
      out[name] = read(path).replace(/\r?\n$/, '');
    } catch (error) {
      throw new Error(`${name}_FILE (${path}) could not be read: ${error instanceof Error ? error.message : error}`);
    }
  }
  return out;
}

export type DbSslConfig = false | { rejectUnauthorized: boolean; ca?: string };

/**
 * DATABASE_SSL=true turns TLS on. Certificates are verified by default in production
 * (DATABASE_SSL_REJECT_UNAUTHORIZED=false opts out); DATABASE_SSL_CA_FILE adds a private CA.
 */
export function readDbSsl(
  env: NodeJS.ProcessEnv,
  production: boolean,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): DbSslConfig {
  if (!bool(env['DATABASE_SSL'], false)) return false;
  const caPath = (env['DATABASE_SSL_CA_FILE'] ?? '').trim();
  const ca = caPath ? read(caPath) : undefined;
  const rejectUnauthorized = bool(env['DATABASE_SSL_REJECT_UNAUTHORIZED'], production || Boolean(ca));
  return { rejectUnauthorized, ...(ca ? { ca } : {}) };
}

export function readConfig(rawEnv: NodeJS.ProcessEnv = process.env): AppConfig {
  const env = resolveSecretFiles(rawEnv);
  const production = env['NODE_ENV'] === 'production';
  const tokenEncKey = (env['TOKEN_ENC_KEY'] ?? '').trim();
  if (production && (tokenEncKey.length < 32 || tokenEncKey === INSECURE_DEV_TOKEN_ENC_KEY)) {
    throw new Error(
      'TOKEN_ENC_KEY must be set to a unique secret (32+ chars, not the dev placeholder) in production',
    );
  }
  const databaseUrl = env['DATABASE_URL'] ?? 'postgres://manday:manday@localhost:5433/manday';
  return {
    production,
    appEnv: (env['APP_ENV'] ?? '').trim().toLowerCase(),
    appVersion: (env['APP_VERSION'] ?? '').trim(),
    appRole: parseAppRole(env['APP_ROLE']),
    runMigrationsOnBoot: bool(env['RUN_MIGRATIONS_ON_BOOT'], !production),
    databaseMigrationUrl: (env['DATABASE_MIGRATION_URL'] ?? '').trim() || databaseUrl,
    redisUrl: (env['REDIS_URL'] ?? '').trim(),
    metricsToken: (env['METRICS_TOKEN'] ?? '').trim(),
    opsAlerts: bool(env['OPS_ALERTS'], true),
    rubricRequireApproval: bool(env['RUBRIC_REQUIRE_APPROVAL'], production),
    port: Number(env['PORT'] ?? 3000),
    host: (env['HOST'] ?? '127.0.0.1').trim() || '127.0.0.1',
    databaseUrl,
    dbPoolMax: Math.min(100, Math.max(2, Number(env['DB_POOL_MAX'] ?? 15) || 15)),
    dbSsl: readDbSsl(env, production),
    appUrl: trimSlash(env['APP_URL'] ?? 'http://127.0.0.1:4200'),
    corsOrigins: list(env['CORS_ORIGINS']).map(trimSlash),
    allowedIntegrationHosts: list(env['ALLOWED_INTEGRATION_HOSTS']).map((h) => h.toLowerCase()),
    sessionDays: Number(env['SESSION_DAYS'] ?? 7),
    devLogin: !production && bool(env['AUTH_DEV_LOGIN'], false),
    testLoginPassword: readTestLoginPassword(env),
    tokenEncKey: tokenEncKey || INSECURE_DEV_TOKEN_ENC_KEY,
    tokenEncKeyPrev: list(env['TOKEN_ENC_KEY_PREV']),
    geminiApiKey: (env['GEMINI_API_KEY'] ?? '').trim(),
    aiCoreUrl: trimSlash(env['AI_CORE_URL'] ?? ''),
    aiCoreMgmtUrl: trimSlash(env['AI_CORE_MGMT_URL'] ?? ''),
    aiCoreApiKey: (env['AI_CORE_API_KEY'] ?? '').trim(),
    gitlab: {
      url: trimSlash(env['GITLAB_URL'] ?? ''),
      apiToken: (env['GITLAB_API_TOKEN'] ?? '').trim(),
      webhookSecret: (env['GITLAB_WEBHOOK_SECRET'] ?? '').trim(),
      projectIds: list(env['GITLAB_PROJECT_IDS']),
      eventsCron: (env['GITLAB_EVENTS_SYNC_CRON'] ?? '*/30 * * * *').trim(),
    },
    openproject: {
      url: trimSlash(env['OPENPROJECT_URL'] ?? ''),
      token: env['OPENPROJECT_API_TOKEN'] ?? '',
      writeback: bool(env['OPENPROJECT_WRITEBACK'], false),
      cron: env['OPENPROJECT_SYNC_CRON'] ?? '*/15 * * * *',
      teamStaging: (env['OPENPROJECT_TEAM_STAGING'] ?? 'all').trim().toLowerCase() === 'rd' ? 'rd' : 'all',
      timeoutMs: positiveInt(env['OPENPROJECT_TIMEOUT_MS'], 15_000),
      pageTimeoutMs: positiveInt(env['OPENPROJECT_PAGE_TIMEOUT_MS'], 45_000),
      pageRetries: nonNegativeInt(env['OPENPROJECT_PAGE_RETRIES'], 6),
    },
    hrplus: {
      url: trimSlash(env['HRPLUS_URL'] ?? 'https://hrplus.myhr.co.th') || 'https://hrplus.myhr.co.th',
      token: (env['HRPLUS_TOKEN'] ?? '').trim(),
      holidayCron: (env['HRPLUS_HOLIDAY_SYNC_CRON'] ?? '0 4 1 * *').trim(),
      leaveCron: (env['HRPLUS_LEAVE_SYNC_CRON'] ?? '30 5 * * *').trim(),
    },
    teams: {
      webhookUrl: (env['TEAMS_WEBHOOK_URL'] ?? '').trim(),
      defaultChannel: (env['TEAMS_DEFAULT_CHANNEL'] ?? 'dev-alerts').trim() || 'dev-alerts',
    },
    oidc: readOidc(env),
    privacy: {
      aiMaskPersonalData: bool(env['AI_MASK_PERSONAL_DATA'], true),
      // Production keeps personal data inside the org gateway (ai-core) unless explicitly allowed.
      aiAllowExternalProvider: bool(env['AI_ALLOW_EXTERNAL_PROVIDER'], !production),
      retentionDays: {
        audit: days(env['RETENTION_AUDIT_DAYS'], 1825),
        scoreHistory: days(env['RETENTION_SCORE_HISTORY_DAYS'], 1825),
        syncRuns: days(env['RETENTION_SYNC_RUNS_DAYS'], 180),
        feedback: days(env['RETENTION_FEEDBACK_DAYS'], 730),
      },
    },
  };
}

function days(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && (value ?? '').trim() !== '' ? Math.floor(n) : fallback;
}

/**
 * A way into UAT while Microsoft sign-in is not set up for its address. It opens every account to
 * whoever knows the password, so any other copy (PRD above all) ignores the setting.
 */
function readTestLoginPassword(env: NodeJS.ProcessEnv): string {
  const password = (env['AUTH_TEST_PASSWORD'] ?? '').trim();
  if (!password || (env['APP_ENV'] ?? '').trim().toLowerCase() !== 'uat') return '';
  if (password.length < 12) throw new Error('AUTH_TEST_PASSWORD must be at least 12 characters');
  return password;
}

function readOidc(env: NodeJS.ProcessEnv): AppConfig['oidc'] {
  const issuerUrl = trimSlash(env['OIDC_ISSUER_URL'] ?? '');
  const clientId = (env['OIDC_CLIENT_ID'] ?? '').trim();
  const clientSecret = (env['OIDC_CLIENT_SECRET'] ?? '').trim();
  return {
    enabled: Boolean(issuerUrl && clientId && clientSecret),
    issuerUrl,
    clientId,
    clientSecret,
    scopes: (env['OIDC_SCOPES'] ?? 'openid profile email').trim() || 'openid profile email',
    callbackUrl: trimSlash(env['OIDC_CALLBACK_URL'] ?? ''),
    displayName: (env['OIDC_DISPLAY_NAME'] ?? '').trim() || 'บัญชีองค์กร (Microsoft)',
    bootstrapAdminEmails: list(env['OIDC_BOOTSTRAP_ADMIN_EMAILS']).map((e) => e.toLowerCase()),
    allowedEmailDomains: list(env['OIDC_ALLOWED_EMAIL_DOMAINS']).map((d) => d.toLowerCase().replace(/^@/, '')),
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
