import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { normalizeGitRepoRoles } from '../../../shared/domain/git-repo-mapping';
import { AccessRole, Level, Track } from '../../../shared/domain/models';
import {
  ProjectMembershipPrincipalType,
  hasModulePermission,
} from '../../../shared/domain/master-registry';
import {
  ProjectDetail,
  ProjectGitReleaseItem,
  ProjectGitSummary,
  ProjectStats,
} from '../../../shared/domain/project-detail';
import { managerCanEditPerson } from '../../../shared/domain/rbac';
import { computeEffectiveAllowedTeams, TeamVisibilityRule } from '../../../shared/domain/team-visibility';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { filterPeopleByWorkspace } from '../../../shared/domain/workspace-scope';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { derivedAccessFor, setAccessSource } from '../data/access-from-myproject.repo';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { compareByField, paginateItems, parseListQuery } from '../common/list-query';
import { APP_CONFIG, AppConfig } from '../config';
import { listGitBranches } from '../data/git.repo';
import {
  deleteProjectMembership,
  getPersonMembershipContext,
  getProjectMembershipCounts,
  listProjectMemberships,
  resolvePersonEffectivePermissions,
  syncProjectMembershipsFromOpenProject,
  upsertProjectMembership,
} from '../data/project-memberships.repo';
import {
  getPerson,
  listDepartments,
  listPeople,
  listTeams,
  upsertDepartment,
  upsertPerson,
  upsertTeam,
} from '../data/people.repo';
import { deleteSessionsByPerson } from '../data/sessions.repo';
import {
  connectionToken,
  getConnection,
  getSettings,
  saveSettings,
  updateSettingsTransactional,
} from '../data/settings.repo';
import { OpenProjectCatalogEntry } from '../data/types';
import type {
  ProjectEditFormResponse,
  ProjectFieldEdits,
  ProjectOverviewResponse,
  ProjectSaveResponse,
} from '../../../shared/domain/project-overview';
import { getVisibilityConfig, setTeamVisibilityMatrix, setUserAllowedTeams } from '../data/visibility.repo';
import { listTrackingGroupRows } from '../data/master-registry.repo';
import { TrackingGroup, visibleTrackingGroups } from '../../../shared/domain/tracking-groups';
import { Db } from '../db/db.service';
import { mapPool } from '../common/ttl-cache';
import { GitLabClient } from '../integrations/gitlab/gitlab.client';
import { resolveGitLabConnection } from '../integrations/gitlab/gitlab-resolver';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';

export interface AuditLogDto {
  id: number;
  actorId: string | null;
  actorName: string;
  action: string;
  target: string | null;
  detail: string;
  createdAt: string;
}

@Controller('api/org')
export class OrgController {
  constructor(
    private readonly db: Db,
    private readonly opSync: OpenProjectSyncService,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  async org(@Req() req: AuthedRequest) {
    const [departments, teams, people, visibility] = await Promise.all([
      listDepartments(this.db),
      listTeams(this.db),
      listPeople(this.db),
      getVisibilityConfig(this.db),
    ]);
    const allowedTeams = req.authUser?.person
      ? computeEffectiveAllowedTeams(req.authUser.person, visibility)
      : null;
    const scopedPeople =
      allowedTeams === null
        ? people
        : filterPeopleByWorkspace(people, { allowedTeams });
    return { departments, teams, people: scopedPeople };
  }

  /**
   * กลุ่มผู้ใช้จาก myProject (เช่น RD-FrontEnd) สำหรับตัวกรอง「เลือกคน」 — สมาชิกตัดเหลือเฉพาะคนที่ผู้ดูเห็นอยู่แล้ว
   * จึงไม่ได้ให้สิทธิ์เห็นใครเพิ่ม · กลุ่มที่แอดมินปิดใน Master Registry ไม่แสดง
   */
  @Get('tracking-groups')
  async listTrackingGroups(@Req() req: AuthedRequest): Promise<{ ok: true; groups: TrackingGroup[] }> {
    const ctx = await this.scope.resolve(req.authUser);
    const rows = await listTrackingGroupRows(this.db);
    return { ok: true, groups: visibleTrackingGroups(rows, ctx.allowedPersonIds) };
  }

  /** รายชื่อคนแบบแบ่งหน้า (directory ระยะยาว) */
  @Get('people')
  async listPeoplePaged(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('teamId') teamId?: string,
    @Query('track') track?: string,
    @Query('active') active?: string,
  ) {
    const listQuery = parseListQuery(
      { q, page, pageSize, sort, dir, teamId, track, active },
      { defaultSort: 'nickname', defaultDir: 'asc', defaultPageSize: 25 },
    );
    const includeInactive = listQuery.active === 'inactive' || listQuery.active === 'all';
    const [people, visibility] = await Promise.all([
      listPeople(this.db, !includeInactive),
      getVisibilityConfig(this.db),
    ]);
    const allowedTeams = req.authUser?.person
      ? computeEffectiveAllowedTeams(req.authUser.person, visibility)
      : null;
    let scoped =
      allowedTeams === null
        ? [...people]
        : filterPeopleByWorkspace(people, { allowedTeams });

    if (listQuery.teamId) {
      if (allowedTeams !== null && !allowedTeams.includes(listQuery.teamId)) {
        throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงข้อมูลทีมนี้');
      }
      scoped = scoped.filter((p) => p.teamId === listQuery.teamId);
    }
    if (listQuery.track && listQuery.track !== 'All') {
      scoped = scoped.filter((p) => String(p.track) === listQuery.track);
    }
    if (listQuery.active === 'inactive') {
      scoped = scoped.filter((p) => p.active === false);
    } else if (listQuery.active === 'active') {
      scoped = scoped.filter((p) => p.active !== false);
    }
    if (listQuery.q) {
      const needle = listQuery.q.toLowerCase();
      scoped = scoped.filter(
        (p) =>
          p.id.toLowerCase().includes(needle) ||
          p.nickname.toLowerCase().includes(needle) ||
          (p.role ?? '').toLowerCase().includes(needle) ||
          (p.jobTitle ?? '').toLowerCase().includes(needle),
      );
    }

    const sortField = listQuery.sort || 'nickname';
    scoped = scoped
      .slice()
      .sort((a, b) => compareByField(a, b, sortField, listQuery.dir));

    const forcedPaging = { ...listQuery, pagingRequested: true };
    const pageResult = paginateItems(scoped, forcedPaging);
    return {
      ...pageResult,
      people: pageResult.items,
      result: pageResult.items,
      count: pageResult.total,
    };
  }

  /** What this person's myProject roles give, for the person editor. */
  @Roles('admin', 'executive', 'manager')
  @Get('people/:id/access-from-roles')
  async personAccessFromRoles(@Param('id') id: string) {
    const person = await getPerson(this.db, id);
    if (!person) return { ok: false, message: 'ไม่พบพนักงาน' };
    const derived = await derivedAccessFor(this.db, id);
    return { ok: true, accessSource: person.accessSource ?? 'myproject', current: person.access ?? 'member', derived };
  }

  @Roles('admin', 'executive', 'manager')
  @Put('people/:id')
  async updatePerson(
    @Param('id') id: string,
    @Body()
    body: {
      access?: AccessRole;
      level?: Level;
      track?: Track;
      teamId?: string | null;
      active?: boolean;
      gitlabUsername?: string | null;
      openprojectUserId?: number | null;
      managerId?: string | null;
      allowedTeams?: string[];
      /** 'myproject' = stop the manual override and follow myProject roles again. */
      accessSource?: 'manual' | 'myproject';
    },
    @Req() req: AuthedRequest,
  ) {
    const callerRole = req.authUser?.access ?? 'member';
    if (callerRole === 'executive') {
      return { ok: false, message: 'ผู้บริหารดูภาพรวมได้อย่างเดียว แก้ไขข้อมูลพนักงานไม่ได้' };
    }
    const existing = await getPerson(this.db, id);
    if (!existing) {
      return { ok: false, message: 'ไม่พบพนักงาน' };
    }
    if (callerRole === 'manager') {
      const callerId = req.authUser?.person.id ?? '';
      if (!managerCanEditPerson(callerId, existing, await listTeams(this.db))) {
        return { ok: false, message: 'ผู้จัดการแก้ไขได้เฉพาะพนักงานที่รายงานตรงหรืออยู่ในทีมที่ตนเป็นหัวหน้า' };
      }
      if (body.access === 'admin' || body.access === 'executive') {
        return { ok: false, message: 'ผู้จัดการไม่สามารถแต่งตั้งสิทธิ์ระดับ Admin หรือ Executive ได้' };
      }
    }
    const followMyProject = body.accessSource === 'myproject';
    const derived = followMyProject ? await derivedAccessFor(this.db, id) : null;
    const nextAccess: AccessRole = derived
      ? derived.access
      : body.access === 'admin' ||
          body.access === 'executive' ||
          body.access === 'manager' ||
          body.access === 'lead' ||
          body.access === 'member'
        ? body.access
        : (existing.access ?? 'member');
    if (callerRole === 'manager' && derived && (nextAccess === 'admin' || nextAccess === 'executive')) {
      return { ok: false, message: 'ผู้จัดการไม่สามารถแต่งตั้งสิทธิ์ระดับ Admin หรือ Executive ได้' };
    }
    // An admin choosing an access by hand pins it; syncing myProject roles no longer changes it.
    const nextSource: 'manual' | 'myproject' | null = followMyProject
      ? 'myproject'
      : body.access !== undefined && nextAccess !== (existing.access ?? 'member')
        ? 'manual'
        : null;
    const nextLevel: Level =
      body.level === 'Senior' || body.level === 'Mid' || body.level === 'Junior' || body.level === 'FirstMonth'
        ? body.level
        : existing.level;
    const nextTrack: Track =
      body.track === 'Implement' ||
      body.track === 'RD' ||
      body.track === 'IMP' ||
      body.track === 'RND' ||
      body.track === 'QA' ||
      body.track === 'UXBA' ||
      body.track === 'SUP' ||
      body.track === 'INFRA'
        ? body.track
        : existing.track;

    const saved = await this.db.tx(async (tx) => {
      const person = await upsertPerson(tx, {
        ...existing,
        access: nextAccess,
        level: nextLevel,
        track: nextTrack,
        teamId: body.teamId !== undefined ? (body.teamId ? body.teamId.trim() : null) : existing.teamId,
        active: body.active !== undefined ? Boolean(body.active) : (existing.active ?? true),
        managerId:
          body.managerId !== undefined ? (body.managerId ? body.managerId.trim() : null) : existing.managerId,
        gitlabUsername:
          body.gitlabUsername !== undefined ? body.gitlabUsername?.trim() || null : existing.gitlabUsername,
        openprojectUserId:
          body.openprojectUserId !== undefined ? body.openprojectUserId : existing.openprojectUserId,
      });
      if (Array.isArray(body.allowedTeams)) {
        await setUserAllowedTeams(tx, id, body.allowedTeams);
      }
      if (nextSource) {
        await setAccessSource(tx, id, nextSource);
      }
      if (nextAccess !== (existing.access ?? 'member')) {
        await deleteSessionsByPerson(tx, id);
      }
      return person;
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'person.update_access', id, {
      access: nextAccess,
      ...(nextSource ? { accessSource: nextSource } : {}),
      ...(derived ? { fromRole: derived.fromRole } : {}),
      level: nextLevel,
      track: nextTrack,
      managerId: saved.managerId,
      gitlabUsername: saved.gitlabUsername,
      allowedTeams: body.allowedTeams,
    });
    this.scope.invalidateCache();
    return { ok: true, person: nextSource ? { ...saved, accessSource: nextSource } : saved };
  }

  @Get('structure')
  async getStructure() {
    const [departments, teams, people, settings] = await Promise.all([
      listDepartments(this.db),
      listTeams(this.db),
      listPeople(this.db, false),
      getSettings(this.db),
    ]);

    const company = {
      name: 'myHR Information Technology Co., Ltd.',
      workHoursPerDay: settings.hoursPerMd,
      workDaysPerWeek: 5,
      standardQuota: {
        Senior: Number(settings.weeklyQuotas?.Senior ?? 3.5),
        Mid: Number(settings.weeklyQuotas?.Mid ?? 4),
        Junior: Number(settings.weeklyQuotas?.Junior ?? 3),
        FirstMonth: Number(settings.weeklyQuotas?.FirstMonth ?? 2),
      },
      headquarters: 'Bangkok, Thailand',
    };

    return {
      company,
      departments,
      teams,
      peopleCount: people.length,
      activePeopleCount: people.filter((p) => p.active).length,
    };
  }

  @Roles('admin')
  @Post('departments')
  async createOrUpdateDepartment(
    @Body() body: { id: string; name: string },
    @Req() req: AuthedRequest,
  ) {
    const cleanId = body.id?.trim();
    const cleanName = body.name?.trim();
    if (!cleanId || !cleanName) {
      return { ok: false, message: 'รหัสและชื่อแผนกห้ามว่าง' };
    }
    await upsertDepartment(this.db, { id: cleanId, name: cleanName });
    await this.db.audit(req.authUser?.person.id ?? null, 'org.upsert_department', cleanId, {
      name: cleanName,
    });
    this.scope.invalidateCache();
    return { ok: true, department: { id: cleanId, name: cleanName } };
  }

  @Roles('admin', 'manager')
  @Post('teams')
  async createOrUpdateTeam(
    @Body() body: { id: string; departmentId: string; name: string; leadId?: string | null },
    @Req() req: AuthedRequest,
  ) {
    const cleanId = body.id?.trim();
    const cleanDept = body.departmentId?.trim();
    const cleanName = body.name?.trim();
    if (!cleanId || !cleanDept || !cleanName) {
      return { ok: false, message: 'รหัสทีม แผนก และชื่อทีมห้ามว่าง' };
    }
    await upsertTeam(this.db, {
      id: cleanId,
      departmentId: cleanDept,
      name: cleanName,
      leadId: body.leadId ? body.leadId.trim() : null,
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'org.upsert_team', cleanId, {
      departmentId: cleanDept,
      name: cleanName,
      leadId: body.leadId,
    });
    this.scope.invalidateCache();
    return {
      ok: true,
      team: { id: cleanId, departmentId: cleanDept, name: cleanName, leadId: body.leadId ?? null },
    };
  }

  @Roles('admin')
  @Get('visibility')
  async getVisibility() {
    return getVisibilityConfig(this.db);
  }

  @Roles('admin')
  @Put('visibility/matrix')
  async updateVisibilityMatrix(
    @Body() body: { matrix: TeamVisibilityRule[] },
    @Req() req: AuthedRequest,
  ) {
    const matrix = Array.isArray(body.matrix) ? body.matrix : [];
    const saved = await this.db.tx((tx) => setTeamVisibilityMatrix(tx, matrix));
    this.scope.invalidateCache();
    await this.db.audit(req.authUser?.person.id ?? null, 'visibility.update_matrix', null, {
      rulesCount: saved.length,
    });
    return { ok: true, matrix: saved };
  }

  @Roles('admin')
  @Put('visibility/user/:id')
  async updateUserAllowedTeams(
    @Param('id') id: string,
    @Body() body: { allowedTeams: string[] },
    @Req() req: AuthedRequest,
  ) {
    const teams = Array.isArray(body.allowedTeams) ? body.allowedTeams : [];
    const saved = await this.db.tx((tx) => setUserAllowedTeams(tx, id, teams));
    this.scope.invalidateCache();
    await this.db.audit(req.authUser?.person.id ?? null, 'visibility.update_user', id, {
      allowedTeams: saved,
    });
    return { ok: true, allowedTeams: saved };
  }

  @Roles('admin')
  @Get('audit-logs')
  async auditLogs(
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
  ): Promise<{
    logs: AuditLogDto[];
    items: AuditLogDto[];
    result: AuditLogDto[];
    count: number;
    total: number;
    page: number;
    pageSize: number;
  }> {
    const listQuery = parseListQuery(
      { q, page, pageSize, sort, dir },
      { defaultSort: 'id', defaultDir: 'desc', defaultPageSize: 25 },
    );
    const sortField =
      listQuery.sort === 'createdAt' || listQuery.sort === 'at'
        ? 'a.at'
        : listQuery.sort === 'actorName'
          ? 'p.nickname'
          : listQuery.sort === 'action'
            ? 'a.action'
            : listQuery.sort === 'target'
              ? 'a.target'
              : 'a.id';
    const orderDir = listQuery.dir === 'asc' ? 'ASC' : 'DESC';
    const needle = listQuery.q.toLowerCase();
    const params: unknown[] = [];
    let whereSql = '';
    if (needle) {
      params.push(`%${needle}%`);
      whereSql = `WHERE (
        COALESCE(a.action, '') ILIKE $1
        OR COALESCE(a.target, '') ILIKE $1
        OR COALESCE(p.nickname, '') ILIKE $1
        OR COALESCE(a.detail::text, '') ILIKE $1
      )`;
    }
    const countRows = await this.db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM audit_log a
       LEFT JOIN people p ON p.id = a.actor_id
       ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);
    const pageCount = Math.max(1, Math.ceil(total / listQuery.pageSize));
    const safePage = Math.min(listQuery.page, pageCount);
    const offset = (safePage - 1) * listQuery.pageSize;
    const limitParam = params.length + 1;
    const offsetParam = params.length + 2;
    const rows = await this.db.query<{
      id: number;
      actor_id: string | null;
      actor_name: string | null;
      action: string;
      target: string | null;
      detail: unknown;
      created_at: Date | string;
    }>(
      `SELECT a.id, a.actor_id, p.nickname AS actor_name, a.action, a.target, a.detail, a.at AS created_at
       FROM audit_log a
       LEFT JOIN people p ON p.id = a.actor_id
       ${whereSql}
       ORDER BY ${sortField} ${orderDir}
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      [...params, listQuery.pageSize, offset],
    );
    const items = rows.map((row) => ({
      id: Number(row.id),
      actorId: row.actor_id,
      actorName: row.actor_name ?? row.actor_id ?? 'ระบบ',
      action: row.action,
      target: row.target,
      detail: typeof row.detail === 'string' ? row.detail : JSON.stringify(row.detail ?? {}),
      createdAt:
        row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? ''),
    }));
    return {
      logs: items,
      items,
      result: items,
      count: total,
      total,
      page: safePage,
      pageSize: listQuery.pageSize,
    };
  }

  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  @Get('projects')
  async listProjects(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('teamId') teamId?: string,
    @Query('active') active?: string,
    @Query('mine') mine?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const listQuery = parseListQuery(
      { q, page, pageSize, sort, dir, teamId, active },
      { defaultSort: 'name', defaultDir: 'asc', defaultPageSize: 12 },
    );
    const wantMine = mine === 'true' || mine === '1';
    const [settings, membershipCtx, membershipCounts, myTicketRows] = await Promise.all([
      getSettings(this.db),
      getPersonMembershipContext(this.db, ctx.selfId),
      getProjectMembershipCounts(this.db),
      wantMine
        ? this.db.query<{ project_key: string }>(
            `SELECT DISTINCT project_key
             FROM work_items
             WHERE project_key IS NOT NULL
               AND (NULLIF(data->>'assigneeId', '') = $1 OR NULLIF(data->>'currentAssigneeId', '') = $1)`,
            [ctx.selfId],
          )
        : Promise.resolve([]),
    ]);
    const myTicketProjectKeys = new Set(myTicketRows.map((r) => r.project_key).filter(Boolean));
    const catalog = settings.openprojectProjectCatalog ?? [];

    const stats = await this.db.query<{
      project_key: string;
      total: string | number;
      closed: string | number;
      open_count: string | number;
      overdue_count: string | number;
      closed_est: string | number;
      total_est: string | number;
      next_due: string | null;
    }>(
      `SELECT
         project_key,
         COUNT(id) AS total,
         COUNT(id) FILTER (WHERE closed = true) AS closed,
         COUNT(id) FILTER (WHERE closed = false) AS open_count,
         COUNT(id) FILTER (WHERE closed = false AND COALESCE(first_due_on, due_on) < $1) AS overdue_count,
         COALESCE(SUM(CASE WHEN closed THEN COALESCE(estimate_md, 0) ELSE 0 END), 0) AS closed_est,
         COALESCE(SUM(COALESCE(estimate_md, 0)), 0) AS total_est,
         MIN(
           CASE
             WHEN closed = false AND COALESCE(first_due_on, due_on) >= $1 THEN COALESCE(first_due_on, due_on)
             ELSE NULL
           END
         ) AS next_due
       FROM work_items
       GROUP BY 1`,
      [todayInBangkok()],
    );

    type ProjectAgg = {
      total: number;
      closed: number;
      open: number;
      overdue: number;
      closedEst: number;
      totalEst: number;
      nextDue: string | null;
    };
    const statsMap = new Map<string, ProjectAgg>();
    for (const row of stats) {
      if (!row.project_key) continue;
      statsMap.set(row.project_key, {
        total: Number(row.total) || 0,
        closed: Number(row.closed) || 0,
        open: Number(row.open_count) || 0,
        overdue: Number(row.overdue_count) || 0,
        closedEst: Number(row.closed_est) || 0,
        totalEst: Number(row.total_est) || 0,
        nextDue: row.next_due || null,
      });
    }

    const assignees = await this.db.query<{
      project_key: string;
      assignee_id: string;
    }>(
      `SELECT project_key, assignee_id FROM (
         SELECT
           project_key,
           NULLIF(data->>'assigneeId', '') AS assignee_id,
           ROW_NUMBER() OVER (
             PARTITION BY project_key
             ORDER BY id
           ) AS rn
         FROM work_items
         WHERE closed = false
           AND NULLIF(data->>'assigneeId', '') IS NOT NULL
       ) ranked
       WHERE rn <= 5`,
    );

    const assigneeMap = new Map<string, string[]>();
    for (const row of assignees) {
      if (!row.project_key || !row.assignee_id) continue;
      const list = assigneeMap.get(row.project_key) ?? [];
      if (!list.includes(row.assignee_id)) {
        list.push(row.assignee_id);
      }
      assigneeMap.set(row.project_key, list);
    }

    const emptyAgg = (): ProjectAgg => ({
      total: 0,
      closed: 0,
      open: 0,
      overdue: 0,
      closedEst: 0,
      totalEst: 0,
      nextDue: null,
    });
    const resolveAgg = (p: OpenProjectCatalogEntry): ProjectAgg =>
      statsMap.get(String(p.id)) ??
      statsMap.get(p.identifier) ??
      statsMap.get(p.name) ??
      emptyAgg();

    let projectsWithStats: OpenProjectCatalogEntry[] = catalog
      .filter((p) => {
        if (ctx.isAdmin || ctx.access === 'executive' || ctx.allowedTeams === null) return true;
        const assigned = p.assignedTeamIds ?? [];
        if (assigned.length === 0) return true;
        if (assigned.some((t) => ctx.allowedTeams!.includes(t))) return true;
        return membershipCtx.memberProjectIds.has(p.id);
      })
      .map((p) => {
        const agg = resolveAgg(p);
        const rawProgress =
          agg.totalEst > 0
            ? Math.round((agg.closedEst / agg.totalEst) * 100)
            : agg.total > 0
              ? Math.round((agg.closed / agg.total) * 100)
              : 0;
        const progressPercent =
          agg.closed < agg.total && rawProgress >= 100 ? 99 : rawProgress;
        const sampleAssigneeIds =
          assigneeMap.get(String(p.id)) ??
          assigneeMap.get(p.identifier) ??
          assigneeMap.get(p.name) ??
          [];
        return {
          ...p,
          activeTicketsCount: agg.open,
          totalTickets: agg.total,
          closedTicketsCount: agg.closed,
          overdueTicketsCount: agg.overdue,
          progressPercent,
          sampleAssigneeIds,
          nextDueOn: agg.nextDue,
          membershipCount: membershipCounts.get(p.id)?.total ?? 0,
          assignedTeamIds: Array.isArray(p.assignedTeamIds) ? p.assignedTeamIds : [],
        };
      });

    if (listQuery.active === 'active') {
      projectsWithStats = projectsWithStats.filter((p) => p.active !== false);
    } else if (listQuery.active === 'inactive') {
      projectsWithStats = projectsWithStats.filter((p) => p.active === false);
    }

    if (listQuery.teamId) {
      projectsWithStats = projectsWithStats.filter((p) =>
        (p.assignedTeamIds ?? []).includes(listQuery.teamId!),
      );
    }

    if (wantMine) {
      projectsWithStats = projectsWithStats.filter(
        (p) =>
          membershipCtx.memberProjectIds.has(p.id) ||
          myTicketProjectKeys.has(String(p.id)) ||
          (p.identifier && myTicketProjectKeys.has(p.identifier)) ||
          (p.name && myTicketProjectKeys.has(p.name)),
      );
    }

    if (listQuery.q) {
      const needle = listQuery.q.toLowerCase();
      projectsWithStats = projectsWithStats.filter(
        (p) =>
          (p.identifier || '').toLowerCase().includes(needle) ||
          (p.name || '').toLowerCase().includes(needle),
      );
    }

    const sortField = listQuery.sort || 'name';
    const allowedSort = new Set([
      'name',
      'identifier',
      'active',
      'activeTicketsCount',
      'totalTickets',
      'closedTicketsCount',
      'progressPercent',
      'membershipCount',
      'nextDueOn',
      'id',
    ]);
    const safeSort = allowedSort.has(sortField) ? sortField : 'name';
    projectsWithStats = projectsWithStats
      .slice()
      .sort((a, b) => compareByField(a, b, safeSort, listQuery.dir));

    // บังคับแบ่งหน้าเสมอ (ไม่คืนทั้งแคตตาล็อกแม้ client ไม่ส่ง page)
    const pageResult = paginateItems(projectsWithStats, listQuery);
    const activeCount = projectsWithStats.filter((p) => p.active !== false).length;
    const openTickets = projectsWithStats.reduce((sum, p) => sum + (p.activeTicketsCount ?? 0), 0);
    const overdueTickets = projectsWithStats.reduce((sum, p) => sum + (p.overdueTicketsCount ?? 0), 0);
    const unassignedTeams = projectsWithStats.filter(
      (p) => !p.assignedTeamIds || p.assignedTeamIds.length === 0,
    ).length;

    return {
      ...pageResult,
      projects: pageResult.items,
      result: pageResult.items,
      count: pageResult.total,
      summary: {
        totalProjects: projectsWithStats.length,
        activeProjects: activeCount,
        totalActiveTickets: openTickets,
        totalOverdueTickets: overdueTickets,
        unassignedTeamsCount: unassignedTeams,
      },
    };
  }

  /** Catalog project the caller may open (team scope, or a direct project membership); null = not found. */
  private async projectForViewer(
    id: string,
    ctx: Awaited<ReturnType<VisibilityScopeService['resolve']>>,
  ): Promise<OpenProjectCatalogEntry | null> {
    const settings = await getSettings(this.db);
    const catalog = settings.openprojectProjectCatalog ?? [];
    const project = catalog.find((p) => String(p.id) === id || p.identifier === id);
    if (!project) {
      return null;
    }
    const assignedTeams = project.assignedTeamIds ?? [];
    if (
      !ctx.isAdmin &&
      ctx.access !== 'executive' &&
      ctx.allowedTeams !== null &&
      assignedTeams.length > 0 &&
      !assignedTeams.some((t) => ctx.allowedTeams!.includes(t))
    ) {
      const mCtx = await getPersonMembershipContext(this.db, ctx.selfId);
      if (!mCtx.memberProjectIds.has(project.id)) {
        throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงโปรเจกต์นอกขอบเขตทีม');
      }
    }
    return project;
  }

  /**
   * Project overview read live from myProject (status, description, attributes, phases).
   * Customer contact phone / e-mail only for admin, executive, manager and lead.
   */
  @Get('projects/:id/op-overview')
  async getProjectOpOverview(@Param('id') id: string, @Req() req: AuthedRequest): Promise<ProjectOverviewResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const project = await this.projectForViewer(id, ctx);
    if (!project) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }
    const seesContacts = ctx.isAdmin || ['executive', 'manager', 'lead'].includes(String(ctx.access));
    const overview = await this.opSync.getProjectOverview(Number(project.id), !seesContacts);
    return { ...overview, canEdit: this.canEditOpProject(ctx) };
  }

  /** Editing a project in myProject from this app: admin, manager and lead. */
  private canEditOpProject(ctx: Awaited<ReturnType<VisibilityScopeService['resolve']>>): boolean {
    return ctx.isAdmin || ctx.access === 'manager' || ctx.access === 'lead';
  }

  /** Editable myProject fields of a project with their current values. */
  @Get('projects/:id/op-edit-form')
  async getProjectOpEditForm(@Param('id') id: string, @Req() req: AuthedRequest): Promise<ProjectEditFormResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const project = await this.projectForViewer(id, ctx);
    if (!project) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }
    if (!this.canEditOpProject(ctx)) {
      throw new ForbiddenException('แก้ข้อมูลโปรเจกต์ได้เฉพาะผู้ดูแลระบบ ผู้จัดการ และหัวหน้าทีม');
    }
    return this.opSync.getProjectEditForm(Number(project.id));
  }

  /** Saves edited project fields to myProject (checked with myProject first; dryRun only checks). */
  @Patch('projects/:id/op-fields')
  async saveProjectOpFields(
    @Param('id') id: string,
    @Body() body: { edits?: ProjectFieldEdits; dryRun?: boolean },
    @Req() req: AuthedRequest,
  ): Promise<ProjectSaveResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const project = await this.projectForViewer(id, ctx);
    if (!project) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }
    if (!this.canEditOpProject(ctx)) {
      throw new ForbiddenException('แก้ข้อมูลโปรเจกต์ได้เฉพาะผู้ดูแลระบบ ผู้จัดการ และหัวหน้าทีม');
    }
    const edits = body?.edits;
    if (!edits || typeof edits !== 'object' || Array.isArray(edits)) {
      throw new BadRequestException('edits ต้องเป็น object');
    }
    const dryRun = body.dryRun === true;
    const result = await this.opSync.saveProjectFields(Number(project.id), edits, dryRun);
    if (result.ok && !dryRun) {
      await this.db.audit(ctx.selfId, 'project.op_fields', String(project.id), { fields: result.changed ?? [] });
    }
    return result;
  }

  @Get('projects/:id')
  async getProjectDetail(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const project = await this.projectForViewer(id, ctx);
    if (!project) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }

    const projectIdStr = String(project.id);
    const projectIdent = project.identifier;

    // Query work items for this project
    const rawItems = await this.db.query<{
      id: string;
      closed: boolean;
      assignee_id: string | null;
      data: any;
    }>(
      `SELECT id, closed, assignee_id, data FROM work_items
       WHERE data->>'opProject' = $1 OR data->>'opProject' = $2 OR data->>'opProject' = $3
          OR data->>'project' = $1 OR data->>'project' = $2
          OR (COALESCE(data->>'opProject', '') = '' AND data->>'module' = $3)`,
      [projectIdStr, projectIdent, project.name],
    );
    const items =
      ctx.isAdmin || ctx.allowedPersonIds === null
        ? rawItems
        : rawItems.filter((item) => {
            const aid = (item.assignee_id ?? item.data?.assigneeId ?? '').trim();
            return !aid || ctx.allowedPersonIds!.has(aid);
          });

    let totalEstimateMd = 0;
    let totalActualMd = 0;
    let closedEstimateMd = 0;
    let blockerCount = 0;
    let defectCount = 0;
    let blockerDefectCount = 0;

    const stageMap = new Map<string, { count: number; delayedCount: number }>();
    const trackMap = new Map<string, { count: number; estimateMd: number; actualMd: number }>();
    const agingTickets: {
      id: string;
      subject: string;
      status: string;
      ageDays: number;
      assigneeName: string;
      assigneeId?: string;
    }[] = [];

    const now = Date.now();

    for (const item of items) {
      const d = item.data || {};
      const est = Number(d.estimateMd) || 0;
      const act = Number(d.actualMd) || 0;
      totalEstimateMd += est;
      totalActualMd += act;
      if (item.closed) {
        closedEstimateMd += est;
      }

      const blocked = d.isBlocked === true || d.isBlocked === 'true';
      const defect = Boolean(d.bugCause) || d.exceptionTag === 'BUG';
      if (blocked) {
        blockerCount++;
      }

      if (defect) {
        defectCount++;
      }

      if (blocked || defect) {
        blockerDefectCount++;
      }

      const status = d.workflowStatus || d.status || (item.closed ? 'Done' : 'Backlog');
      const stageEntry = stageMap.get(status) ?? { count: 0, delayedCount: 0 };
      stageEntry.count++;

      const createdStr = d.createdAt || d.startDate;
      let ageDays = 0;
      if (createdStr) {
        const diffMs = now - new Date(createdStr).getTime();
        ageDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
      }
      if (!item.closed && ageDays > 5) {
        stageEntry.delayedCount++;
      }
      stageMap.set(status, stageEntry);

      const track = d.track || 'Implement';
      const trackEntry = trackMap.get(track) ?? { count: 0, estimateMd: 0, actualMd: 0 };
      trackEntry.count++;
      trackEntry.estimateMd += est;
      trackEntry.actualMd += act;
      trackMap.set(track, trackEntry);

      if (!item.closed) {
        agingTickets.push({
          id: item.id,
          subject: d.subject || d.title || item.id,
          status,
          ageDays,
          assigneeName: d.assigneeName || d.assignee || 'ยังไม่มอบหมาย',
          assigneeId: d.assigneeId,
        });
      }
    }

    agingTickets.sort((a, b) => b.ageDays - a.ageDays);

    const closedItemsCount = items.filter((i) => i.closed).length;
    const rawProgress =
      totalEstimateMd > 0
        ? Math.round((closedEstimateMd / totalEstimateMd) * 100)
        : items.length > 0
          ? Math.round((closedItemsCount / items.length) * 100)
          : 0;
    const progressPercent =
      closedItemsCount < items.length && rawProgress >= 100 ? 99 : rawProgress;

    const stageLabels: Record<string, string> = {
      Backlog: 'รอดำเนินการ',
      'In Progress': 'กำลังพัฒนา',
      'Ready for QA': 'รอทดสอบ QA',
      'In QA': 'กำลังทดสอบ QA',
      Done: 'เสร็จสิ้น',
    };

    const stageDistribution = ['Backlog', 'In Progress', 'Ready for QA', 'In QA', 'Done'].map((st) => {
      const entry = stageMap.get(st) ?? { count: 0, delayedCount: 0 };
      return {
        status: st,
        label: stageLabels[st] ?? st,
        count: entry.count,
        delayedCount: entry.delayedCount,
      };
    });

    const trackLabels: Record<string, string> = {
      Implement: 'Implement (พัฒนาหลัก)',
      IMP: 'Implement (พัฒนาหลัก)',
      RD: 'R&D (วิจัยนวัตกรรม)',
      RND: 'R&D (วิจัยนวัตกรรม)',
      QA: 'QA (ทดสอบคุณภาพ)',
      UXBA: 'UX/BA (ออกแบบ/วิเคราะห์)',
      SUP: 'Support (ซัพพอร์ต)',
      INFRA: 'Infra (โครงสร้างพื้นฐาน)',
    };

    const trackBreakdown = Array.from(trackMap.entries()).map(([trk, val]) => ({
      track: trk,
      label: trackLabels[trk] ?? trk,
      count: val.count,
      estimateMd: Math.round(val.estimateMd * 100) / 100,
      actualMd: Math.round(val.actualMd * 100) / 100,
    }));

    const stats: ProjectStats = {
      totalTickets: items.length,
      activeWipCount: items.filter((i) => !i.closed).length,
      closedTicketsCount: items.filter((i) => i.closed).length,
      totalEstimateMd: Math.round(totalEstimateMd * 100) / 100,
      totalActualMd: Math.round(totalActualMd * 100) / 100,
      progressPercent,
      blockerCount,
      defectCount,
      blockerDefectCount,
      stageDistribution,
      trackBreakdown,
      agingTickets: agingTickets.slice(0, 10),
    };

    const detail: ProjectDetail = {
      id: project.id,
      identifier: project.identifier,
      name: project.name,
      active: project.active !== false,
      assignedTeamIds: project.assignedTeamIds ?? [],
      gitRepoIds: project.gitRepoIds ?? [],
      gitRepoNames: project.gitRepoNames ?? [],
      gitRepoRoles: project.gitRepoRoles ?? {},
      stats,
    };

    const myProjectAccess = await resolvePersonEffectivePermissions(
      this.db,
      ctx.selfId,
      project.id,
    );

    return { ok: true, project: detail, myProjectAccess };
  }

  @Get('projects/:id/git-summary')
  async getProjectGitSummary(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const settings = await getSettings(this.db);
    const catalog = settings.openprojectProjectCatalog ?? [];
    const project = catalog.find((p) => String(p.id) === id || p.identifier === id);

    if (!project) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }
    const assignedTeams = project.assignedTeamIds ?? [];
    if (
      !ctx.isAdmin &&
      ctx.access !== 'executive' &&
      ctx.allowedTeams !== null &&
      assignedTeams.length > 0 &&
      !assignedTeams.some((t) => ctx.allowedTeams!.includes(t))
    ) {
      const mCtx = await getPersonMembershipContext(this.db, ctx.selfId);
      if (!mCtx.memberProjectIds.has(project.id)) {
        throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงโปรเจกต์นอกขอบเขตทีม');
      }
    }

    const repoIdStrs = (project.gitRepoIds ?? []).map(String).filter(Boolean);
    const repoNames = project.gitRepoNames ?? [];
    const repoIds = repoIdStrs.map(Number).filter((n) => !Number.isNaN(n));
    const rawBranches =
      repoIds.length > 0
        ? await listGitBranches(this.db, { projectId: repoIds })
        : [];
    const allBranches =
      ctx.isAdmin || ctx.allowedPersonIds === null
        ? rawBranches
        : rawBranches.filter((b) => !b.personId || ctx.allowedPersonIds!.has(b.personId));
    const branches = allBranches.slice(0, 200);

    const gitlab = await this.resolveGitLabClient();
    const baseUrl = (gitlab?.baseUrl || this.config.gitlab.url || '').replace(/\/+$/, '');

    const mappedRepos: ProjectGitSummary['mappedRepos'] = repoIdStrs.map((repoId, idx) => {
      const fallbackName = repoNames[idx]?.trim() || repoId;
      return {
        id: repoId,
        name: fallbackName,
        path: fallbackName,
        webUrl: baseUrl && fallbackName.includes('/') ? `${baseUrl}/${fallbackName}` : '',
      };
    });

    const releases: ProjectGitReleaseItem[] = [];
    const latestPipelines: ProjectGitSummary['latestPipelines'] = [];
    const openMrs: ProjectGitSummary['openMrs'] = [];

    if (gitlab && repoIdStrs.length > 0) {
      await mapPool(repoIdStrs, 3, async (repoId, idx) => {
        const fallbackName = repoNames[idx]?.trim() || repoId;
        const catalogLooksComplete = fallbackName.includes('/') && Boolean(mappedRepos[idx]?.webUrl);
        try {
          let name = fallbackName;
          let path = fallbackName;
          let webUrl = mappedRepos[idx]?.webUrl ?? '';
          if (!catalogLooksComplete) {
            const glProject = await gitlab.client.getProject(repoId);
            name = (glProject.name ?? fallbackName).trim() || fallbackName;
            path = (glProject.path_with_namespace ?? name).trim() || name;
            webUrl = (glProject.web_url ?? '').trim();
          }
          mappedRepos[idx] = { id: repoId, name, path, webUrl };

          const releaseRows = await gitlab.client.listReleases(repoId, { perPage: 8 });
          if (releaseRows.length > 0) {
            for (const rel of releaseRows) {
              const tagName = (rel.tag_name ?? '').trim();
              if (!tagName) continue;
              const releasedAt = (rel.released_at || rel.created_at || '').trim();
              releases.push({
                repoId,
                repoName: name,
                name: (rel.name ?? tagName).trim() || tagName,
                tagName,
                description: stripReleaseDescription(rel.description),
                releasedAt,
                webUrl: webUrl
                  ? `${webUrl.replace(/\/+$/, '')}/-/releases/${encodeURIComponent(tagName)}`
                  : '',
                source: 'release',
              });
            }
          } else {
            const tags = await gitlab.client.listTags(repoId, { perPage: 8 });
            for (const tag of tags) {
              const tagName = (tag.name ?? '').trim();
              if (!tagName) continue;
              const releasedAt = (tag.commit?.created_at ?? '').trim();
              releases.push({
                repoId,
                repoName: name,
                name: tagName,
                tagName,
                description: stripReleaseDescription(tag.message || tag.release?.description),
                releasedAt,
                webUrl: webUrl
                  ? `${webUrl.replace(/\/+$/, '')}/-/tags/${encodeURIComponent(tagName)}`
                  : '',
                source: 'tag',
              });
            }
          }
        } catch {
          // keep catalog fallback for this repo
        }

        const repoName = mappedRepos[idx]?.name || fallbackName;
        try {
          const pipe = await gitlab.client.listLatestPipeline(repoId);
          if (pipe && (pipe.id || pipe.status || pipe.ref || pipe.web_url)) {
            latestPipelines.push({
              repoId,
              repoName,
              branch: (pipe.ref ?? '').trim(),
              status: GitLabClient.projectPipelineStatus(pipe.status),
              webUrl: (pipe.web_url ?? '').trim(),
              updatedAt: (pipe.updated_at || pipe.created_at || '').trim(),
            });
          }
        } catch {
          // this repo has no pipeline row — the overview says so
        }
        try {
          const mrs = await gitlab.client.listOpenedMergeRequestsPage(repoId, 8);
          for (const mr of mrs) {
            if (!mr.iid) continue;
            const createdAt = (mr.created_at ?? '').trim();
            const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
            const ageHours = Number.isNaN(createdMs)
              ? 0
              : Math.round((Math.max(0, Date.now() - createdMs) / 3_600_000) * 10) / 10;
            openMrs.push({
              projectId: repoId,
              iid: mr.iid,
              title: (mr.title ?? '').trim() || `!${mr.iid}`,
              repoName,
              author: (mr.author?.username ?? '').trim(),
              reviewers: (mr.reviewers ?? [])
                .map((reviewer) => reviewer.username?.trim())
                .filter((name): name is string => Boolean(name)),
              ageHours,
              ciStatus: 'unknown',
              webUrl: (mr.web_url ?? '').trim(),
              sourceBranch: (mr.source_branch ?? '').trim(),
            });
          }
        } catch {
          // leave this repo's MR list empty
        }
      });
    }

    releases.sort((a, b) => (b.releasedAt || '').localeCompare(a.releasedAt || ''));

    const summary: ProjectGitSummary = {
      projectId: project.id,
      projectIdentifier: project.identifier,
      mappedRepos,
      releases,
      latestPipelines,
      openMrs,
      activeBranches: branches,
    };

    return { ok: true, summary };
  }

  @Roles('admin')
  @Put('projects/:id')
  async updateProject(
    @Param('id') id: string,
    @Body()
    body: {
      active?: boolean;
      assignedTeamIds?: string[];
      gitRepoIds?: string[];
      gitRepoNames?: string[];
      gitRepoRoles?: Record<string, string>;
    },
    @Req() req: AuthedRequest,
  ) {
    const actorId = req.authUser?.person.id ?? null;
    let updated: OpenProjectCatalogEntry | null = null;
    await updateSettingsTransactional(
      this.db,
      (settings) => {
        const catalog = settings.openprojectProjectCatalog ?? [];
        const index = catalog.findIndex((p) => String(p.id) === id || p.identifier === id);
        if (index === -1) {
          return settings;
        }
        const current = catalog[index]!;
        const nextActive = typeof body.active === 'boolean' ? body.active : current.active;
        const nextTeams = Array.isArray(body.assignedTeamIds)
          ? body.assignedTeamIds.map(String)
          : (current.assignedTeamIds ?? []);
        const nextGitRepoIds = Array.isArray(body.gitRepoIds)
          ? body.gitRepoIds.map(String)
          : (current.gitRepoIds ?? []);
        const nextGitRepoNames = Array.isArray(body.gitRepoNames)
          ? body.gitRepoNames.map(String)
          : (current.gitRepoNames ?? []);
        const nextGitRepoRoles = normalizeGitRepoRoles(
          body.gitRepoRoles !== undefined ? body.gitRepoRoles : current.gitRepoRoles,
          nextGitRepoIds,
        );

        const nextEntry: OpenProjectCatalogEntry = {
          ...current,
          active: nextActive,
          assignedTeamIds: nextTeams,
          gitRepoIds: nextGitRepoIds,
          gitRepoNames: nextGitRepoNames,
          gitRepoRoles: nextGitRepoRoles,
        };
        const nextCatalog = [...catalog];
        nextCatalog[index] = nextEntry;
        settings.openprojectProjectCatalog = nextCatalog;
        updated = nextEntry;
        return settings;
      },
      actorId,
    );

    if (!updated) {
      return { ok: false, message: 'ไม่พบโปรเจกต์ที่ระบุ' };
    }
    const savedProject: OpenProjectCatalogEntry = updated;
    await this.db.audit(actorId, 'project.update_config', savedProject.identifier, {
      projectId: savedProject.id,
      identifier: savedProject.identifier,
      active: savedProject.active,
      assignedTeamIds: savedProject.assignedTeamIds,
      gitRepoIds: savedProject.gitRepoIds,
      gitRepoRoles: savedProject.gitRepoRoles,
    });

    return { ok: true, project: savedProject };
  }

  @Roles('admin')
  @Post('projects/sync')
  async syncProjects(@Req() req: AuthedRequest) {
    const client = await this.opSync.getClient();
    if (!client) {
      return { ok: false, message: 'ไม่ได้ตั้งค่าการเชื่อมต่อ myProject (OpenProject)' };
    }

    const liveProjects = await client.listProjects();
    const actorId = req.authUser?.person.id ?? null;
    let merged: OpenProjectCatalogEntry[] = [];
    await updateSettingsTransactional(
      this.db,
      (settings) => {
        const existingByIdentifier = new Map(
          (settings.openprojectProjectCatalog ?? []).map((p) => [p.identifier, p]),
        );
        const existingById = new Map(
          (settings.openprojectProjectCatalog ?? []).map((p) => [p.id, p]),
        );

        const nextCatalog: OpenProjectCatalogEntry[] = liveProjects
          .filter((p) => p.identifier)
          .map((p) => {
            const existing = existingByIdentifier.get(p.identifier ?? '') ?? existingById.get(p.id);
            return {
              id: p.id,
              identifier: p.identifier ?? '',
              name: p.name ?? p.identifier ?? '',
              active: existing !== undefined ? existing.active : (p.active ?? true),
              assignedTeamIds: existing?.assignedTeamIds ?? [],
              gitRepoIds: existing?.gitRepoIds ?? [],
              gitRepoNames: existing?.gitRepoNames ?? [],
              gitRepoRoles: existing?.gitRepoRoles ?? {},
            };
          });

        const liveIds = new Set(liveProjects.map((p) => p.id));
        for (const p of settings.openprojectProjectCatalog ?? []) {
          if (!liveIds.has(p.id) && p.identifier) {
            nextCatalog.push(p);
          }
        }

        settings.openprojectProjectCatalog = nextCatalog;
        merged = nextCatalog;
        return settings;
      },
      actorId,
    );
    await this.db.audit(actorId, 'project.sync_catalog', null, {
      totalSynced: merged.length,
    });

    return { ok: true, total: merged.length, projects: merged };
  }

  private async resolveScopedProject(id: string, req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const settings = await getSettings(this.db);
    const catalog = settings.openprojectProjectCatalog ?? [];
    const project = catalog.find((p) => String(p.id) === id || p.identifier === id);
    if (!project) {
      throw new NotFoundException(`ไม่พบโปรเจกต์ "${id}"`);
    }
    const assignedTeams = project.assignedTeamIds ?? [];
    if (
      !ctx.isAdmin &&
      ctx.access !== 'executive' &&
      ctx.allowedTeams !== null &&
      assignedTeams.length > 0 &&
      !assignedTeams.some((t) => ctx.allowedTeams!.includes(t))
    ) {
      const mCtx = await getPersonMembershipContext(this.db, ctx.selfId);
      if (!mCtx.memberProjectIds.has(project.id)) {
        throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงโปรเจกต์นอกขอบเขตทีม');
      }
    }
    return { ctx, project };
  }

  private async assertCanManageProjectMemberships(
    ctx: Awaited<ReturnType<VisibilityScopeService['resolve']>>,
    projectId: number,
  ): Promise<void> {
    if (ctx.isAdmin || ctx.access === 'lead' || ctx.access === 'manager') return;
    const eff = await resolvePersonEffectivePermissions(this.db, ctx.selfId, projectId);
    if (eff && hasModulePermission(eff.modules, 'org_projects', 'canEdit')) {
      return;
    }
    throw new ForbiddenException('ไม่มีสิทธิ์จัดการสมาชิกและบทบาทในโปรเจกต์นี้');
  }

  @Get('projects/:id/memberships')
  async getProjectMemberships(@Param('id') id: string, @Req() req: AuthedRequest) {
    const { project } = await this.resolveScopedProject(id, req);
    const memberships = await listProjectMemberships(this.db, project.id);
    return { ok: true, projectId: project.id, memberships };
  }

  @Post('projects/:id/memberships/sync')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async syncProjectMemberships(@Param('id') id: string, @Req() req: AuthedRequest) {
    const { ctx, project } = await this.resolveScopedProject(id, req);
    await this.assertCanManageProjectMemberships(ctx, project.id);
    const client = await this.opSync.getClient();
    if (!client) {
      return { ok: false, message: 'ไม่ได้ตั้งค่าการเชื่อมต่อ myProject (OpenProject)' };
    }
    let opMemberships = await client.listMemberships({ project: String(project.id) });
    if (opMemberships.length === 0 && project.identifier) {
      opMemberships = await client.listMemberships({ project: project.identifier });
    }
    const result = await syncProjectMembershipsFromOpenProject(this.db, {
      projectId: project.id,
      projectIdentifier: project.identifier,
      memberships: opMemberships,
    });
    await this.db.audit(ctx.selfId, 'project_membership.sync_openproject', project.identifier, {
      projectId: project.id,
      synced: result.synced,
      removed: result.removed,
    });
    return { ok: true, projectId: project.id, ...result };
  }

  @Post('projects/:id/memberships')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async createProjectMembership(
    @Param('id') id: string,
    @Body()
    body: {
      principalType?: ProjectMembershipPrincipalType;
      personId?: string | null;
      groupId?: string | null;
      roleIds?: string[];
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveProjectMembershipRecord(id, undefined, body, req);
  }

  @Put('projects/:id/memberships/:membershipId')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async updateProjectMembership(
    @Param('id') id: string,
    @Param('membershipId') membershipId: string,
    @Body()
    body: {
      principalType?: ProjectMembershipPrincipalType;
      personId?: string | null;
      groupId?: string | null;
      roleIds?: string[];
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveProjectMembershipRecord(id, membershipId, body, req);
  }

  private async saveProjectMembershipRecord(
    id: string,
    membershipId: string | undefined,
    body: {
      principalType?: ProjectMembershipPrincipalType;
      personId?: string | null;
      groupId?: string | null;
      roleIds?: string[];
    },
    req: AuthedRequest,
  ) {
    const { ctx, project } = await this.resolveScopedProject(id, req);
    await this.assertCanManageProjectMemberships(ctx, project.id);
    const principalType: ProjectMembershipPrincipalType =
      body.principalType === 'group' ? 'group' : 'user';
    const roleIds = Array.isArray(body.roleIds) ? body.roleIds.map(String).filter(Boolean) : [];
    if (roleIds.length === 0) {
      throw new BadRequestException('กรุณาเลือกอย่างน้อย 1 บทบาท (Role)');
    }
    try {
      const membership = await upsertProjectMembership(this.db, {
        id: membershipId,
        projectId: project.id,
        projectIdentifier: project.identifier,
        principalType,
        personId: body.personId,
        groupId: body.groupId,
        roleIds,
        source: 'local',
      });
      await this.db.audit(ctx.selfId, 'project_membership.save', membership.id, {
        projectId: project.id,
        principalType,
        principalName: membership.principalName,
        roleIds: membership.roleIds,
      });
      const memberships = await listProjectMemberships(this.db, project.id);
      return { ok: true, membership, memberships };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }

  @Delete('projects/:id/memberships/:membershipId')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async removeProjectMembership(
    @Param('id') id: string,
    @Param('membershipId') membershipId: string,
    @Req() req: AuthedRequest,
  ) {
    const { ctx, project } = await this.resolveScopedProject(id, req);
    await this.assertCanManageProjectMemberships(ctx, project.id);
    const deleted = await deleteProjectMembership(this.db, project.id, membershipId);
    if (!deleted) {
      throw new NotFoundException(`ไม่พบสมาชิก "${membershipId}" ในโปรเจกต์`);
    }
    await this.db.audit(ctx.selfId, 'project_membership.delete', membershipId, {
      projectId: project.id,
    });
    const memberships = await listProjectMemberships(this.db, project.id);
    return { ok: true, memberships };
  }

  private async resolveGitLabClient(): Promise<{
    client: GitLabClient;
    baseUrl: string;
  } | null> {
    const resolved = await resolveGitLabConnection(this.db, this.config);
    return resolved ? { client: resolved.client, baseUrl: resolved.baseUrl } : null;
  }
}

function stripReleaseDescription(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}
