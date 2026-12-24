import { Person, Team, Ticket, Track, TrackCode, normalizeTrack } from './models';
import { ScorecardCycle, ticketInDateRange } from './scorecard-cycle';
import { teamLabelForId } from './op-team-staging';
import { resolvePersonTeamId, resolveProjectKey, resolveTeamLabel } from './work-views';

/** All หรือรหัสสาย (รองรับ alias Implement/RD) */
export type WorkspaceTrackFilter = 'All' | Track | TrackCode;

const TRACK_FILTER_CODES: readonly TrackCode[] = ['IMP', 'RND', 'QA', 'UXBA', 'SUP', 'INFRA'];

/** ชิปสายงานไดนามิกตามข้อมูลจริงในระบบ (หรือครบ 6 สายเมื่อยังไม่มีข้อมูล) */
export function listWorkspaceTrackChipOptions(
  people?: readonly Person[],
  tickets?: readonly Ticket[],
): { id: string; label: string }[] {
  const shortLabel = (code: TrackCode): string => {
    switch (code) {
      case 'IMP':
        return 'Implement';
      case 'RND':
        return 'R&D';
      case 'QA':
        return 'QA';
      case 'UXBA':
        return 'Product';
      case 'SUP':
        return 'Support';
      case 'INFRA':
        return 'Infra';
    }
  };
  const present = new Set<TrackCode>();
  for (const p of people ?? []) {
    if (p.active === false) continue;
    if (p.track) present.add(normalizeTrack(p.track));
  }
  for (const t of tickets ?? []) {
    if (t.track) present.add(normalizeTrack(t.track));
  }
  const codes =
    present.size > 0
      ? TRACK_FILTER_CODES.filter((code) => present.has(code))
      : [...TRACK_FILTER_CODES];
  return [
    { id: 'All', label: 'ทั้งหมด' },
    ...codes.map((code) => ({ id: code, label: shortLabel(code) })),
  ];
}

export function parseWorkspaceTrackFilter(raw: string | null | undefined): WorkspaceTrackFilter {
  const value = (raw ?? '').trim();
  if (!value || value === 'All') {
    return 'All';
  }
  if (
    value === 'Implement' ||
    value === 'RD' ||
    value === 'IMP' ||
    value === 'RND' ||
    value === 'QA' ||
    value === 'UXBA' ||
    value === 'SUP' ||
    value === 'INFRA'
  ) {
    return value;
  }
  return 'All';
}

export function trackMatchesFilter(track: Track | string | null | undefined, filter: WorkspaceTrackFilter): boolean {
  if (!filter || filter === 'All') {
    return true;
  }
  return normalizeTrack(track) === normalizeTrack(filter);
}

export interface WorkspaceScope {
  teamId?: string;
  /** กลุ่มผู้ใช้ใน myProject (master_groups.id) — ใช้เขียน URL เท่านั้น */
  groupId?: string;
  /** สมาชิกของกลุ่มที่เลือก (null/ไม่ส่ง = ไม่กรองตามกลุ่ม) — แคบลงจากสิทธิ์ทีมเท่านั้น */
  groupPersonIds?: readonly string[] | null;
  opProject?: string;
  /** Expanded project keys (id / identifier / name) matching the selected opProject(s). */
  opProjectKeys?: readonly string[];
  /** ชนิดใบงานจริงจาก OpenProject (opType) หรือ TicketType — รองรับหลายค่าคั่นด้วยจุลภาค */
  opType?: string;
  /** ความสำคัญ (Priority) — รองรับหลายค่าคั่นด้วยจุลภาค */
  priority?: string;
  track?: WorkspaceTrackFilter;
  personId?: string;
  /**
   * ผู้รับที่เลือกหลายคน ว่างหรือไม่ส่ง = ไม่ล็อกคน (ทุกคนในขอบเขตทีม)
   * ถ้ามีอาร์เรย์แม้จะว่าง จะไม่ fallback ไป `personId`
   */
  personIds?: readonly string[];
  /** สถานะใบงาน: 'unclosed' (ยังไม่ปิด - ค่าเริ่มต้น), 'closed' (ปิดแล้ว), 'all' (ทั้งหมด) */
  statusScope?: 'unclosed' | 'closed' | 'all';
  /** รหัสรอบประเมิน */
  cycleId?: string;
  /** รวมวันเริ่ม YYYY-MM-DD */
  fromDate?: string;
  /** รวมวันสิ้นสุด YYYY-MM-DD */
  toDate?: string;
  /** ปี ค.ศ. ทางลัด (ถ้าไม่มี from/to จะใช้ทั้งปี) */
  yearCe?: number | null;
  /** รายชื่อทีมที่อนุญาตให้มองเห็น (null = ทุกทีมแบบ Admin) */
  allowedTeams?: string[] | null;
}

const LEGACY_STUB_TEAM_IDS = new Set(['rd', 'implement']);

export function listOrgTeamOptions(
  people: readonly Person[],
  teams: readonly Team[] = [],
): { id: string; label: string }[] {
  const map = new Map<string, string>();
  // ดึงทีมจริงจากพนักงานที่ active (อิงแผนกจาก myProject ก่อน)
  for (const person of people) {
    if (person.active === false) continue;
    const id = resolvePersonTeamId(person);
    if (!map.has(id)) {
      map.set(id, resolveTeamLabel(id, person));
    }
  }
  const hasRealMyProjectTeams = [...map.keys()].some(
    (id) => !LEGACY_STUB_TEAM_IDS.has(id) && id !== 'unassigned',
  );
  for (const team of teams) {
    const id = team.id?.trim();
    if (!id) continue;
    // ถ้ามีทีมจริงจาก myProject แล้ว ไม่เติม stub เก่า rd/implement ที่ไม่มีสมาชิก
    if (hasRealMyProjectTeams && LEGACY_STUB_TEAM_IDS.has(id) && !map.has(id)) {
      continue;
    }
    if (!map.has(id)) {
      map.set(id, team.name?.trim() || teamLabelForId(id));
    }
  }
  return [...map.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'th'));
}

/** สรุปการ์ดทีมสำหรับ Hub `/org/teams` */
export interface TeamWorkspaceCard {
  id: string;
  name: string;
  departmentId: string;
  leadId: string | null;
  leadName: string;
  memberCount: number;
  trackSummary: string;
}

export function listTeamWorkspaceCards(
  people: readonly Person[],
  teams: readonly Team[] = [],
): TeamWorkspaceCard[] {
  const options = listOrgTeamOptions(people, teams);
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const peopleById = new Map(people.map((person) => [person.id, person]));

  return options.map((row) => {
    const team = teamById.get(row.id);
    const members = people.filter(
      (person) => person.active !== false && resolvePersonTeamId(person) === row.id,
    );
    const trackCounts = new Map<string, number>();
    for (const person of members) {
      const label = person.track === 'RD' || person.track === 'RND' ? 'R&D' : String(person.track);
      trackCounts.set(label, (trackCounts.get(label) ?? 0) + 1);
    }
    const trackSummary =
      [...trackCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([label, count]) => `${label} ${count}`)
        .join(' · ') || 'ยังไม่มีสมาชิก';
    const leadId = team?.leadId ?? null;
    const lead = leadId ? peopleById.get(leadId) : undefined;
    return {
      id: row.id,
      name: team?.name?.trim() || row.label,
      departmentId: team?.departmentId ?? '',
      leadId,
      leadName: lead?.nickname || lead?.fullName || (leadId ? leadId : 'ยังไม่ระบุ Lead'),
      memberCount: members.length,
      trackSummary,
    };
  });
}

/** ผลตรวจว่าเปิด Workspace ของทีมหนึ่งได้หรือไม่ */
export type TeamWorkspaceAccess = 'ok' | 'not-found' | 'out-of-scope';

/**
 * `/org/teams/:teamId` เปิดได้เฉพาะทีมที่มีจริงและอยู่ในสิทธิ์ของผู้ดู
 * (`allowedTeams` = null คือเห็นทุกทีม) — ทีมในสิทธิ์ที่ยังไม่มีสมาชิก active ยังนับว่ามีจริง
 */
export function resolveTeamWorkspaceAccess(
  teamId: string | null | undefined,
  knownTeamIds: Iterable<string>,
  allowedTeams: readonly string[] | null | undefined,
): TeamWorkspaceAccess {
  const id = (teamId ?? '').trim();
  if (!id) {
    return 'not-found';
  }
  const allowed = allowedTeams ?? null;
  const inAllowed = allowed !== null && allowed.includes(id);
  const known = new Set<string>();
  for (const value of knownTeamIds) {
    known.add(value);
  }
  if (!known.has(id) && !inAllowed) {
    return 'not-found';
  }
  if (allowed !== null && !inAllowed) {
    return 'out-of-scope';
  }
  return 'ok';
}

export function resolveWorkspaceTeamAllowlist(
  scope: WorkspaceScope,
  cycle?: ScorecardCycle | null,
): Set<string> | null {
  const allowed = scope.allowedTeams;
  const explicit = scope.teamId?.trim() ?? '';

  if (allowed && Array.isArray(allowed)) {
    const allowedSet = new Set(allowed.filter(Boolean));
    if (explicit) {
      return allowedSet.has(explicit) ? new Set([explicit]) : allowedSet;
    }
    const fromCycle = (cycle?.teamIds ?? []).map((id) => id.trim()).filter(Boolean);
    if (fromCycle.length > 0) {
      const intersection = fromCycle.filter((id) => allowedSet.has(id));
      return new Set(intersection.length > 0 ? intersection : allowedSet);
    }
    return allowedSet;
  }

  if (explicit) {
    return new Set([explicit]);
  }
  const fromCycle = (cycle?.teamIds ?? []).map((id) => id.trim()).filter(Boolean);
  if (fromCycle.length === 0) {
    return null;
  }
  return new Set(fromCycle);
}

export function resolveWorkspaceDateRange(
  scope: WorkspaceScope,
  cycle?: ScorecardCycle | null,
): { fromDate: string; toDate: string } | null {
  let from = scope.fromDate?.trim() ?? '';
  let to = scope.toDate?.trim() ?? '';
  if (!from && !to && typeof scope.yearCe === 'number' && Number.isFinite(scope.yearCe)) {
    const y = Math.trunc(scope.yearCe);
    from = `${y}-01-01`;
    to = `${y}-12-31`;
  }
  if (!from && cycle?.startOn) {
    from = cycle.startOn;
  }
  if (!to && cycle?.endOn) {
    to = cycle.endOn;
  }
  if (!from && !to) {
    return null;
  }
  return { fromDate: from, toDate: to };
}

/** รายคนที่ใช้กรองจริง — อาร์เรย์ว่างหมายถึงทุกคน ไม่ใช่รายการว่าง */
export function workspacePersonIds(scope: WorkspaceScope): string[] {
  if (scope.personIds) {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const raw of scope.personIds) {
      const id = raw.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }
  const single = scope.personId?.trim() ?? '';
  return single ? [single] : [];
}

export function filterPeopleByWorkspace(
  people: readonly Person[],
  scope: WorkspaceScope,
  cycle?: ScorecardCycle | null,
): Person[] {
  const teamAllow = resolveWorkspaceTeamAllowlist(scope, cycle);
  const trackFilter = scope.track && scope.track !== 'All' ? scope.track : 'All';
  const personIds = workspacePersonIds(scope);
  const personAllow = personIds.length ? new Set(personIds) : null;
  const groupAllow = scope.groupPersonIds ? new Set(scope.groupPersonIds) : null;
  return people.filter((person) => {
    if (person.active === false) {
      return false;
    }
    if (groupAllow && !groupAllow.has(person.id)) {
      return false;
    }
    if (personAllow && !personAllow.has(person.id)) {
      return false;
    }
    if (teamAllow && !teamAllow.has(resolvePersonTeamId(person))) {
      return false;
    }
    if (!trackMatchesFilter(person.track, trackFilter)) {
      return false;
    }
    return true;
  });
}

export function filterTicketsByWorkspace(
  tickets: readonly Ticket[],
  people: readonly Person[],
  scope: WorkspaceScope,
  cycle?: ScorecardCycle | null,
): Ticket[] {
  const teamAllow = resolveWorkspaceTeamAllowlist(scope, cycle);
  const peopleInTeams = teamAllow
    ? new Set(
        people
          .filter((person) => person.active !== false && teamAllow.has(resolvePersonTeamId(person)))
          .map((p) => p.id),
      )
    : null;
  const trackFilter = scope.track && scope.track !== 'All' ? scope.track : 'All';
  const personIds = workspacePersonIds(scope);
  const personAllow = personIds.length ? new Set(personIds) : null;
  const opProjects = (scope.opProjectKeys?.length
    ? scope.opProjectKeys
    : (scope.opProject ?? '').split(',')
  )
    .map((s) => s.trim())
    .filter(Boolean);
  const opProjectSet = opProjects.length ? new Set(opProjects) : null;
  const opTypes = (scope.opType ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const opTypeSet = opTypes.length ? new Set(opTypes) : null;
  const priorities = (scope.priority ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const prioritySet = priorities.length ? new Set(priorities) : null;
  const range = resolveWorkspaceDateRange(scope, cycle);
  const groupAllow = scope.groupPersonIds ? new Set(scope.groupPersonIds) : null;
  return tickets.filter((ticket) => {
    if (!trackMatchesFilter(ticket.track, trackFilter)) {
      return false;
    }
    if (groupAllow && !groupAllow.has((ticket.assigneeId ?? '').trim())) {
      return false;
    }
    if (personAllow && !personAllow.has((ticket.assigneeId ?? '').trim())) {
      return false;
    }
    if (opProjectSet) {
      const key = resolveProjectKey(ticket);
      const mod = ticket.module?.trim() ?? '';
      if (!opProjectSet.has(key) && (!mod || !opProjectSet.has(mod))) {
        return false;
      }
    }
    if (opTypeSet) {
      const displayType = (ticket.opType ?? '').trim() || ticket.type;
      if (!opTypeSet.has(displayType) && !opTypeSet.has(ticket.type)) {
        return false;
      }
    }
    if (prioritySet) {
      const p = (ticket.priority ?? '').trim().toLowerCase();
      if (!p || !prioritySet.has(p)) {
        return false;
      }
    }
    if (peopleInTeams) {
      if (!ticket.assigneeId || !peopleInTeams.has(ticket.assigneeId)) {
        return false;
      }
    }
    const statusScope = scope.statusScope;
    if (statusScope === 'unclosed' && ticket.closed) {
      return false;
    }
    if (statusScope === 'closed' && !ticket.closed) {
      return false;
    }
    if (range && !ticketInDateRange(ticket, range.fromDate, range.toDate)) {
      return false;
    }
    return true;
  });
}
