/**
 * External HR data sources an admin configures on /admin/data-integration: an endpoint template
 * plus an API token (stored encrypted on the server, never sent back to the browser).
 */

export const DATA_SOURCE_KINDS = ['holidays', 'leaves'] as const;
export type DataSourceKind = (typeof DATA_SOURCE_KINDS)[number];

export const DATA_SOURCE_KIND_LABEL: Record<DataSourceKind, string> = {
  holidays: 'วันหยุดบริษัท',
  leaves: 'วันลาพนักงาน',
};

/** Placeholders an endpoint template may use. */
export const ENDPOINT_PLACEHOLDERS = ['{start}', '{end}', '{page}', '{size}'] as const;

export interface DataSourcePreset {
  kind: DataSourceKind;
  name: string;
  endpointUrl: string;
  hint: string;
}

export const DATA_SOURCE_PRESETS: readonly DataSourcePreset[] = [
  {
    kind: 'holidays',
    name: 'HRPlus · วันหยุดบริษัท',
    endpointUrl: 'https://hrplus.myhr.co.th/plus/employee/public-holiday?start={start}&end={end}',
    hint: 'คืนรายการ [{ dateId, tdesc, edesc }]',
  },
  {
    kind: 'leaves',
    name: 'HRPlus · วันลา',
    endpointUrl: 'https://hrplus.myhr.co.th/plus/absent/start/{start}/end/{end}?page={page}&size={size}',
    hint: 'คืนหน้าแบบ { content: [{ absentid, employeeId, type_absent, start_date, end_date, leave_day }] }',
  },
];

export interface DataSourceView {
  id: string;
  kind: DataSourceKind;
  name: string;
  endpointUrl: string;
  /** True when a token is stored. The token itself is never returned. */
  hasToken: boolean;
  enabled: boolean;
  autoSync: boolean;
  lastSyncAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastMessage: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface DataSourceInput {
  kind: DataSourceKind;
  name: string;
  endpointUrl: string;
  /** New token. Empty/undefined keeps the stored one. */
  token?: string;
  /** Removes the stored token. */
  clearToken?: boolean;
  enabled: boolean;
  autoSync: boolean;
}

/** Result of a leave sync. */
export interface LeaveSyncResult {
  range: { start: string; end: string };
  /** Leave records returned by the source. */
  fetched: number;
  pages: number;
  /** Records stored for people we can match (by HR employee id). */
  employees: number;
  unmatchedEmployees: number;
  /** Per-day leave rows written to the leave calendar. */
  leaveDays: number;
  removed: number;
  /** Days kept because someone edited them by hand. */
  keptManual: number;
}

/** First page / sample check, without personal data. */
export interface DataSourceTestResult {
  ok: boolean;
  status: number | null;
  records: number;
  totalRecords: number | null;
  employees: number | null;
  message: string;
}

export interface HrEmployeeMapping {
  employeeId: string;
  personId: string | null;
  personName: string | null;
  records: number;
  lastDate: string | null;
}

export function isDataSourceKind(value: unknown): value is DataSourceKind {
  return typeof value === 'string' && (DATA_SOURCE_KINDS as readonly string[]).includes(value);
}

/** Fills {start} {end} {page} {size} in an endpoint template (values URL-encoded). */
export function fillEndpoint(
  template: string,
  values: { start: string; end: string; page?: number; size?: number },
): string {
  const map: Record<string, string> = {
    '{start}': values.start,
    '{end}': values.end,
    '{page}': String(values.page ?? 0),
    '{size}': String(values.size ?? 100),
  };
  return template.replace(/\{(start|end|page|size)\}/g, (m) => encodeURIComponent(map[m] ?? ''));
}

/** Null when the template is acceptable, else a Thai error message. */
export function endpointProblem(template: string): string | null {
  const value = template.trim();
  if (!value) return 'ต้องระบุ endpoint';
  if (value.length > 1000) return 'endpoint ยาวเกินไป';
  let url: URL;
  try {
    url = new URL(fillEndpoint(value, { start: '2026-01-01', end: '2026-01-31' }));
  } catch {
    return 'endpoint ไม่ใช่ URL ที่ถูกต้อง';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'endpoint ต้องขึ้นต้นด้วย https:// หรือ http://';
  if (url.username || url.password) return 'อย่าใส่รหัสผ่านใน URL ให้ใส่ในช่อง API token';
  if (!value.includes('{start}') || !value.includes('{end}')) return 'endpoint ต้องมี {start} และ {end} สำหรับช่วงวันที่';
  return null;
}

/** "my-source" style id from a name; falls back to the kind. */
export function dataSourceSlug(name: string, kind: DataSourceKind): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || kind;
}
