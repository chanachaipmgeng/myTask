import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  MASTER_TICKET_TYPES,
  MASTER_TRACKS,
  MasterRolePermission,
} from '../../../shared/domain/master-registry';
import {
  AccessRole,
  TicketType,
  Track,
  WORKFLOW_STATUSES,
  WorkflowStatus,
} from '../../../shared/domain/models';
import { RBAC_MODULES } from '../../../shared/domain/rbac';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import {
  applyAccessFromMyProject,
  previewAccessFromMyProject,
} from '../data/access-from-myproject.repo';
import { mapPool } from '../common/ttl-cache';
import {
  deleteMasterGroup,
  deleteMasterPriority,
  deleteMasterRole,
  deleteMasterStatus,
  deleteMasterType,
  getMasterRegistrySnapshot,
  getMasterRolePermissions,
  resetMasterRolePermissions,
  saveMasterRolePermissions,
  setMasterGroupMembers,
  syncMasterRegistryFromOpenProject,
  upsertMasterGroup,
  upsertMasterPriority,
  upsertMasterRole,
  upsertMasterStatus,
  upsertMasterType,
} from '../data/master-registry.repo';
import {
  resolvePersonEffectivePermissions,
  syncProjectMembershipsFromOpenProject,
} from '../data/project-memberships.repo';
import { listPeople } from '../data/people.repo';
import { getSettings, updateSettingsTransactional } from '../data/settings.repo';
import { Db } from '../db/db.service';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';

const ACCESS_ROLES: readonly AccessRole[] = ['admin', 'executive', 'manager', 'lead', 'member'];
const MODULE_KEYS = new Set(RBAC_MODULES.map((m) => m.key));

@Controller('api/master-data')
export class MasterDataController {
  constructor(
    private readonly db: Db,
    private readonly syncService: OpenProjectSyncService,
    private readonly scope: VisibilityScopeService,
  ) {}

  @Get()
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async getAll(@Req() req: AuthedRequest, @Query('includeInactive') includeInactive?: string) {
    const canIncludeInactive =
      includeInactive === '1' && req.authUser?.access === 'admin';
    const snapshot = await getMasterRegistrySnapshot(this.db, {
      activeOnly: !canIncludeInactive,
    });
    return { ok: true, ...snapshot };
  }

  @Get('effective-permissions')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async getEffectivePermissions(
    @Req() req: AuthedRequest,
    @Query('personId') personIdRaw?: string,
    @Query('projectId') projectIdRaw?: string,
  ) {
    const callerId = req.authUser?.person.id;
    const requestedPerson = (personIdRaw ?? '').trim() || callerId || '';
    if (!requestedPerson) {
      throw new BadRequestException('กรุณาระบุ personId');
    }
    if (requestedPerson !== callerId && req.authUser?.access !== 'admin') {
      throw new ForbiddenException('ดูสิทธิ์ที่มีผลจริงของผู้อื่นได้เฉพาะผู้ดูแลระบบเท่านั้น');
    }
    const projectId =
      projectIdRaw != null && projectIdRaw.trim() !== '' && Number.isFinite(Number(projectIdRaw))
        ? Number(projectIdRaw)
        : null;
    const snapshot = await resolvePersonEffectivePermissions(this.db, requestedPerson, projectId);
    if (!snapshot) {
      throw new NotFoundException(`ไม่พบบุคลากร "${requestedPerson}"`);
    }
    return { ok: true, ...snapshot };
  }

  @Post('sync-from-openproject')
  @Roles('admin')
  async syncFromOpenProject(@Req() req: AuthedRequest) {
    const client = await this.syncService.getClient();
    if (!client) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ OpenProject (myProject)',
      };
    }

    const [groups, types, statuses, enumerations, roles, people, settings] = await Promise.all([
      client.listGroups().catch(() => []),
      client.listTypes(),
      client.listStatuses(),
      client.listEnumerations().catch(() => []),
      client.listRoles().catch(() => []),
      listPeople(this.db, false),
      getSettings(this.db),
    ]);

    const personByOpUserId = new Map<number, string>();
    for (const p of people) {
      if (p.openprojectUserId != null) {
        personByOpUserId.set(p.openprojectUserId, p.id);
      }
    }

    const groupsWithMembers = await mapPool(groups, 6, async (g) => {
      let memberPersonIds: string[] = [];
      try {
        const opIds = await client.listGroupMemberUserIds(g.id);
        memberPersonIds = opIds
          .map((uid) => personByOpUserId.get(uid))
          .filter((pid): pid is string => Boolean(pid));
      } catch {
        memberPersonIds = [];
      }
      return {
        ...g,
        memberPersonIds: Array.from(new Set(memberPersonIds)),
      };
    });

    const counts = await syncMasterRegistryFromOpenProject(this.db, {
      groups: groupsWithMembers,
      types,
      statuses,
      enumerations,
      roles,
      mapping: settings.openprojectMapping,
    });

    await updateSettingsTransactional(
      this.db,
      (cur) => {
        cur.openprojectTypeCatalog = types
          .filter((t) => t.name?.trim())
          .map((t) => ({
            id: t.id,
            name: (t.name ?? '').trim(),
            ...(t.color ? { color: t.color } : {}),
            isMilestone: Boolean(t.isMilestone),
          }));
        cur.openprojectStatusCatalog = statuses
          .filter((s) => s.name?.trim())
          .map((s) => ({
            id: s.id,
            name: (s.name ?? '').trim(),
            ...(s.color ? { color: s.color } : {}),
            isClosed: Boolean(s.isClosed),
          }));
        cur.openprojectGroupCatalog = groupsWithMembers.map((g) => ({
          id: g.id,
          name: (g.name ?? `Group ${g.id}`).trim(),
          memberCount: g.memberPersonIds.length,
        }));
        cur.openprojectEnumerationCatalog = enumerations
          .filter((e) => e.name?.trim())
          .map((e) => ({
            id: e.id,
            name: (e.name ?? '').trim(),
            type: e._type ?? 'Enumeration',
            active: e.active !== false,
            ...(e.color ? { color: e.color } : {}),
          }));
        return cur;
      },
      req.authUser?.person.id ?? null,
    );

    await this.db.audit(
      req.authUser?.person.id ?? null,
      'master_data.sync_openproject',
      'master_registry',
      counts,
    );

    const snapshot = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
    return { ok: true, counts, ...snapshot };
  }

  // --- Groups ---

  @Post('groups')
  @Roles('admin')
  async createGroup(
    @Body()
    body: {
      id?: string;
      name?: string;
      description?: string;
      teamId?: string | null;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveGroup(undefined, body, req);
  }

  @Put('groups/:id')
  @Roles('admin')
  async updateGroup(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      teamId?: string | null;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveGroup(id, body, req);
  }

  private async saveGroup(
    id: string | undefined,
    body: {
      id?: string;
      name?: string;
      description?: string;
      teamId?: string | null;
      active?: boolean;
      sortOrder?: number;
    },
    req: AuthedRequest,
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('กรุณาระบุชื่อกรุ๊ป');
    const saved = await upsertMasterGroup(this.db, {
      id: id ?? body.id,
      name,
      description: body.description,
      teamId: body.teamId,
      active: body.active,
      sortOrder: body.sortOrder,
      source: 'local',
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.group.save', saved.id, {
      name: saved.name,
      active: saved.active,
    });
    return { ok: true, group: saved };
  }

  @Put('groups/:id/members')
  @Roles('admin')
  async updateGroupMembers(
    @Param('id') id: string,
    @Body() body: { personIds?: string[] },
    @Req() req: AuthedRequest,
  ) {
    const memberIds = await setMasterGroupMembers(
      this.db,
      id,
      Array.isArray(body.personIds) ? body.personIds.map(String) : [],
    );
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.group.members', id, {
      memberCount: memberIds.length,
    });
    return { ok: true, groupId: id, memberIds };
  }

  @Delete('groups/:id')
  @Roles('admin')
  async removeGroup(@Param('id') id: string, @Req() req: AuthedRequest) {
    const deleted = await deleteMasterGroup(this.db, id);
    if (!deleted) throw new NotFoundException(`ไม่พบกรุ๊ป ${id}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.group.delete', id, {});
    return { ok: true };
  }

  // --- Types ---

  @Post('types')
  @Roles('admin')
  async createType(
    @Body()
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      isMilestone?: boolean;
      scoringCategory?: TicketType;
      defaultTrack?: Track | null;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveType(undefined, body, req);
  }

  @Put('types/:id')
  @Roles('admin')
  async updateType(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      color?: string | null;
      isMilestone?: boolean;
      scoringCategory?: TicketType;
      defaultTrack?: Track | null;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveType(id, body, req);
  }

  private async saveType(
    id: string | undefined,
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      isMilestone?: boolean;
      scoringCategory?: TicketType;
      defaultTrack?: Track | null;
      active?: boolean;
      sortOrder?: number;
    },
    req: AuthedRequest,
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('กรุณาระบุชื่อประเภทใบงาน');
    const cat = body.scoringCategory ?? 'Feature';
    if (!(MASTER_TICKET_TYPES as readonly string[]).includes(cat)) {
      throw new BadRequestException(`scoringCategory ไม่ถูกต้อง: ${cat}`);
    }
    if (body.defaultTrack && !(MASTER_TRACKS as readonly string[]).includes(body.defaultTrack)) {
      throw new BadRequestException(`defaultTrack ไม่ถูกต้อง: ${body.defaultTrack}`);
    }
    const saved = await upsertMasterType(this.db, {
      id: id ?? body.id,
      name,
      color: body.color,
      isMilestone: body.isMilestone,
      scoringCategory: cat,
      defaultTrack: body.defaultTrack ?? null,
      active: body.active,
      sortOrder: body.sortOrder,
      source: 'local',
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.type.save', saved.id, {
      name: saved.name,
      scoringCategory: saved.scoringCategory,
      active: saved.active,
    });
    return { ok: true, type: saved };
  }

  @Delete('types/:id')
  @Roles('admin')
  async removeType(@Param('id') id: string, @Req() req: AuthedRequest) {
    const deleted = await deleteMasterType(this.db, id);
    if (!deleted) throw new NotFoundException(`ไม่พบประเภทใบงาน ${id}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.type.delete', id, {});
    return { ok: true };
  }

  // --- Statuses ---

  @Post('statuses')
  @Roles('admin')
  async createStatus(
    @Body()
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      isClosed?: boolean;
      stageBucket?: WorkflowStatus;
      isFairCutoff?: boolean;
      isReopenTrigger?: boolean;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveStatus(undefined, body, req);
  }

  @Put('statuses/:id')
  @Roles('admin')
  async updateStatus(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      color?: string | null;
      isClosed?: boolean;
      stageBucket?: WorkflowStatus;
      isFairCutoff?: boolean;
      isReopenTrigger?: boolean;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveStatus(id, body, req);
  }

  private async saveStatus(
    id: string | undefined,
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      isClosed?: boolean;
      stageBucket?: WorkflowStatus;
      isFairCutoff?: boolean;
      isReopenTrigger?: boolean;
      active?: boolean;
      sortOrder?: number;
    },
    req: AuthedRequest,
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('กรุณาระบุชื่อสถานะ');
    const stageBucket = body.stageBucket ?? (body.isClosed ? 'Done' : 'Backlog');
    if (!(WORKFLOW_STATUSES as readonly string[]).includes(stageBucket)) {
      throw new BadRequestException(`stageBucket ไม่ถูกต้อง: ${stageBucket}`);
    }
    const saved = await upsertMasterStatus(this.db, {
      id: id ?? body.id,
      name,
      color: body.color,
      isClosed: body.isClosed,
      stageBucket,
      isFairCutoff: body.isFairCutoff,
      isReopenTrigger: body.isReopenTrigger,
      active: body.active,
      sortOrder: body.sortOrder,
      source: 'local',
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.status.save', saved.id, {
      name: saved.name,
      stageBucket: saved.stageBucket,
      active: saved.active,
    });
    return { ok: true, status: saved };
  }

  @Delete('statuses/:id')
  @Roles('admin')
  async removeStatus(@Param('id') id: string, @Req() req: AuthedRequest) {
    const deleted = await deleteMasterStatus(this.db, id);
    if (!deleted) throw new NotFoundException(`ไม่พบสถานะ ${id}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.status.delete', id, {});
    return { ok: true };
  }

  // --- Priorities ---

  @Post('priorities')
  @Roles('admin')
  async createPriority(
    @Body()
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      rankOrder?: number;
      isDefault?: boolean;
      active?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.savePriority(undefined, body, req);
  }

  @Put('priorities/:id')
  @Roles('admin')
  async updatePriority(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      color?: string | null;
      rankOrder?: number;
      isDefault?: boolean;
      active?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.savePriority(id, body, req);
  }

  private async savePriority(
    id: string | undefined,
    body: {
      id?: string;
      name?: string;
      color?: string | null;
      rankOrder?: number;
      isDefault?: boolean;
      active?: boolean;
    },
    req: AuthedRequest,
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('กรุณาระบุชื่อระดับความสำคัญ');
    const saved = await upsertMasterPriority(this.db, {
      id: id ?? body.id,
      name,
      color: body.color,
      rankOrder: body.rankOrder,
      isDefault: body.isDefault,
      active: body.active,
      source: 'local',
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.priority.save', saved.id, {
      name: saved.name,
      rankOrder: saved.rankOrder,
      active: saved.active,
    });
    return { ok: true, priority: saved };
  }

  @Delete('priorities/:id')
  @Roles('admin')
  async removePriority(@Param('id') id: string, @Req() req: AuthedRequest) {
    const deleted = await deleteMasterPriority(this.db, id);
    if (!deleted) throw new NotFoundException(`ไม่พบ Priority ${id}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.priority.delete', id, {});
    return { ok: true };
  }

  // --- Roles & Per-Role 13x7 Permissions ---

  @Post('roles')
  @Roles('admin')
  async createRole(
    @Body()
    body: {
      id?: string;
      name?: string;
      code?: string | null;
      baseAccess?: AccessRole;
      description?: string;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveRole(undefined, body, req);
  }

  @Put('roles/:id')
  @Roles('admin')
  async updateRole(
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      code?: string | null;
      baseAccess?: AccessRole;
      description?: string;
      active?: boolean;
      sortOrder?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    return this.saveRole(id, body, req);
  }

  private async saveRole(
    id: string | undefined,
    body: {
      id?: string;
      name?: string;
      code?: string | null;
      baseAccess?: AccessRole;
      description?: string;
      active?: boolean;
      sortOrder?: number;
    },
    req: AuthedRequest,
  ) {
    const name = body.name?.trim();
    if (!name) throw new BadRequestException('กรุณาระบุชื่อบทบาท (Role)');
    const baseAccess = body.baseAccess ?? 'member';
    if (!ACCESS_ROLES.includes(baseAccess)) {
      throw new BadRequestException(`baseAccess ไม่ถูกต้อง: ${baseAccess}`);
    }
    const saved = await upsertMasterRole(this.db, {
      id: id ?? body.id,
      name,
      code: body.code,
      baseAccess,
      description: body.description,
      active: body.active,
      sortOrder: body.sortOrder,
      source: 'local',
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.role.save', saved.id, {
      name: saved.name,
      baseAccess: saved.baseAccess,
      active: saved.active,
    });
    const accessChanged = await this.followMyProjectAccess(req, 'role.save');
    return { ok: true, role: saved, accessChanged };
  }

  @Delete('roles/:id')
  @Roles('admin')
  async removeRole(@Param('id') id: string, @Req() req: AuthedRequest) {
    const deleted = await deleteMasterRole(this.db, id);
    if (!deleted) throw new NotFoundException(`ไม่พบ Role ${id}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.role.delete', id, {});
    const accessChanged = await this.followMyProjectAccess(req, 'role.delete');
    return { ok: true, accessChanged };
  }

  @Get('roles/:id/permissions')
  @Roles('admin')
  async getRolePermissions(@Param('id') id: string) {
    const res = await getMasterRolePermissions(this.db, id);
    if (!res.role) throw new NotFoundException(`ไม่พบ Role ${id}`);
    return { ok: true, ...res };
  }

  @Put('roles/:id/permissions')
  @Roles('admin')
  async updateRolePermissions(
    @Param('id') id: string,
    @Body() body: { permissions?: MasterRolePermission[] },
    @Req() req: AuthedRequest,
  ) {
    const items = (Array.isArray(body.permissions) ? body.permissions : []).filter((item) =>
      MODULE_KEYS.has(item.moduleKey),
    );
    const permissions = await saveMasterRolePermissions(
      this.db,
      id,
      items.map((p) => ({ ...p, roleId: id })),
      req.authUser?.person.id ?? null,
    );
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.role.permissions', id, {
      modulesCount: items.length,
    });
    return { ok: true, roleId: id, permissions };
  }

  @Delete('roles/:id/permissions')
  @Roles('admin')
  async clearRolePermissions(@Param('id') id: string, @Req() req: AuthedRequest) {
    await resetMasterRolePermissions(this.db, id);
    await this.db.audit(req.authUser?.person.id ?? null, 'master_data.role.permissions_reset', id, {});
    const res = await getMasterRolePermissions(this.db, id);
    return { ok: true, ...res };
  }

  @Post('sync-project-memberships')
  @Roles('admin')
  async syncAllProjectMemberships(
    @Body() body: { projectId?: number | string },
    @Req() req: AuthedRequest,
  ) {
    const client = await this.syncService.getClient();
    if (!client) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ OpenProject (myProject)',
      };
    }

    const settings = await getSettings(this.db);
    const catalog = settings.openprojectProjectCatalog ?? [];
    const targetProjects = body?.projectId != null && String(body.projectId).trim() !== ''
      ? catalog.filter(
          (p) =>
            String(p.id) === String(body.projectId).trim() ||
            p.identifier === String(body.projectId).trim(),
        )
      : catalog.filter((p) => p.active !== false);

    let totalMemberships = 0;
    const errors: string[] = [];

    await mapPool(targetProjects, 4, async (proj) => {
      try {
        let items = await client.listMemberships({ project: String(proj.id) });
        if (items.length === 0 && proj.identifier) {
          items = await client.listMemberships({ project: proj.identifier });
        }
        const res = await syncProjectMembershipsFromOpenProject(this.db, {
          projectId: proj.id,
          projectIdentifier: proj.identifier,
          memberships: items,
        });
        totalMemberships += res.synced;
      } catch (err) {
        errors.push(`${proj.identifier || proj.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    });

    await this.db.audit(
      req.authUser?.person.id ?? null,
      'master_data.sync_project_memberships',
      'project_memberships',
      {
        projectsSynced: targetProjects.length - errors.length,
        totalMemberships,
        errorCount: errors.length,
      },
    );

    const accessChanged = await this.followMyProjectAccess(req, 'memberships.sync');
    return {
      ok: true,
      projectsSynced: targetProjects.length - errors.length,
      totalMemberships,
      errors,
      accessChanged,
    };
  }

  // --- App access from myProject roles ---

  /** Who would change if app access followed myProject roles (people set by hand are left out). */
  @Get('access-from-roles')
  @Roles('admin')
  async accessFromRoles() {
    const [settings, plan] = await Promise.all([getSettings(this.db), previewAccessFromMyProject(this.db)]);
    return { enabled: settings.accessFromMyProject, ...plan };
  }

  @Put('access-from-roles/settings')
  @Roles('admin')
  async setAccessFromRoles(@Body() body: { enabled?: boolean }, @Req() req: AuthedRequest) {
    const enabled = body?.enabled === true;
    await updateSettingsTransactional(
      this.db,
      (curr) => ({ ...curr, accessFromMyProject: enabled }),
      req.authUser?.person.id ?? null,
    );
    await this.db.audit(req.authUser?.person.id ?? null, 'access.follow_myproject', 'settings', { enabled });
    return { ok: true, enabled };
  }

  /** Applies the preview now; optional personIds limits it to those people. */
  @Post('access-from-roles/apply')
  @Roles('admin')
  async applyAccessFromRoles(@Body() body: { personIds?: string[] }, @Req() req: AuthedRequest) {
    const personIds = Array.isArray(body?.personIds) ? body.personIds.map(String) : undefined;
    const changes = await this.applyAndAudit(req, 'manual', personIds);
    return { ok: true, changed: changes.length, changes };
  }

  /** After a sync or a role mapping change: apply only when the admin turned following on. */
  private async followMyProjectAccess(req: AuthedRequest, trigger: string): Promise<number> {
    const settings = await getSettings(this.db);
    if (!settings.accessFromMyProject) return 0;
    const changes = await this.applyAndAudit(req, trigger);
    return changes.length;
  }

  private async applyAndAudit(req: AuthedRequest, trigger: string, personIds?: string[]) {
    const changes = await applyAccessFromMyProject(this.db, { personIds });
    if (changes.length > 0) {
      await this.db.audit(req.authUser?.person.id ?? null, 'access.sync_from_myproject', 'people', {
        trigger,
        count: changes.length,
        changes: changes.slice(0, 200).map((c) => ({ id: c.personId, from: c.current, to: c.next, role: c.fromRole })),
      });
      this.scope.invalidateCache();
    }
    return changes;
  }
}
