import { extractTicketIdFromText } from './gitlab-mr';
import { parseTicketIdFromBranch } from './git-branch';
import { todayInBangkok } from './workflow';

/** Normalized kinds for Person WS / drawer activity feed. */
export type GitActivityKind =
  | 'pushed'
  | 'pushed_tag'
  | 'deleted_branch'
  | 'opened_mr'
  | 'accepted_mr'
  | 'closed_mr'
  | 'commented'
  | 'other';

/** Raw-ish GitLab Events API shape (subset used for mapping). */
export interface GitLabActivityEventRaw {
  id?: number;
  action_name?: string | null;
  target_type?: string | null;
  target_title?: string | null;
  target_iid?: number | null;
  created_at?: string | null;
  push_data?: {
    commit_count?: number;
    action?: string;
    ref_type?: string;
    ref?: string;
    commit_title?: string;
    commit_from?: string;
    commit_to?: string;
  } | null;
  project?: {
    id?: number;
    name?: string;
    path_with_namespace?: string;
    web_url?: string;
  } | null;
  author?: { id?: number; username?: string; name?: string } | null;
  note?: { body?: string } | null;
}

export interface GitActivityRow {
  id: string;
  kind: GitActivityKind;
  createdAt: string;
  projectName: string;
  projectPath: string;
  projectWebUrl: string;
  /** Branch, tag, or MR title */
  targetLabel: string;
  /** e.g. commit title or MR title */
  detail: string;
  commitCount: number;
  mrIid: number | null;
  ticketId: string;
  /** Absolute or relative GitLab URL when known */
  webUrl: string;
  authorUsername: string;
}

export interface ContributionDay {
  date: string;
  count: number;
}

const KIND_LABEL_TH: Record<GitActivityKind, string> = {
  pushed: 'Push ไปยัง branch',
  pushed_tag: 'Push แท็ก',
  deleted_branch: 'ลบ branch',
  opened_mr: 'เปิด Merge Request',
  accepted_mr: 'Accept Merge Request',
  closed_mr: 'ปิด Merge Request',
  commented: 'คอมเมนต์',
  other: 'กิจกรรม',
};

export function gitActivityKindLabel(kind: GitActivityKind): string {
  return KIND_LABEL_TH[kind] ?? KIND_LABEL_TH.other;
}

export function resolveTicketIdFromGitText(...parts: Array<string | null | undefined>): string {
  for (const part of parts) {
    const scored = extractTicketIdFromText(part);
    if (scored) {
      // Branch names like OP-72417-ess → open drawer with OP-72417 (opId)
      const opOnly = /^OP-(\d+)/i.exec(scored);
      if (opOnly?.[1]) return `OP-${opOnly[1]}`;
      return scored;
    }
  }
  for (const part of parts) {
    const numeric = parseTicketIdFromBranch(part ?? '');
    // Ignore short fragments (e.g. -07, -097) and bare calendar years (e.g. -2026-)
    if (numeric && numeric.length >= 4 && !/^20[2-3]\d$/.test(numeric)) {
      return `OP-${numeric}`;
    }
  }
  return '';
}

export function mapGitLabActivityKind(raw: GitLabActivityEventRaw): GitActivityKind {
  const action = (raw.action_name ?? '').trim().toLowerCase();
  const targetType = (raw.target_type ?? '').trim().toLowerCase();
  const refType = (raw.push_data?.ref_type ?? '').trim().toLowerCase();
  const pushAction = (raw.push_data?.action ?? '').trim().toLowerCase();

  if (action.includes('deleted') || pushAction === 'removed') {
    return 'deleted_branch';
  }
  if (action.includes('pushed') || pushAction === 'pushed' || pushAction === 'created') {
    if (refType === 'tag') return 'pushed_tag';
    return 'pushed';
  }
  if (targetType === 'mergerequest' || targetType === 'merge_request') {
    if (action.includes('accepted') || action.includes('approved') || action === 'merged') {
      return 'accepted_mr';
    }
    if (action.includes('opened') || action === 'opened') return 'opened_mr';
    if (action.includes('closed')) return 'closed_mr';
    if (action.includes('commented')) return 'commented';
  }
  if (action.includes('commented')) return 'commented';
  return 'other';
}

/**
 * Whether an event counts as Git activity on the heatmap (push, MR, comment). Branch and tag
 * deletions do not: a branch clean-up can delete thousands at once and drown the real work.
 */
export function isGitContribution(row: Pick<GitActivityRow, 'kind'>): boolean {
  return row.kind !== 'deleted_branch';
}

export function mapGitLabActivityEvent(raw: GitLabActivityEventRaw): GitActivityRow | null {
  const createdAt = (raw.created_at ?? '').trim();
  if (!createdAt) return null;

  const kind = mapGitLabActivityKind(raw);
  const ref = (raw.push_data?.ref ?? '').trim();
  const targetTitle = (raw.target_title ?? '').trim();
  const commitTitle = (raw.push_data?.commit_title ?? '').trim();
  const noteBody = (raw.note?.body ?? '').trim();
  const projectName = (raw.project?.name ?? '').trim() || 'โปรเจกต์';
  const projectPath = (raw.project?.path_with_namespace ?? '').trim();
  const projectWebUrl = (raw.project?.web_url ?? '').trim();
  const mrIid = typeof raw.target_iid === 'number' ? raw.target_iid : null;

  const targetLabel =
    kind === 'opened_mr' || kind === 'accepted_mr' || kind === 'closed_mr' || kind === 'commented'
      ? targetTitle || (mrIid != null ? `!${mrIid}` : 'Merge Request')
      : ref || targetTitle || '—';

  const detail = commitTitle || targetTitle || noteBody.slice(0, 160) || gitActivityKindLabel(kind);

  const ticketId = resolveTicketIdFromGitText(targetTitle, ref, commitTitle, noteBody, projectPath);

  let webUrl = '';
  if (projectWebUrl && mrIid != null && (kind === 'opened_mr' || kind === 'accepted_mr' || kind === 'closed_mr' || kind === 'commented')) {
    webUrl = `${projectWebUrl.replace(/\/+$/, '')}/-/merge_requests/${mrIid}`;
  } else if (projectWebUrl && ref && (kind === 'pushed' || kind === 'pushed_tag' || kind === 'deleted_branch')) {
    const encoded = encodeURIComponent(ref);
    webUrl =
      kind === 'pushed_tag'
        ? `${projectWebUrl.replace(/\/+$/, '')}/-/tags/${encoded}`
        : `${projectWebUrl.replace(/\/+$/, '')}/-/tree/${encoded}`;
  } else if (projectWebUrl) {
    webUrl = projectWebUrl;
  }

  const id =
    raw.id != null
      ? `ev-${raw.id}`
      : `ev-${createdAt}-${kind}-${ref || mrIid || targetTitle}`.slice(0, 120);

  return {
    id,
    kind,
    createdAt,
    projectName,
    projectPath,
    projectWebUrl,
    targetLabel,
    detail,
    commitCount: typeof raw.push_data?.commit_count === 'number' ? raw.push_data.commit_count : 0,
    mrIid,
    ticketId,
    webUrl,
    authorUsername: (raw.author?.username ?? '').trim().toLowerCase(),
  };
}

export function mapGitLabActivityEvents(raws: readonly GitLabActivityEventRaw[]): GitActivityRow[] {
  const rows: GitActivityRow[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const row = mapGitLabActivityEvent(raw);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

/** Keep events that mention the scorecard ticket id or OP-{opId}. */
export function filterGitActivityForTicket(
  rows: readonly GitActivityRow[],
  ticketId: string,
  opId?: number | null,
): GitActivityRow[] {
  const id = (ticketId ?? '').trim().toUpperCase();
  const opKey = typeof opId === 'number' && opId > 0 ? `OP-${opId}` : '';
  if (!id && !opKey) return [];
  return rows.filter((row) => {
    const tid = (row.ticketId ?? '').toUpperCase();
    if (!tid) {
      const hay = `${row.targetLabel} ${row.detail}`.toUpperCase();
      if (id && hay.includes(id)) return true;
      if (opKey && hay.includes(opKey)) return true;
      if (opId != null && opId >= 100 && new RegExp(`(?:^|\\D)${opId}(?:$|\\D)`).test(hay)) return true;
      return false;
    }
    if (id && tid === id) return true;
    if (opKey && tid === opKey) return true;
    if (opId != null && tid === String(opId)) return true;
    return false;
  });
}

/** Daily contribution counts for the last `days` calendar days (inclusive of today). */
export function buildContributionDays(
  rows: readonly GitActivityRow[],
  days = 365,
  todayIso?: string,
): ContributionDay[] {
  const today = (todayIso ?? todayInBangkok()).slice(0, 10);
  const end = new Date(`${today}T12:00:00Z`);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));

  const counts = new Map<string, number>();
  for (const row of rows) {
    const d = (row.createdAt ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (d < start.toISOString().slice(0, 10) || d > today) continue;
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }

  const out: ContributionDay[] = [];
  const cursor = new Date(start);
  while (cursor.getTime() <= end.getTime()) {
    const key = cursor.toISOString().slice(0, 10);
    out.push({ date: key, count: counts.get(key) ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

export interface ContributionHeatCell {
  x: string;
  y: string;
  value: number;
}

export interface ContributionHeatmap {
  cells: ContributionHeatCell[];
  xLabels: string[];
  yLabels: string[];
}

/**
 * แมปจำนวนกิจกรรมจริงลง 4 ช่วงของฮีตแมปคะแนน
 * (0 น้อย / 65 ปานกลาง / 80 ค่อนข้างมาก / 100 หนาแน่น) โดยไม่เติมวันที่ที่ไม่มีอยู่
 */
export function activityHeatValue(count: number): number | null {
  if (count <= 0) return null;
  if (count === 1) return 8;
  if (count <= 3) return 65;
  if (count <= 6) return 80;
  return 100;
}

/** จัดปฏิทินกิจกรรม Git เป็นสัปดาห์ (จันทร์–อาทิตย์) สำหรับ Syncfusion heatmap */
export function buildContributionHeatmap(days: readonly ContributionDay[]): ContributionHeatmap {
  const yLabels = [...WEEKDAY_TH];
  if (days.length === 0) return { cells: [], xLabels: [], yLabels };

  const weekOrder: string[] = [];
  const weekLabel = new Map<string, string>();
  const cells: ContributionHeatCell[] = [];

  for (const day of days) {
    const date = new Date(`${day.date}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) continue;
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    const weekStart = new Date(date);
    weekStart.setUTCDate(weekStart.getUTCDate() - mondayOffset);
    const key = weekStart.toISOString().slice(0, 10);
    if (!weekLabel.has(key)) {
      weekLabel.set(key, `${key.slice(8, 10)}/${key.slice(5, 7)}`);
      weekOrder.push(key);
    }
    const value = activityHeatValue(day.count);
    if (value == null) continue;
    cells.push({
      x: weekLabel.get(key) ?? key,
      y: WEEKDAY_TH[mondayOffset],
      value,
    });
  }

  return {
    cells,
    xLabels: weekOrder.map((key) => weekLabel.get(key) ?? key),
    yLabels,
  };
}

/** Intensity 0–4 for GitLab-like contribution cells. */
export function contributionLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

/** Cap team heatmap fetches so one page does not walk the whole company. */
export const GIT_ACTIVITY_PEOPLE_CAP = 40;

const WEEKDAY_TH = ['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'] as const;
const MONTH_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'] as const;

export interface GitActivityWindow {
  /** Inclusive start (YYYY-MM-DD). */
  from: string;
  /** Inclusive end. */
  to: string;
  /** GitLab `after` is exclusive — the day before `from`. */
  after: string;
  /** GitLab `before` is exclusive — the day after `to`. */
  before: string;
  days: number;
}

export interface GitActivitySubject {
  id: string;
  nickname: string;
  teamId: string;
  gitlabUsername: string;
}

export interface GitActivitySeries {
  personId: string;
  nickname: string;
  total: number;
  days: ContributionDay[];
}

export interface GitActivityHeatmapPayload {
  source: 'live' | 'offline';
  configured: boolean;
  message?: string;
  from: string;
  to: string;
  days: number;
  scope: 'self' | 'team';
  unboundCount: number;
  failedCount: number;
  matchedCount: number;
  shownCount: number;
  truncated: boolean;
  series: GitActivitySeries[];
  /** Oldest stored copy shown (ISO) — when the data was last pulled from GitLab. */
  fetchedAt?: string;
  /** Some people's copies were old and are being refreshed in the background. */
  refreshing?: boolean;
  /**
   * GitLab returned as many events as one fetch takes, so older days may be missing: counts
   * before this day (YYYY-MM-DD) are incomplete.
   */
  historyFrom?: string;
}

export interface GitActivityHeatmapCell {
  x: string;
  y: string;
  value: number;
}

export interface GitActivityHeatmapModel {
  xLabels: string[];
  yLabels: string[];
  cells: GitActivityHeatmapCell[];
  total: number;
}

/** Inclusive calendar window, 28–98 days. `todayIso` defaults to Bangkok today. */
export function gitActivityWindow(days = 84, todayIso?: string): GitActivityWindow {
  return gitDayWindow(Math.min(98, Math.max(28, Math.floor(Number(days)) || 84)), todayIso);
}

/** The last `span` days up to and including today; GitLab leaves out the `after` and `before` days themselves. */
export function gitDayWindow(span: number, todayIso?: string): GitActivityWindow {
  const to = (todayIso ?? todayInBangkok()).slice(0, 10);
  const end = new Date(`${to}T12:00:00Z`);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (span - 1));
  const afterDate = new Date(start);
  afterDate.setUTCDate(afterDate.getUTCDate() - 1);
  const beforeDate = new Date(end);
  beforeDate.setUTCDate(beforeDate.getUTCDate() + 1);
  return {
    from: start.toISOString().slice(0, 10),
    to,
    after: afterDate.toISOString().slice(0, 10),
    before: beforeDate.toISOString().slice(0, 10),
    days: span,
  };
}

/**
 * Who may appear on the Git activity heatmap.
 * Members only see themselves (`self`) or their own team (`team`).
 * People outside `visibleIds` are dropped. Missing GitLab usernames are counted, not plotted.
 */
export function selectGitActivitySubjects(args: {
  scope: 'self' | 'team';
  access: string;
  selfId: string;
  selfTeamId: string;
  requestedTeamId: string;
  people: readonly {
    id: string;
    nickname: string;
    teamId: string;
    gitlabUsername?: string | null;
    active?: boolean;
  }[];
  /** `null` means the caller may see every active person (admin / executive). */
  visibleIds: ReadonlySet<string> | null;
}): {
  denied: boolean;
  subjects: GitActivitySubject[];
  unboundCount: number;
  /** Linked people before the cap. */
  matchedCount: number;
  truncated: boolean;
} {
  const requested = args.requestedTeamId.trim();
  const selfTeamId = args.selfTeamId.trim();
  let pool = args.people.filter((person) => person.active !== false);
  if (args.visibleIds) {
    pool = pool.filter((person) => args.visibleIds!.has(person.id) || person.id === args.selfId);
  }
  if (args.scope === 'self') {
    pool = pool.filter((person) => person.id === args.selfId);
  } else if (args.access === 'member') {
    if ((requested && selfTeamId && requested !== selfTeamId) || (requested && !selfTeamId)) {
      return { denied: true, subjects: [], unboundCount: 0, matchedCount: 0, truncated: false };
    }
    pool = selfTeamId
      ? pool.filter((person) => person.teamId === selfTeamId)
      : pool.filter((person) => person.id === args.selfId);
  } else if (requested) {
    pool = pool.filter((person) => person.teamId === requested);
  }

  const unboundCount = pool.filter((person) => !person.gitlabUsername?.trim()).length;
  const linked = pool
    .filter((person) => !!person.gitlabUsername?.trim())
    .map((person) => ({
      id: person.id,
      nickname: person.nickname?.trim() || person.id,
      teamId: person.teamId,
      gitlabUsername: person.gitlabUsername!.trim(),
    }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th') || a.id.localeCompare(b.id));
  const truncated = linked.length > GIT_ACTIVITY_PEOPLE_CAP;
  return {
    denied: false,
    subjects: truncated ? linked.slice(0, GIT_ACTIVITY_PEOPLE_CAP) : linked,
    unboundCount,
    matchedCount: linked.length,
    truncated,
  };
}

function utcNoon(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`);
}

/** Monday (UTC noon) of the week containing `iso`. */
export function mondayOf(iso: string): string {
  const date = utcNoon(iso);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

export function formatThaiDayMonth(iso: string): string {
  const date = utcNoon(iso);
  return `${date.getUTCDate()} ${MONTH_TH[date.getUTCMonth()] ?? ''}`.trim();
}

/** Thai weekday short label (จ … อา) — the self-scope heatmap's y axis. */
export function weekdayLabel(iso: string): string {
  const day = utcNoon(iso).getUTCDay();
  const index = day === 0 ? 6 : day - 1;
  return WEEKDAY_TH[index] ?? WEEKDAY_TH[0];
}

function disambiguateLabels(names: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    if ((counts.get(name) ?? 0) < 2) return name;
    const next = (seen.get(name) ?? 0) + 1;
    seen.set(name, next);
    return `${name} (${next})`;
  });
}

/**
 * Self → weekday × week (daily counts). Team → person × week (sum of events).
 * Returns no cells when nothing happened, so the UI can explain the empty state
 * instead of painting a grid of zeros.
 */
export function buildGitActivityHeatmap(args: {
  scope: 'self' | 'team';
  series: readonly { personId: string; nickname: string; days: readonly ContributionDay[] }[];
}): GitActivityHeatmapModel {
  const empty: GitActivityHeatmapModel = { xLabels: [], yLabels: [], cells: [], total: 0 };
  const total = args.series.reduce(
    (sum, row) => sum + row.days.reduce((inner, day) => inner + Math.max(0, day.count || 0), 0),
    0,
  );
  if (total <= 0) return empty;

  if (args.scope === 'self') {
    const days = args.series[0]?.days ?? [];
    const weekKeys: string[] = [];
    const seen = new Set<string>();
    for (const day of days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
      const key = mondayOf(day.date);
      if (seen.has(key)) continue;
      seen.add(key);
      weekKeys.push(key);
    }
    weekKeys.sort();
    const xLabels = weekKeys.map((key) => formatThaiDayMonth(key));
    const xByWeek = new Map(weekKeys.map((key, index) => [key, xLabels[index]!]));
    const cells = days
      .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date))
      .map((day) => ({
        x: xByWeek.get(mondayOf(day.date)) ?? formatThaiDayMonth(mondayOf(day.date)),
        y: weekdayLabel(day.date),
        value: Math.max(0, day.count || 0),
      }));
    return { xLabels, yLabels: [...WEEKDAY_TH], cells, total };
  }

  const weekSet = new Set<string>();
  for (const row of args.series) {
    for (const day of row.days) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day.date)) weekSet.add(mondayOf(day.date));
    }
  }
  const weekKeys = [...weekSet].sort();
  const xLabels = weekKeys.map((key) => formatThaiDayMonth(key));
  const xByWeek = new Map(weekKeys.map((key, index) => [key, xLabels[index]!]));
  const yLabels = disambiguateLabels(args.series.map((row) => row.nickname?.trim() || row.personId));
  const cells: GitActivityHeatmapCell[] = [];
  args.series.forEach((row, index) => {
    const y = yLabels[index]!;
    const buckets = new Map<string, number>();
    for (const day of row.days) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
      const x = xByWeek.get(mondayOf(day.date));
      if (!x) continue;
      buckets.set(x, (buckets.get(x) ?? 0) + Math.max(0, day.count || 0));
    }
    for (const x of xLabels) {
      cells.push({ x, y, value: buckets.get(x) ?? 0 });
    }
  });
  return { xLabels, yLabels, cells, total };
}
