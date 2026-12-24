import {
  DEFAULT_ON_TIME_TARGET_PCT,
  DEFAULT_TRACK_WEIGHTS,
  FOCUS_HOURS_PER_MD,
  WEEKLY_QUOTA,
  normalizeOnTimeTargetPct,
} from '../../../shared/domain/scoring';
import { normalizeGitRepoRoles } from '../../../shared/domain/git-repo-mapping';
import { DEFAULT_DIGEST_HOUR, normalizeDigestHour } from '../../../shared/domain/teams-digest';
import {
  defaultCycleSettings,
  normalizeCycleSettings,
} from '../../../shared/domain/scorecard-cycle';
import { DEFAULT_OPENPROJECT_MAPPING, validateMapping } from '../integrations/openproject/openproject.mapper';
import { normalizeDepartmentTrackOverrides } from '../../../shared/domain/op-team-staging';
import type { Db, Queryable } from '../db/db.service';
import { AlertRulesSetting, AppSettings, ConnectionRow, OpenProjectCatalogEntry } from './types';
import { decryptSecret, encryptSecret } from '../common/crypto';

const SETTINGS_KEY = 'app';

const DEFAULT_ALERTS: AlertRulesSetting = {
  deadline: true,
  overrun: true,
  overrunLimit: 1.5,
  policyAlert: true,
  policyBreach: true,
  digestEnabled: false,
  digestHour: DEFAULT_DIGEST_HOUR,
  digestWeekdaysOnly: true,
  notifyDisputes: true,
  notifyRubricChanges: true,
  notifyQaBounce: true,
  onTimeTargetPct: DEFAULT_ON_TIME_TARGET_PCT,
};

/** Fills fields added later; policy switches follow `deadline` in settings saved before they existed. */
export function mergeAlertRules(raw: Partial<AlertRulesSetting> | null | undefined): AlertRulesSetting {
  const r = raw && typeof raw === 'object' ? raw : {};
  const deadline = typeof r.deadline === 'boolean' ? r.deadline : DEFAULT_ALERTS.deadline;
  return {
    ...DEFAULT_ALERTS,
    ...r,
    deadline,
    policyAlert: typeof r.policyAlert === 'boolean' ? r.policyAlert : deadline,
    policyBreach: typeof r.policyBreach === 'boolean' ? r.policyBreach : deadline,
    digestEnabled: r.digestEnabled === true,
    digestHour: normalizeDigestHour(r.digestHour),
    digestWeekdaysOnly: r.digestWeekdaysOnly !== false,
    notifyDisputes: r.notifyDisputes !== false,
    notifyRubricChanges: r.notifyRubricChanges !== false,
    notifyQaBounce: r.notifyQaBounce !== false,
    onTimeTargetPct: normalizeOnTimeTargetPct(r.onTimeTargetPct),
  };
}

export function defaultSettings(): AppSettings {
  return {
    weeklyQuotas: { ...WEEKLY_QUOTA },
    trackWeights: {
      implement: { ...DEFAULT_TRACK_WEIGHTS.implement },
      research: { ...DEFAULT_TRACK_WEIGHTS.research },
    },
    alertRules: { ...DEFAULT_ALERTS },
    levelOverrides: {},
    departmentTrackOverrides: {},
    hoursPerMd: FOCUS_HOURS_PER_MD,
    openprojectMapping: {
      ...DEFAULT_OPENPROJECT_MAPPING,
      customFields: { ...DEFAULT_OPENPROJECT_MAPPING.customFields },
      autoSla: {
        ...DEFAULT_OPENPROJECT_MAPPING.autoSla,
        daysByType: { ...DEFAULT_OPENPROJECT_MAPPING.autoSla.daysByType },
        duePriorityChain: [...DEFAULT_OPENPROJECT_MAPPING.autoSla.duePriorityChain],
        priorityTypeRules: [...(DEFAULT_OPENPROJECT_MAPPING.autoSla.priorityTypeRules ?? [])],
      },
    },
    openprojectProjectCatalog: [],
    openprojectTypeCatalog: [],
    openprojectStatusCatalog: [],
    openprojectCustomFieldCatalog: [],
    openprojectEnumerationCatalog: [],
    openprojectGroupCatalog: [],
    openprojectRosterGroupIds: [],
    scorecardCycles: defaultCycleSettings(),
    accessFromMyProject: false,
  };
}

/** Names and identifiers of the projects turned off in the catalogue; their tickets are left out of lists. */
export function inactiveProjectKeys(catalog: readonly OpenProjectCatalogEntry[] | null | undefined): string[] {
  return (catalog ?? [])
    .filter((p) => p.active === false)
    .flatMap((p) => [p.name, p.identifier])
    .map((s) => (s ?? '').trim())
    .filter(Boolean);
}

export async function getSettings(db: Queryable): Promise<AppSettings> {
  const rows = await db.query<{ value: AppSettings | string }>('SELECT value FROM settings WHERE key = $1', [
    SETTINGS_KEY,
  ]);
  if (!rows[0]) {
    return defaultSettings();
  }
  const raw = typeof rows[0].value === 'string' ? (JSON.parse(rows[0].value) as Partial<AppSettings>) : rows[0].value;
  return mergeSettings(raw);
}

export async function saveSettings(db: Queryable, settings: AppSettings, updatedBy: string | null): Promise<AppSettings> {
  const merged = mergeSettings(settings);
  await db.query(
    `INSERT INTO settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(merged), updatedBy],
  );
  return merged;
}

export async function updateSettingsTransactional(
  db: Db,
  mutator: (current: AppSettings) => AppSettings | Promise<AppSettings>,
  updatedBy: string | null,
): Promise<AppSettings> {
  return db.tx(async (tx) => {
    const rows = await tx.query<{ value: AppSettings | string }>(
      'SELECT value FROM settings WHERE key = $1 FOR UPDATE',
      [SETTINGS_KEY],
    );
    const current = rows[0]
      ? mergeSettings(
          typeof rows[0].value === 'string'
            ? (JSON.parse(rows[0].value) as Partial<AppSettings>)
            : rows[0].value,
        )
      : defaultSettings();
    const next = await mutator(current);
    return saveSettings(tx, next, updatedBy);
  });
}

export function mergeSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') {
    return base;
  }
  const mappingCheck = validateMapping(raw.openprojectMapping ?? base.openprojectMapping);
  return {
    weeklyQuotas: { ...base.weeklyQuotas, ...(raw.weeklyQuotas ?? {}) },
    trackWeights: {
      implement: { ...base.trackWeights.implement, ...(raw.trackWeights?.implement ?? {}) },
      research: { ...base.trackWeights.research, ...(raw.trackWeights?.research ?? {}) },
    },
    alertRules: mergeAlertRules(raw.alertRules),
    levelOverrides: { ...(raw.levelOverrides ?? {}) },
    departmentTrackOverrides: normalizeDepartmentTrackOverrides(raw.departmentTrackOverrides),
    hoursPerMd:
      typeof raw.hoursPerMd === 'number' && raw.hoursPerMd > 0 && raw.hoursPerMd <= 24
        ? raw.hoursPerMd
        : base.hoursPerMd,
    openprojectMapping: mappingCheck.mapping ?? base.openprojectMapping,
    openprojectProjectCatalog: Array.isArray(raw.openprojectProjectCatalog)
      ? raw.openprojectProjectCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { identifier?: unknown }).identifier === 'string',
          )
          .map((row) => {
            const r = row as {
              id?: number;
              identifier: string;
              name?: string;
              active?: boolean;
              assignedTeamIds?: unknown;
              gitRepoIds?: unknown;
              gitRepoNames?: unknown;
              gitRepoRoles?: unknown;
            };
            const gitRepoIds = Array.isArray(r.gitRepoIds) ? (r.gitRepoIds as unknown[]).map(String) : [];
            return {
              id: typeof r.id === 'number' ? r.id : 0,
              identifier: r.identifier,
              name: r.name ?? r.identifier,
              active: r.active !== false,
              assignedTeamIds: Array.isArray(r.assignedTeamIds)
                ? (r.assignedTeamIds as unknown[]).map(String)
                : [],
              gitRepoIds,
              gitRepoNames: Array.isArray(r.gitRepoNames)
                ? (r.gitRepoNames as unknown[]).map(String)
                : [],
              gitRepoRoles: normalizeGitRepoRoles(r.gitRepoRoles, gitRepoIds),
            };
          })
      : base.openprojectProjectCatalog,
    openprojectTypeCatalog: Array.isArray(raw.openprojectTypeCatalog)
      ? raw.openprojectTypeCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { name?: unknown }).name === 'string',
          )
          .map((row) => {
            const r = row as { id?: number; name: string; color?: string; isMilestone?: boolean };
            return {
              id: typeof r.id === 'number' ? r.id : 0,
              name: r.name.trim(),
              ...(r.color ? { color: String(r.color) } : {}),
              isMilestone: Boolean(r.isMilestone),
            };
          })
          .filter((r) => r.name.length > 0)
      : base.openprojectTypeCatalog,
    openprojectStatusCatalog: Array.isArray(raw.openprojectStatusCatalog)
      ? raw.openprojectStatusCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { name?: unknown }).name === 'string',
          )
          .map((row) => {
            const r = row as { id?: number; name: string; isClosed?: boolean; color?: string };
            return {
              id: typeof r.id === 'number' ? r.id : 0,
              name: r.name.trim(),
              isClosed: Boolean(r.isClosed),
              ...(r.color ? { color: String(r.color) } : {}),
            };
          })
          .filter((r) => r.name.length > 0)
      : base.openprojectStatusCatalog,
    openprojectCustomFieldCatalog: Array.isArray(raw.openprojectCustomFieldCatalog)
      ? raw.openprojectCustomFieldCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { key?: unknown }).key === 'string',
          )
          .map((row) => {
            const r = row as {
              key: string;
              name?: string;
              type?: string;
              sampleWpType?: string;
              options?: { id?: number; name: string }[];
            };
            return {
              key: r.key.trim(),
              name: (r.name ?? r.key).trim(),
              type: String(r.type ?? 'String'),
              ...(r.sampleWpType ? { sampleWpType: String(r.sampleWpType) } : {}),
              ...(Array.isArray(r.options)
                ? {
                    options: r.options
                      .filter((o) => o && typeof o.name === 'string' && o.name.trim())
                      .map((o) => ({
                        ...(typeof o.id === 'number' ? { id: o.id } : {}),
                        name: o.name.trim(),
                      })),
                  }
                : {}),
            };
          })
          .filter((r) => /^customField\d+$/.test(r.key))
      : base.openprojectCustomFieldCatalog,
    openprojectEnumerationCatalog: Array.isArray(raw.openprojectEnumerationCatalog)
      ? raw.openprojectEnumerationCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { name?: unknown }).name === 'string',
          )
          .map((row) => {
            const r = row as {
              id?: number;
              name: string;
              type?: string;
              active?: boolean;
              color?: string;
            };
            return {
              id: typeof r.id === 'number' ? r.id : 0,
              name: r.name.trim(),
              type: String(r.type ?? 'Enumeration'),
              active: r.active !== false,
              ...(r.color ? { color: String(r.color) } : {}),
            };
          })
          .filter((r) => r.name.length > 0)
      : base.openprojectEnumerationCatalog,
    openprojectGroupCatalog: Array.isArray(raw.openprojectGroupCatalog)
      ? raw.openprojectGroupCatalog
          .filter(
            (row) =>
              row &&
              typeof row === 'object' &&
              typeof (row as { id?: unknown }).id === 'number',
          )
          .map((row) => {
            const r = row as { id: number; name?: string; memberCount?: number };
            return {
              id: r.id,
              name: String(r.name ?? `Group ${r.id}`).trim(),
              ...(typeof r.memberCount === 'number' ? { memberCount: r.memberCount } : {}),
            };
          })
      : base.openprojectGroupCatalog,
    openprojectRosterGroupIds: Array.isArray(raw.openprojectRosterGroupIds)
      ? [
          ...new Set(
            raw.openprojectRosterGroupIds
              .map((v) => Number(v))
              .filter((n) => Number.isFinite(n) && n > 0)
              .map((n) => Math.floor(n)),
          ),
        ]
      : base.openprojectRosterGroupIds,
    scorecardCycles: (() => {
      const normalized = normalizeCycleSettings(
        (raw as { scorecardCycles?: Parameters<typeof normalizeCycleSettings>[0] }).scorecardCycles,
      );
      return normalized.cycles.length > 0 ? normalized : base.scorecardCycles;
    })(),
    accessFromMyProject: raw.accessFromMyProject === true,
  };
}

export async function getConnection(db: Queryable, id: string): Promise<ConnectionRow | null> {
  const rows = await db.query<ConnectionRow>('SELECT * FROM connections WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function upsertConnection(
  db: Queryable,
  input: {
    id: string;
    baseUrl: string;
    token: string | null;
    enabled: boolean;
    updatedBy: string | null;
    encKey: string;
  },
): Promise<void> {
  const existing = await getConnection(db, input.id);
  const tokenEnc =
    input.token === null || input.token === ''
      ? (existing?.token_enc ?? null)
      : encryptSecret(input.token, input.encKey);
  await db.query(
    `INSERT INTO connections (id, base_url, token_enc, enabled, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (id) DO UPDATE SET
       base_url = EXCLUDED.base_url,
       token_enc = EXCLUDED.token_enc,
       enabled = EXCLUDED.enabled,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [input.id, input.baseUrl, tokenEnc, input.enabled, input.updatedBy],
  );
}

export function connectionToken(
  row: ConnectionRow | null,
  encKey: string,
  prevKeys: readonly string[] = [],
): string {
  if (!row?.token_enc) {
    return '';
  }
  try {
    return decryptSecret(row.token_enc, encKey, prevKeys);
  } catch {
    return '';
  }
}
