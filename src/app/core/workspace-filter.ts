import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { ScorecardCycle, isIsoDay } from '../../../shared/domain/scorecard-cycle';
import {
  WorkspaceScope,
  WorkspaceTrackFilter,
  filterPeopleByWorkspace,
  filterTicketsByWorkspace,
  listOrgTeamOptions,
  listWorkspaceTrackChipOptions,
  parseWorkspaceTrackFilter,
  workspacePersonIds,
} from '../../../shared/domain/workspace-scope';
import { listWorkProjectOptions, resolvePersonTeamId } from '../../../shared/domain/work-views';
import { teamLabelForId } from '../../../shared/domain/op-team-staging';
import { computeEffectiveAllowedTeams } from '../../../shared/domain/team-visibility';
import { ApiClient, registerTeamScopeProvider } from './api-client';
import type { TrackingGroup } from '../../../shared/domain/tracking-groups';
import { isAdminAreaPath } from './navigation';
import { Person, Ticket, trackDisplayLabel } from './models';
import {
  currentViewer,
  effectiveRole,
  OpenProjectCatalogEntry,
  masterPriorities,
  openprojectProjectCatalog,
  openprojectTypeCatalog,
} from './admin-settings';
import { StatusScope, pageFilterProfile, profileHas } from './page-filter-profile';
import { ScorecardService } from './scorecard.service';
import { currentSession } from './session';

function parseTrack(raw: string | null | undefined): WorkspaceTrackFilter {
  return parseWorkspaceTrackFilter(raw);
}

function normalizeParam(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function parsePersonIds(raw: string | null | undefined): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of (raw ?? '').split(',')) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function samePersonIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** ค่าทีมที่ผู้ใช้เลือกไว้ล่าสุด (ต่อคน) — `__all__` = เลือก「ทุกทีม」เอง */
const TEAM_PREF_KEY_PREFIX = 'md-workspace-team:';
const TEAM_PREF_ALL = '__all__';

/** กลุ่ม myProject ที่เลือกไว้ล่าสุด (ต่อคน) */
const GROUP_PREF_KEY_PREFIX = 'md-workspace-group:';

function readGroupPref(personId: string): string {
  if (!personId) return '';
  try {
    return window.localStorage.getItem(GROUP_PREF_KEY_PREFIX + personId) ?? '';
  } catch {
    return '';
  }
}

function writeGroupPref(personId: string, value: string): void {
  if (!personId) return;
  try {
    if (value) window.localStorage.setItem(GROUP_PREF_KEY_PREFIX + personId, value);
    else window.localStorage.removeItem(GROUP_PREF_KEY_PREFIX + personId);
  } catch {
    /* storage ถูกปิด */
  }
}

function readTeamPref(personId: string): string | null {
  if (!personId) return null;
  try {
    return window.localStorage.getItem(TEAM_PREF_KEY_PREFIX + personId);
  } catch {
    return null;
  }
}

function writeTeamPref(personId: string, value: string | null): void {
  if (!personId) return;
  try {
    if (value === null) {
      window.localStorage.removeItem(TEAM_PREF_KEY_PREFIX + personId);
    } else {
      window.localStorage.setItem(TEAM_PREF_KEY_PREFIX + personId, value);
    }
  } catch {
    /* storage ถูกปิด — ใช้ค่าเริ่มต้นทีมตัวเองต่อไป */
  }
}

function parseYear(raw: string | null | undefined): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 2000 || n > 2100) {
    return null;
  }
  return Math.trunc(n);
}

@Injectable({ providedIn: 'root' })
export class WorkspaceFilter {
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient, { optional: true });
  private writingUrl = false;
  /** ตั้งทีมเริ่มต้น (ค่าที่จำไว้ หรือทุกทีม) แล้วหรือยัง — ทำครั้งเดียวต่อการเปิดแอป */
  private defaultTeamApplied = false;
  /** ทีมที่ Workspace ทีม (`/org/teams/:teamId`) ล็อกไว้ชั่วคราว + ค่าที่ผู้ใช้เลือกไว้ก่อนเข้า */
  private routeTeam: { teamId: string; previous: string } | null = null;
  /** ทีมของ Workspace ทีมที่เพิ่งออกมา — `?teamId=` ค่านี้บน URL ถัดไปไม่ใช่ตัวเลือกของผู้ใช้ */
  private staleRouteTeam = '';

  readonly teamId = signal('');
  /** กลุ่มผู้ใช้ใน myProject (master_groups.id) — ตัวกรองหลักแทนทีม · ว่าง = ทุกคนในสิทธิ์ */
  readonly groupId = signal('');
  /** กลุ่มที่ผู้ดูเห็น (เซิร์ฟเวอร์ตัดสมาชิกตามสิทธิ์แล้ว) */
  readonly groups = signal<TrackingGroup[]>([]);
  private groupsRequested = false;
  readonly opProject = signal('');
  readonly opType = signal('');
  readonly opProjects = computed<string[]>(() =>
    this.opProject()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  readonly opTypes = computed<string[]>(() =>
    this.opType()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  readonly priority = signal('');
  readonly priorities = computed<string[]>(() =>
    this.priority()
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  readonly track = signal<WorkspaceTrackFilter>('All');
  /** ว่าง = ทุกพนักงานในขอบเขตทีม ไม่ใช่รายการว่าง */
  readonly personIds = signal<string[]>([]);
  /** คนเดียวเมื่อเลือกเพียงหนึ่งคน — ใช้กับผู้เรียกเดิมที่ยังอ่านรหัสเดียว */
  readonly personId = computed(() => {
    const ids = this.personIds();
    return ids.length === 1 ? ids[0]! : '';
  });
  /** สถานะที่ผู้ใช้เลือกเอง ('' = ยังไม่ได้เลือก ให้ใช้ค่าเริ่มต้นของหน้า) */
  readonly statusChoice = signal<StatusScope | ''>('');
  readonly statusScope = computed<StatusScope>(() => this.statusChoice() || this.statusDefault());
  private readonly statusDefault = computed<StatusScope>(() => this.pageProfile().statusDefault ?? 'all');
  /** เลือกสถานะต่างจากค่าเริ่มต้นของหน้านี้ */
  readonly statusPicked = computed(() => this.statusScope() !== this.statusDefault());
  readonly cycleId = signal('');
  readonly fromDate = signal('');
  readonly toDate = signal('');
  readonly yearCe = signal<number | null>(null);

  readonly selfPersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );
  readonly isFilteringSelf = computed(() => {
    const selfId = this.selfPersonId();
    const ids = this.personIds();
    return !!selfId && ids.length === 1 && ids[0] === selfId;
  });

  /** ทีมสังกัดของผู้ใช้ปัจจุบัน */
  readonly selfTeamId = computed(() => {
    const id = this.selfPersonId();
    if (!id) return '';
    const me = this.scorecard.people().find((p) => p.id === id);
    return me ? resolvePersonTeamId(me) : '';
  });

  /** ชื่อทีมสังกัดของผู้ใช้ปัจจุบัน (แสดงใต้ชื่อบน Sidebar) */
  readonly selfTeamLabel = computed(() => {
    const id = this.selfTeamId();
    if (!id) return '';
    const row = listOrgTeamOptions(this.scorecard.people(), this.scorecard.teams()).find((r) => r.id === id);
    return row?.label ?? '';
  });

  private readonly urlQuery = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.readQueryFromLocation()),
      startWith(this.readQueryFromLocation()),
    ),
    { initialValue: this.readQueryFromLocation() },
  );

  private readonly navPath = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.router.url.split('?')[0] || '/'),
      startWith(this.router.url.split('?')[0] || '/'),
    ),
    { initialValue: this.router.url.split('?')[0] || '/' },
  );

  readonly pageProfile = computed(() => pageFilterProfile(this.navPath()));

  /** อยู่ในเมนูกลุ่มแอดมิน (「องค์กร & ระบบ」) — ที่เดียวที่แอดมินเห็นทุกทีมในองค์กร */
  readonly isAdminArea = computed(() => isAdminAreaPath(this.navPath()));

  /** ทีมของแอดมินเมื่อมองแบบหัวหน้าทีม: ทีมตัวเอง + Team Matrix + สิทธิ์พิเศษรายคน */
  private readonly adminHomeTeams = computed<string[] | null>(() => {
    const selfId = this.selfPersonId();
    const me = this.scorecard.people().find((p) => p.id === selfId) ?? currentSession()?.person;
    if (!me) return null;
    const teams = computeEffectiveAllowedTeams({ ...me, id: me.id, access: 'lead' }, this.scorecard.visibility());
    return teams && teams.length ? teams : null;
  });

  /**
   * ทีมที่หน้านี้แสดงได้ — แอดมินเห็นทั้งองค์กรเฉพาะเมนูกลุ่มแอดมิน หน้าอื่นเห็นแค่ทีมของตัวเอง
   * (เซิร์ฟเวอร์จำกัดชุดเดียวกันผ่าน header `X-Team-Scope: home` ของคำขออ่าน)
   */
  readonly allowedTeams = computed<string[] | null>(() => {
    const allowed = this.scorecard.effectiveAllowedTeams();
    if (allowed !== null || effectiveRole() !== 'admin' || this.isAdminArea()) {
      return allowed;
    }
    return this.adminHomeTeams();
  });

  readonly activeCycle = computed<ScorecardCycle | null>(() => {
    const id = this.cycleId();
    if (!id) {
      return null;
    }
    return this.scorecard.cycles().find((c) => c.id === id) ?? null;
  });

  readonly systemCycle = computed<ScorecardCycle | null>(() => {
    const activeId = this.scorecard.activeCycleId();
    return this.scorecard.cycles().find((c) => c.id === activeId) ?? null;
  });

  readonly scope = computed<WorkspaceScope>(() => {
    const isMember = effectiveRole() === 'member';
    const org = this.pageProfile().org;
    const has = (key: (typeof org)[number]) => profileHas(this.pageProfile(), key);
    const selfId = this.selfPersonId();
    const opProject = has('project') ? this.opProject() : '';
    const opProjectKeys = opProject ? this.expandProjectKeys(opProject) : undefined;
    return {
      teamId: !isMember && has('team') ? this.teamId() : '',
      groupId: !isMember && has('team') ? this.groupId() : '',
      groupPersonIds: !isMember && has('team') ? this.groupPersonIds() : null,
      opProject,
      opProjectKeys,
      opType: has('type') ? this.opType() : '',
      priority: has('priority') ? this.priority() : '',
      track: !isMember && has('track') ? this.track() : 'All',
      personId: isMember ? selfId : '',
      personIds: isMember && selfId ? [selfId] : [],
      statusScope: has('status') ? this.statusScope() : 'all',
      cycleId: has('cycle') ? this.cycleId() : '',
      fromDate: has('dates') ? this.fromDate() : '',
      toDate: has('dates') ? this.toDate() : '',
      yearCe: has('year') ? this.yearCe() : null,
      allowedTeams: this.allowedTeams(),
    };
  });

  readonly hasActiveFilter = computed(() => {
    const isMember = effectiveRole() === 'member';
    const has = (key: Parameters<typeof profileHas>[1]) => profileHas(this.pageProfile(), key);
    return (
      (!isMember && has('team') && (!!this.teamId() || !!this.groupId())) ||
      (has('project') && !!this.opProject()) ||
      (has('type') && !!this.opType()) ||
      (has('priority') && !!this.priority()) ||
      (!isMember && has('track') && this.track() !== 'All') ||
      (has('status') && this.statusPicked()) ||
      (has('cycle') && !!this.cycleId()) ||
      (has('dates') && (!!this.fromDate() || !!this.toDate())) ||
      (has('year') && this.yearCe() != null)
    );
  });

  /** กลุ่มที่เลือกได้ (เฉพาะคนในสิทธิ์ทีมของผู้ดู · ตัดกลุ่มที่ไม่มีใครเหลือ) */
  readonly groupOptions = computed(() => {
    const allowed = this.allowedTeams();
    const allowedSet = allowed ? new Set(allowed) : null;
    const visible = new Set(
      this.scorecard
        .people()
        .filter((p) => p.active !== false && (!allowedSet || allowedSet.has(resolvePersonTeamId(p))))
        .map((p) => p.id),
    );
    return this.groups()
      .map((g) => ({ ...g, personIds: g.personIds.filter((id) => visible.has(id)) }))
      .filter((g) => g.personIds.length > 0);
  });

  /** สมาชิกของกลุ่มที่เลือก — null = ไม่ได้เลือกกลุ่ม */
  readonly groupPersonIds = computed<readonly string[] | null>(() => {
    const id = this.groupId();
    if (!id) return null;
    const group = this.groupOptions().find((g) => g.id === id);
    // ยังโหลดกลุ่มไม่เสร็จ → ยังไม่กรอง (กันหน้าว่างชั่วคราว)
    return group ? group.personIds : this.groups().length ? [] : null;
  });

  readonly groupLabel = computed(() => this.groupOptions().find((g) => g.id === this.groupId())?.name ?? '');

  /** ดรอปดาวน์「กลุ่ม」บนแถบหลัก — ทีมจากลิงก์ (?teamId=) โผล่เป็นตัวเลือกแรกให้เห็นว่ากำลังกรองอยู่ */
  readonly groupFilterOptions = computed(() => {
    const allowed = this.allowedTeams();
    const rows: { text: string; value: string }[] = [
      { text: allowed === null ? 'ทุกคนในองค์กร' : 'ทุกคนในสิทธิ์', value: '' },
    ];
    const team = this.teamId();
    if (team && !this.groupId()) {
      rows.push({ text: `ทีม · ${teamLabelForId(team, this.scorecard.teams())}`, value: `team:${team}` });
    }
    for (const g of this.groupOptions()) {
      rows.push({ text: `${g.name} (${g.personIds.length})`, value: `group:${g.id}` });
    }
    return rows;
  });

  readonly groupFilterValue = computed(() => {
    if (this.groupId()) return `group:${this.groupId()}`;
    if (this.teamId()) return `team:${this.teamId()}`;
    return '';
  });

  /** เลือกจากดรอปดาวน์กลุ่ม: กลุ่ม = ล้างทีม · ทุกคน = ล้างทั้งคู่ */
  setGroupFilter(value: string): void {
    const raw = (value ?? '').trim();
    if (raw.startsWith('team:')) return; // ทีมจากลิงก์ — คงไว้
    const id = raw.startsWith('group:') ? raw.slice(6) : '';
    if (this.teamId()) this.setTeam('');
    this.groupId.set(id);
    if (effectiveRole() !== 'member') writeGroupPref(this.selfPersonId(), id);
  }

  loadGroups(): void {
    if (this.groupsRequested || !this.api) return;
    this.groupsRequested = true;
    void this.api
      .getTrackingGroups()
      .then((res) => this.groups.set(res.ok ? res.groups : []))
      .catch(() => {
        this.groupsRequested = false;
      });
  }

  readonly teamOptions = computed(() => {
    const rows = listOrgTeamOptions(this.scorecard.people(), this.scorecard.teams());
    const allowed = this.allowedTeams();
    const filteredRows = allowed === null ? rows : rows.filter((r) => allowed.includes(r.id));
    // ทีมที่มีสิทธิ์แต่ยังไม่มีพนักงาน active (เช่นช่วง staging) ต้องยังเลือกได้ — ไม่งั้นทีมที่เราอยู่หายจาก dropdown
    if (allowed !== null) {
      const known = new Set(filteredRows.map((r) => r.id));
      for (const id of allowed) {
        const teamId = id?.trim();
        if (!teamId || teamId === 'unassigned' || known.has(teamId)) continue;
        known.add(teamId);
        filteredRows.push({ id: teamId, label: teamLabelForId(teamId, this.scorecard.teams()) });
      }
      filteredRows.sort((a, b) => a.label.localeCompare(b.label, 'th'));
    }
    const selfTeam = this.selfTeamId();
    return [
      { text: allowed === null ? 'ทุกทีมในองค์กร' : 'ทุกทีมในสิทธิ์', value: '' },
      ...filteredRows.map((row) => ({
        text: row.id === selfTeam ? `ทีมของฉัน · ${row.label}` : row.label,
        value: row.id,
      })),
    ];
  });

  readonly personOptions = computed(() => {
    const allowed = this.allowedTeams();
    const allowedSet = allowed ? new Set(allowed) : null;
    const team = this.teamId();
    const group = this.groupPersonIds();
    const groupSet = group ? new Set(group) : null;
    const people = this.scorecard
      .people()
      .filter((p) => {
        const pTeam = resolvePersonTeamId(p);
        if (allowedSet && !allowedSet.has(pTeam)) return false;
        if (team && pTeam !== team) return false;
        if (groupSet && !groupSet.has(p.id)) return false;
        return true;
      })
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));

    return people.map((p) => ({
      text: `${p.nickname}${p.fullName && p.fullName !== p.nickname ? ` · ${p.fullName}` : ''} (${trackDisplayLabel(p.track)})`,
      value: p.id,
    }));
  });

  readonly cycleOptions = computed(() => {
    const rows = this.scorecard.cycles();
    return [
      { text: 'รอบระบบ (ค่าเริ่ม)', value: '' },
      ...rows.map((row) => ({
        text: `${row.label}${row.status === 'open' ? '' : ` · ${row.status}`}`,
        value: row.id,
      })),
    ];
  });

  readonly yearOptions = computed(() => {
    const years = new Set<number>();
    const now = new Date().getFullYear();
    years.add(now);
    years.add(now - 1);
    years.add(now + 1);
    for (const cycle of this.scorecard.cycles()) {
      years.add(cycle.yearCe);
    }
    return [
      { text: 'ทุกปี', value: '' },
      ...[...years]
        .sort((a, b) => b - a)
        .map((y) => ({ text: `ปี ${y}`, value: String(y) })),
    ];
  });

  readonly projectOptions = computed(() => {
    const cycle = this.activeCycle();
    const scoped = filterTicketsByWorkspace(
      this.scorecard.tickets(),
      this.scorecard.people(),
      {
        teamId: this.teamId(),
        track: this.track(),
        personId: this.personId(),
        personIds: this.personIds(),
        fromDate: this.fromDate(),
        toDate: this.toDate(),
        yearCe: this.yearCe(),
        cycleId: this.cycleId(),
      },
      cycle,
    );
    const fromTickets = listWorkProjectOptions(scoped);
    const catalog = openprojectProjectCatalog();
    const isAdmin = effectiveRole() === 'admin';
    const allowedTeams = this.allowedTeams();

    const catalogByAny = new Map<string, OpenProjectCatalogEntry>();
    for (const row of catalog) {
      if (row.identifier) catalogByAny.set(row.identifier, row);
      if (row.id > 0) catalogByAny.set(String(row.id), row);
      if (row.name) catalogByAny.set(row.name, row);
    }

    const map = new Map<string, string>();
    for (const row of catalog) {
      const key = row.identifier || (row.id > 0 ? String(row.id) : '');
      if (!key) continue;
      // Inactive projects are hidden from the dropdown
      if (row.active === false) continue;

      // Non-admins only see projects assigned to their allowed teams (or projects not restricted to any team)
      if (!isAdmin && allowedTeams && allowedTeams.length > 0) {
        const assigned = row.assignedTeamIds ?? [];
        if (assigned.length > 0 && !assigned.some((t) => allowedTeams.includes(t))) {
          continue;
        }
      }

      map.set(key, row.name || row.identifier || key);
    }

    for (const row of fromTickets) {
      if (!row.id) continue;
      const catEntry = catalogByAny.get(row.id) ?? catalogByAny.get(row.label);
      if (catEntry) {
        if (catEntry.active === false) continue;
        if (!isAdmin && allowedTeams && allowedTeams.length > 0) {
          const assigned = catEntry.assignedTeamIds ?? [];
          if (assigned.length > 0 && !assigned.some((t) => allowedTeams.includes(t))) {
            continue;
          }
        }
        const canonical = catEntry.identifier || (catEntry.id > 0 ? String(catEntry.id) : row.id);
        if (!map.has(canonical)) {
          map.set(canonical, catEntry.name || catEntry.identifier || row.label);
        }
        continue;
      }
      if (!map.has(row.id)) {
        map.set(row.id, row.label);
      }
    }

    return [
      { text: 'ทุกโปรเจกต์', value: '' },
      ...[...map.entries()]
        .map(([value, text]) => ({ text, value }))
        .sort((a, b) => a.text.localeCompare(b.text, 'th')),
    ];
  });

  readonly projectMultiOptions = computed(() => this.projectOptions().filter((row) => row.value !== ''));

  readonly typeOptions = computed(() => {
    const seen = new Set<string>();
    for (const entry of openprojectTypeCatalog()) {
      const name = entry.name?.trim();
      if (name) seen.add(name);
    }
    for (const t of this.scorecard.tickets()) {
      const label = (t.opType ?? '').trim() || t.type;
      if (label) seen.add(label);
    }
    return [
      { text: 'ทุกชนิดใบงาน', value: '' },
      ...[...seen]
        .sort((a, b) => a.localeCompare(b, 'th'))
        .map((name) => ({ text: name, value: name })),
    ];
  });

  readonly typeMultiOptions = computed(() => this.typeOptions().filter((row) => row.value !== ''));

  readonly priorityMultiOptions = computed(() => {
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const p of masterPriorities()) {
      const name = p.name?.trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        ordered.push(name);
      }
    }
    for (const t of this.scorecard.tickets()) {
      const name = t.priority?.trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        ordered.push(name);
      }
    }
    return ordered.map((name) => ({ text: name, value: name }));
  });

  readonly trackChipOptions = computed(() =>
    listWorkspaceTrackChipOptions(this.scorecard.people(), this.scorecard.tickets()),
  );

  readonly selectedPersonLabel = computed(() => {
    const ids = this.personIds();
    if (!ids.length) {
      return '';
    }
    const names = ids.map((id) => this.scorecard.people().find((p) => p.id === id)?.nickname ?? id);
    if (names.length <= 2) {
      return names.join(', ');
    }
    return `${names[0]} และอีก ${names.length - 1} คน`;
  });

  readonly filterSummary = computed(() => {
    const isMember = effectiveRole() === 'member';
    const has = (key: Parameters<typeof profileHas>[1]) => profileHas(this.pageProfile(), key);
    const parts: string[] = [];
    const cycle = has('cycle') ? this.activeCycle() : null;
    if (cycle) {
      parts.push(cycle.label);
    } else if (has('year') && this.yearCe() != null) {
      parts.push(`ปี ${this.yearCe()}`);
    } else if (has('dates') && (this.fromDate() || this.toDate())) {
      parts.push(`${this.fromDate() || '…'} → ${this.toDate() || '…'}`);
    }
    if (!isMember && has('team')) {
      const team = this.teamOptions().find((row) => row.value === this.teamId());
      if (team?.value) {
        parts.push(team.text);
      }
      if (this.groupLabel()) {
        parts.push(`กลุ่ม ${this.groupLabel()}`);
      }
    }
    if (has('project') && this.opProjects().length) {
      const selected = this.opProjects();
      if (selected.length === 1) {
        const project = this.projectOptions().find((row) => row.value === selected[0]);
        parts.push(project?.text ?? selected[0]);
      } else {
        parts.push(`${selected.length} โปรเจกต์`);
      }
    }
    if (has('type') && this.opTypes().length) {
      const selected = this.opTypes();
      parts.push(selected.length === 1 ? selected[0] : `${selected.length} ชนิดใบงาน`);
    }
    if (has('priority') && this.priorities().length) {
      const selected = this.priorities();
      parts.push(selected.length === 1 ? `ความสำคัญ ${selected[0]}` : `${selected.length} ความสำคัญ`);
    }
    if (!isMember && has('track') && this.track() !== 'All') {
      const chip = this.trackChipOptions().find((row) => row.id === this.track());
      parts.push(chip?.label ?? this.track());
    }
    if (has('status') && this.statusPicked()) {
      const label: Record<StatusScope, string> = {
        unclosed: 'เฉพาะงานที่ยังไม่ปิด',
        closed: 'เฉพาะงานที่ปิดแล้ว',
        all: 'ทุกสถานะ (รวมปิดแล้ว)',
      };
      parts.push(label[this.statusScope()]);
    }
    if (isMember) {
      return parts.length ? `งานของฉัน · ${parts.join(' · ')}` : 'เฉพาะงานของฉัน';
    }
    if (!parts.length) {
      const realTeams = this.teamOptions().filter((row) => Boolean(row.value));
      if (realTeams.length === 1) {
        const label = realTeams[0].text;
        return label.startsWith('ทีมของฉัน') || label.startsWith('ทีมของคุณ')
          ? label
          : `ทีมของคุณ · ${label}`;
      }
      return 'ทุกทีมในหน้าที่นี้';
    }
    return parts.join(' · ');
  });

  constructor() {
    registerTeamScopeProvider(() => !isAdminAreaPath(this.router.url));

    // เมนูแอดมินแสดงคนทุกทีม แต่คะแนนที่โหลดไว้จากหน้าอื่นมีแค่ทีมตัวเอง — โหลดใหม่ให้ครบ
    effect(() => {
      if (effectiveRole() === 'admin' && this.isAdminArea() && this.scorecard.personScoresHomeOnly()) {
        untracked(() => void this.scorecard.loadPersonScores());
      }
    });

    // ทีมที่เลือกค้างไว้จากเมนูแอดมินอาจอยู่นอกขอบเขตหน้าอื่น — กลับเป็น「ทุกทีมในสิทธิ์」
    effect(() => {
      const allowed = this.allowedTeams();
      const team = this.teamId();
      if (!team || allowed === null || allowed.includes(team) || !this.scorecard.people().length) {
        return;
      }
      untracked(() => this.teamId.set(''));
    });

    effect(() => {
      const q = this.urlQuery();
      if (this.writingUrl) {
        return;
      }
      untracked(() => this.applyFromParams(q));
    });

    // ค่าเริ่มต้น = ทุกทีมในสิทธิ์ (lead/admin) — URL ?teamId= มาก่อน, ถัดมาคือค่าที่ผู้ใช้เลือกไว้ล่าสุด
    // (รวม「ทุกทีม」) ส่วน member ถูกล็อกเป็นงานของตัวเองใน scope() อยู่แล้ว
    effect(() => {
      if (this.defaultTeamApplied) {
        return;
      }
      if (!this.scorecard.people().length) {
        return;
      }
      // รอให้การนำทางแรกเสร็จก่อน — ถ้าตั้ง teamId ระหว่างโหลดหน้าแรก patchUrl จะนำทางจาก URL ว่าง
      // ทับ/ยกเลิกการเปิดหน้าเดิม (เช่น reload /me แล้วเด้งออก) และยังอ่าน ?teamId= จาก URL ไม่ได้
      this.navPath();
      if (!this.router.navigated) {
        return;
      }
      const selfId = this.selfPersonId();
      untracked(() => {
        this.defaultTeamApplied = true;
        if (effectiveRole() === 'member' || this.teamId()) {
          return;
        }
        const urlQuery = this.readQueryFromLocation();
        if (normalizeParam(urlQuery['teamId'] as string | undefined) || normalizeParam(urlQuery['group'] as string | undefined)) {
          return;
        }
        // กลุ่มที่เลือกไว้ล่าสุดมาก่อนทีม (ตัวกรองหลักตอนนี้คือกลุ่ม myProject)
        const groupPref = readGroupPref(selfId);
        if (groupPref) {
          this.groupId.set(groupPref);
          return;
        }
        const allowed = this.allowedTeams();
        const isAllowed = (id: string) => !!id && (allowed === null || allowed.includes(id));
        const pref = readTeamPref(selfId);
        if (pref === TEAM_PREF_ALL) {
          return;
        }
        // ไม่มีค่าที่เลือกไว้ = ทุกทีมในสิทธิ์ (ไม่ auto-set เป็นทีมตัวเอง)
        const next = pref && isAllowed(pref) ? pref : '';
        if (next) {
          this.teamId.set(next);
        }
      });
    });

    effect(() => {
      const teamId = this.teamId();
      const groupId = this.groupId();
      const opProject = this.opProject();
      const opType = this.opType();
      const priority = this.priority();
      const track = this.track();
      const personIds = this.personIds();
      const cycleId = this.cycleId();
      const statusScope = this.statusChoice() || undefined;
      const fromDate = this.fromDate();
      const toDate = this.toDate();
      const yearCe = this.yearCe();
      if (this.writingUrl) {
        return;
      }
      const next = this.filterQueryParams({
        teamId,
        groupId,
        opProject,
        opType,
        priority,
        track,
        personIds,
        statusScope,
        cycleId,
        fromDate,
        toDate,
        yearCe,
      });
      const current = this.readQueryFromLocation();
      if (
        normalizeParam(current['teamId']) === normalizeParam(next['teamId'] as string | undefined) &&
        normalizeParam(current['group']) === normalizeParam(next['group'] as string | undefined) &&
        normalizeParam(current['project']) === normalizeParam(next['project'] as string | undefined) &&
        normalizeParam(current['type']) === normalizeParam(next['type'] as string | undefined) &&
        normalizeParam(current['priority']) === normalizeParam(next['priority'] as string | undefined) &&
        parseTrack(current['track']) === parseTrack(next['track'] as string | undefined) &&
        samePersonIds(
          parsePersonIds(current['person'] as string | undefined),
          parsePersonIds(next['person'] == null ? '' : String(next['person'])),
        ) &&
        normalizeParam(current['statusScope']) === normalizeParam(next['statusScope'] as string | undefined) &&
        normalizeParam(current['cycle']) === normalizeParam(next['cycle'] as string | undefined) &&
        normalizeParam(current['from']) === normalizeParam(next['from'] as string | undefined) &&
        normalizeParam(current['to']) === normalizeParam(next['to'] as string | undefined) &&
        parseYear(current['year'] as string | undefined) ===
          parseYear(next['year'] as string | undefined)
      ) {
        return;
      }
      void this.patchUrl(next);
    });

    effect(() => {
      if (!this.scorecard.people().length) {
        return;
      }
      const allowed = new Set(this.personOptions().map((row) => row.value).filter((id) => id.length > 0));
      const current = this.personIds();
      const next = current.filter((id) => allowed.has(id));
      if (samePersonIds(current, next)) {
        return;
      }
      untracked(() => this.personIds.set(next));
    });
  }

  /** ค่าที่เก็บไว้ทั้งแอป — ไม่ตัดตามหน้า เพื่อไม่ให้การนำทางลบมิติที่หน้าปัจจุบันไม่ได้ใช้ */
  private storedScope(): WorkspaceScope {
    return {
      teamId: this.teamId(),
      groupId: this.groupId(),
      opProject: this.opProject(),
      opType: this.opType(),
      priority: this.priority(),
      track: this.track(),
      personId: '',
      personIds: [],
      statusScope: this.statusChoice() || undefined,
      cycleId: this.cycleId(),
      fromDate: this.fromDate(),
      toDate: this.toDate(),
      yearCe: this.yearCe(),
      allowedTeams: this.allowedTeams(),
    };
  }

  filterQueryParams(scope: WorkspaceScope = this.storedScope()): Params {
    const params: Params = {};
    const teamId = scope.teamId?.trim() ?? '';
    const opProject = scope.opProject?.trim() ?? '';
    const opType = scope.opType?.trim() ?? '';
    const priority = scope.priority?.trim() ?? '';
    const cycleId = scope.cycleId?.trim() ?? '';
    const fromDate = isIsoDay(scope.fromDate) ? scope.fromDate : '';
    const toDate = isIsoDay(scope.toDate) ? scope.toDate : '';
    const track = parseTrack(scope.track);
    const yearCe = typeof scope.yearCe === 'number' ? scope.yearCe : null;
    params['teamId'] = teamId || null;
    params['group'] = scope.groupId?.trim() || null;
    params['project'] = opProject || null;
    params['type'] = opType || null;
    params['priority'] = priority || null;
    // คนเป็นเลนส์ของหน้า ไม่เขียนลง URL องค์กร
    params['person'] = null;
    params['statusScope'] = scope.statusScope ?? null;
    params['track'] = track === 'All' ? null : track;
    params['cycle'] = cycleId || null;
    params['from'] = fromDate || null;
    params['to'] = toDate || null;
    params['year'] = yearCe != null ? String(yearCe) : null;
    return params;
  }

  async navigateWithFilter(commands: (string | number)[], extras?: { queryParams?: Params }): Promise<boolean> {
    return this.router.navigate(commands, {
      queryParams: {
        ...this.filterQueryParams(),
        ...(extras?.queryParams ?? {}),
      },
      queryParamsHandling: 'merge',
    });
  }

  setTeam(teamId: string): void {
    const next = normalizeParam(teamId);
    this.defaultTeamApplied = true;
    this.teamId.set(next);
    if (effectiveRole() !== 'member') {
      writeTeamPref(this.selfPersonId(), next || TEAM_PREF_ALL);
    }
  }

  /**
   * Workspace ทีมเป็นเลนส์ของ route: ล็อกทีมไว้เฉพาะตอนอยู่ในหน้า ไม่บันทึกเป็นค่าที่ผู้ใช้เลือก
   * และคืนค่าเดิมเมื่อออก (`leaveTeamWorkspace`)
   */
  enterTeamWorkspace(teamId: string): void {
    const id = normalizeParam(teamId);
    if (!id) {
      return;
    }
    if (this.routeTeam) {
      this.routeTeam.teamId = id;
    } else {
      const current = this.teamId();
      this.routeTeam = { teamId: id, previous: current === id ? this.preferredTeam() : current };
    }
    this.staleRouteTeam = '';
    this.defaultTeamApplied = true;
    if (this.teamId() !== id) {
      this.teamId.set(id);
    }
  }

  /** ออกจาก Workspace ทีม — คืนตัวกรองทีมที่ใช้อยู่ก่อนเข้า */
  leaveTeamWorkspace(): void {
    const lock = this.routeTeam;
    if (!lock) {
      return;
    }
    this.routeTeam = null;
    if (this.teamId() === lock.teamId && lock.previous !== lock.teamId) {
      this.staleRouteTeam = lock.teamId;
      this.teamId.set(lock.previous);
    }
  }

  /**
   * นำทางออกจาก Workspace ทีมพร้อมตัวกรองที่จะคืน — ไม่แตะ `teamId` ก่อนนำทาง
   * (การเปลี่ยนค่าทันทีทำให้ตัวเขียน URL ยิงการนำทางซ้อนและยกเลิกการออกจากหน้า)
   * `clearTeam` = ผู้ใช้สั่งล้างทีมเอง จึงกลับไป「ทุกทีมในสิทธิ์」และจำค่านั้นไว้
   */
  async exitTeamWorkspace(commands: (string | number)[], options: { clearTeam?: boolean } = {}): Promise<boolean> {
    const lock = this.routeTeam;
    if (lock && options.clearTeam) {
      lock.previous = '';
      if (effectiveRole() !== 'member') {
        writeTeamPref(this.selfPersonId(), TEAM_PREF_ALL);
      }
    }
    const teamId = lock ? lock.previous : options.clearTeam ? '' : this.teamId();
    return this.navigateWithFilter(commands, { queryParams: { teamId: teamId || null } });
  }

  /** ทีมที่ผู้ใช้เลือกเองล่าสุด (ว่าง = ทุกทีมในสิทธิ์) */
  private preferredTeam(): string {
    if (effectiveRole() === 'member') {
      return '';
    }
    const pref = readTeamPref(this.selfPersonId());
    if (!pref || pref === TEAM_PREF_ALL) {
      return '';
    }
    const allowed = this.allowedTeams();
    return allowed === null || allowed.includes(pref) ? pref : '';
  }

  setProject(opProject: string): void {
    this.opProject.set(normalizeParam(opProject));
  }

  setProjects(values: readonly string[] | null | undefined): void {
    const clean = [...new Set((values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean))];
    this.opProject.set(clean.join(','));
  }

  setType(opType: string): void {
    this.opType.set(normalizeParam(opType));
  }

  setTypes(values: readonly string[] | null | undefined): void {
    const clean = [...new Set((values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean))];
    this.opType.set(clean.join(','));
  }

  setPriorities(values: readonly string[] | null | undefined): void {
    const clean = [...new Set((values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean))];
    this.priority.set(clean.join(','));
  }

  private expandProjectKeys(csv: string): string[] {
    const catalog = openprojectProjectCatalog();
    const out = new Set<string>();
    for (const raw of csv.split(',').map((s) => s.trim()).filter(Boolean)) {
      out.add(raw);
      const match = catalog.find(
        (c) =>
          c.identifier === raw ||
          (c.id > 0 && String(c.id) === raw) ||
          c.name === raw,
      );
      if (match) {
        if (match.identifier) out.add(match.identifier);
        if (match.id > 0) out.add(String(match.id));
        if (match.name) out.add(match.name);
      }
    }
    return [...out];
  }

  setTrack(track: string): void {
    this.track.set(parseTrack(track));
  }

  setPerson(personId: string): void {
    const id = normalizeParam(personId);
    this.setPersonIds(id ? [id] : []);
  }

  setPersonIds(ids: readonly string[] | null | undefined): void {
    const next = parsePersonIds((ids ?? []).join(','));
    if (samePersonIds(this.personIds(), next)) {
      return;
    }
    this.personIds.set(next);
  }

  setStatusScope(scope: StatusScope): void {
    this.statusChoice.set(scope === this.statusDefault() ? '' : scope);
  }

  toggleMineOnly(): void {
    const selfId = this.selfPersonId();
    if (!selfId) return;
    if (this.isFilteringSelf()) {
      this.setPersonIds([]);
    } else {
      this.setPersonIds([selfId]);
    }
  }

  setCycle(cycleId: string): void {
    const id = normalizeParam(cycleId);
    this.cycleId.set(id);
    const cycle = this.scorecard.cycles().find((c) => c.id === id);
    if (cycle) {
      this.fromDate.set(cycle.startOn);
      this.toDate.set(cycle.endOn);
      this.yearCe.set(cycle.yearCe);
      if (cycle.teamIds.length === 1) {
        this.teamId.set(cycle.teamIds[0]!);
      }
    } else if (!id) {
      this.fromDate.set('');
      this.toDate.set('');
      this.yearCe.set(null);
    }
  }

  /** ใช้รอบที่แอดมินเปิดเป็นค่าเริ่มของระบบ */
  applySystemCycle(): void {
    const cycle = this.systemCycle();
    if (!cycle) {
      return;
    }
    this.setCycle(cycle.id);
  }

  setYear(yearRaw: string): void {
    const year = parseYear(yearRaw);
    this.yearCe.set(year);
    if (year != null) {
      this.fromDate.set(`${year}-01-01`);
      this.toDate.set(`${year}-12-31`);
      this.cycleId.set('');
    } else {
      this.fromDate.set('');
      this.toDate.set('');
    }
  }

  setFromDate(value: string): void {
    this.fromDate.set(isIsoDay(value) ? value : '');
  }

  setToDate(value: string): void {
    this.toDate.set(isIsoDay(value) ? value : '');
  }

  clear(): void {
    // ล้างตัวกรอง = กลับไปค่าเริ่มต้น「ทุกทีมในสิทธิ์」และลืมค่าที่เลือกไว้
    if (effectiveRole() !== 'member') {
      writeTeamPref(this.selfPersonId(), null);
    }
    this.teamId.set('');
    this.groupId.set('');
    if (effectiveRole() !== 'member') writeGroupPref(this.selfPersonId(), '');
    this.opProject.set('');
    this.opType.set('');
    this.priority.set('');
    this.track.set('All');
    this.setPersonIds([]);
    this.statusChoice.set('');
    this.cycleId.set('');
    this.fromDate.set('');
    this.toDate.set('');
    this.yearCe.set(null);
  }

  /** People in the team/track scope, whoever is picked in the person filter. */
  readonly teamPeopleIds = computed(() =>
    filterPeopleByWorkspace(
      this.scorecard.people(),
      { ...this.scope(), personId: '', personIds: [] },
      this.activeCycle(),
    ).map((p) => p.id),
  );

  applyToPeople(people: readonly Person[]): Person[] {
    return filterPeopleByWorkspace(people, this.scope(), this.activeCycle());
  }

  applyToTickets(tickets: readonly Ticket[], people: readonly Person[] = this.scorecard.people()): Ticket[] {
    return filterTicketsByWorkspace(tickets, people, this.scope(), this.activeCycle());
  }

  private applyFromParams(params: Params): void {
    let nextTeam = normalizeParam(params['teamId'] as string | undefined);
    const staleTeam = this.staleRouteTeam;
    this.staleRouteTeam = '';
    // ลิงก์ที่ออกจาก Workspace ทีมยังพก ?teamId= ของทีมนั้น — ใช้ค่าที่คืนไว้แทน
    if (staleTeam && !this.routeTeam && nextTeam === staleTeam) {
      nextTeam = this.teamId();
    }
    const nextGroup = normalizeParam(params['group'] as string | undefined);
    const nextProject = normalizeParam(params['project'] as string | undefined);
    const nextType = normalizeParam(params['type'] as string | undefined);
    const nextPriority = normalizeParam(params['priority'] as string | undefined);
    const nextPersonIds = parsePersonIds(params['person'] as string | undefined);
    const nextStatusScopeRaw = normalizeParam(params['statusScope'] as string | undefined).toLowerCase();
    const nextStatus: StatusScope | '' =
      nextStatusScopeRaw === 'unclosed' || nextStatusScopeRaw === 'closed' || nextStatusScopeRaw === 'all'
        ? nextStatusScopeRaw
        : '';
    const nextTrack = parseTrack(params['track'] as string | undefined);
    const nextCycle = normalizeParam(params['cycle'] as string | undefined);
    const nextFrom = isIsoDay(params['from'] as string | undefined) ? String(params['from']) : '';
    const nextTo = isIsoDay(params['to'] as string | undefined) ? String(params['to']) : '';
    const nextYear = parseYear(params['year'] as string | undefined);
    const urlHasFilter = !!(
      nextTeam ||
      nextGroup ||
      nextProject ||
      nextType ||
      nextPriority ||
      nextPersonIds.length > 0 ||
      nextStatus ||
      nextTrack !== 'All' ||
      nextCycle ||
      nextFrom ||
      nextTo ||
      nextYear != null
    );
    // ลิงก์เมนูไม่พก query — คงตัวกรองที่เก็บไว้ทั้งแอป (ไม่ตัดตามหน้า) แล้วเขียนกลับลง URL
    if (!urlHasFilter && this.hasStoredFilter()) {
      void this.patchUrl(this.filterQueryParams());
      return;
    }
    if (this.teamId() !== nextTeam) this.teamId.set(nextTeam);
    if (this.groupId() !== nextGroup) this.groupId.set(nextGroup);
    if (this.opProject() !== nextProject) this.opProject.set(nextProject);
    if (this.opType() !== nextType) this.opType.set(nextType);
    if (this.priority() !== nextPriority) this.priority.set(nextPriority);
    if (!samePersonIds(this.personIds(), nextPersonIds)) this.personIds.set(nextPersonIds);
    if (this.statusChoice() !== nextStatus) this.statusChoice.set(nextStatus);
    if (this.track() !== nextTrack) this.track.set(nextTrack);
    if (this.cycleId() !== nextCycle) this.cycleId.set(nextCycle);
    if (this.fromDate() !== nextFrom) this.fromDate.set(nextFrom);
    if (this.toDate() !== nextTo) this.toDate.set(nextTo);
    if (this.yearCe() !== nextYear) this.yearCe.set(nextYear);
  }

  private hasStoredFilter(): boolean {
    return (
      !!this.teamId() ||
      !!this.groupId() ||
      !!this.opProject() ||
      !!this.opType() ||
      !!this.priority() ||
      this.track() !== 'All' ||
      !!this.statusChoice() ||
      !!this.cycleId() ||
      !!this.fromDate() ||
      !!this.toDate() ||
      this.yearCe() != null
    );
  }

  private readQueryFromLocation(): Params {
    const tree = this.router.parseUrl(this.router.url);
    return tree.queryParams ?? {};
  }

  private async patchUrl(params: Params): Promise<void> {
    this.writingUrl = true;
    try {
      await this.router.navigate([], {
        queryParams: params,
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    } finally {
      this.writingUrl = false;
    }
  }
}
