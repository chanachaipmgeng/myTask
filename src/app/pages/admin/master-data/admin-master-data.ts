import { pageName } from '../../../core/page-name';
import { ChangeDetectionStrategy, Component, ViewChild, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import {
  EffectivePersonPermissionsSnapshot,
  MASTER_TICKET_TYPES,
  MASTER_TRACKS,
  MasterGroup,
  MasterPriority,
  MasterRole,
  MasterRolePermission,
  MasterStatus,
  MasterType,
} from '../../../../../shared/domain/master-registry';
import {
  AccessRole,
  TicketType,
  Track,
  WORKFLOW_STATUSES,
  WorkflowStatus,
} from '../../../../../shared/domain/models';
import { RBAC_MODULES, ROLE_LABELS, RbacAction } from '../../../../../shared/domain/rbac';
import {
  applyMasterRegistrySnapshot,
  canEditAdmin,
  openprojectProjectCatalog,
} from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { AccessFromRolesPanelComponent } from './access-from-roles-panel';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { SfCheckboxComponent } from '../../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDialogComponent } from '../../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../../shared/sf/sf-message/sf-message';
import { SfMultiSelectComponent } from '../../../shared/sf/sf-multiselect/sf-multiselect';
import { SfNumberComponent } from '../../../shared/sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';
import {
  BadgeTone,
  ConfirmDialogComponent,
  FilterChipOption,
  FilterChipsComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../../shared/ui';

type MasterTab = 'groups' | 'types' | 'statuses' | 'priorities' | 'roles';

const ACCESS_ROLES: readonly AccessRole[] = ['admin', 'executive', 'manager', 'lead', 'member'];

@Component({
  selector: 'app-admin-master-data',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    SfGridComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfMultiSelectComponent,
    SfTextBoxComponent,
    SfNumberComponent,
    SfCheckboxComponent,
    SfMessageComponent,
    AccessFromRolesPanelComponent,
  ],
  templateUrl: './admin-master-data.html',
  styleUrl: './admin-master-data.scss',
})
export class AdminMasterDataPage {
  protected readonly pageName = pageName;
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);

  @ViewChild('deleteConfirm') private deleteConfirm?: ConfirmDialogComponent;

  protected readonly canEdit = canEditAdmin;
  /** Reloads the access-from-roles preview after roles or memberships change. */
  protected readonly accessRefreshKey = signal(0);
  protected readonly activeTab = signal<MasterTab>('groups');
  protected readonly masterTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'groups', label: 'กรุ๊ป (Groups)', count: this.activeCounts().groups },
    { id: 'types', label: 'ประเภทใบงาน (Types)', count: this.activeCounts().types },
    { id: 'statuses', label: 'สถานะ (Statuses)', count: this.activeCounts().statuses },
    { id: 'priorities', label: 'ความสำคัญ (Priorities)', count: this.activeCounts().priorities },
    { id: 'roles', label: 'บทบาทใน myProject (Roles)', count: this.activeCounts().roles },
  ]);
  protected onMasterTabChange(id: string): void {
    if (id === 'groups' || id === 'types' || id === 'statuses' || id === 'priorities' || id === 'roles') {
      this.setTab(id);
    }
  }
  protected readonly searchQuery = signal('');
  protected readonly loading = signal(true);
  protected readonly syncing = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  protected readonly groups = signal<MasterGroup[]>([]);
  protected readonly types = signal<MasterType[]>([]);
  protected readonly statuses = signal<MasterStatus[]>([]);
  protected readonly priorities = signal<MasterPriority[]>([]);
  protected readonly roles = signal<MasterRole[]>([]);

  // Delete confirmation
  protected readonly pendingDelete = signal<{ tab: MasterTab; id: string; name: string } | null>(null);
  protected readonly deleteConfirmMessage = computed(() => {
    const p = this.pendingDelete();
    return p ? `ต้องการลบรายการ "${p.name}" ออกจากทะเบียนใช่หรือไม่?` : '';
  });

  // Edit/Create modal state
  protected readonly editModalOpen = signal(false);
  protected readonly editTab = signal<MasterTab>('groups');
  protected readonly editId = signal<string | undefined>(undefined);
  protected readonly formName = signal('');
  protected readonly formDescription = signal('');
  protected readonly formTeamId = signal<string>('');
  protected readonly formColor = signal('');
  protected readonly formActive = signal(true);
  protected readonly formSortOrder = signal(100);
  protected readonly formIsMilestone = signal(false);
  protected readonly formScoringCategory = signal<TicketType>('Feature');
  protected readonly formDefaultTrack = signal<string>('');
  protected readonly formIsClosed = signal(false);
  protected readonly formStageBucket = signal<WorkflowStatus>('Backlog');
  protected readonly formIsFairCutoff = signal(false);
  protected readonly formIsReopenTrigger = signal(false);
  protected readonly formIsDefault = signal(false);
  protected readonly formCode = signal('');
  protected readonly formBaseAccess = signal<AccessRole>('member');

  // Group members modal
  protected readonly membersModalOpen = signal(false);
  protected readonly membersTargetGroup = signal<MasterGroup | null>(null);
  protected readonly selectedMemberIds = signal<string[]>([]);

  // Role 13x7 permissions modal
  protected readonly permModalOpen = signal(false);
  protected readonly permTargetRole = signal<MasterRole | null>(null);
  protected readonly permRows = signal<MasterRolePermission[]>([]);
  protected readonly permLoading = signal(false);
  protected readonly rbacModules = RBAC_MODULES;

  // Phase 3: Bulk project memberships sync + Effective Access Inspector modal
  protected readonly syncingMemberships = signal(false);
  protected readonly inspectModalOpen = signal(false);
  protected readonly inspectPersonId = signal('');
  protected readonly inspectProjectIdStr = signal('');
  protected readonly inspectLoading = signal(false);
  protected readonly inspectSnapshot = signal<EffectivePersonPermissionsSnapshot | null>(null);

  protected readonly inspectProjectOptions = computed(() => [
    { text: '— สิทธิ์ระดับองค์กร (ไม่เลือกโปรเจกต์) —', value: '' },
    ...openprojectProjectCatalog()
      .filter((p) => p.active !== false)
      .map((p) => ({ text: `${p.name} (#${p.id})`, value: String(p.id) }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  ]);

  protected readonly activeTabTitle = computed(() => {
    switch (this.activeTab()) {
      case 'groups':
        return 'ทะเบียนกรุ๊ปและทีมย่อย (Groups)';
      case 'types':
        return 'ทะเบียนประเภทใบงาน (Work Package Types)';
      case 'statuses':
        return 'ทะเบียนสถานะใบงาน (Workflow Statuses)';
      case 'priorities':
        return 'ทะเบียนระดับความสำคัญ (Priorities)';
      case 'roles':
        return 'บทบาทจาก myProject และสิทธิ์เฉพาะบทบาท';
    }
  });

  protected readonly editModalTitle = computed(() => {
    const isNew = !this.editId();
    const prefix = isNew ? 'เพิ่ม' : 'แก้ไข';
    switch (this.editTab()) {
      case 'groups':
        return `${prefix}กรุ๊ป (Group)`;
      case 'types':
        return `${prefix}ประเภทใบงาน (Type)`;
      case 'statuses':
        return `${prefix}สถานะใบงาน (Status)`;
      case 'priorities':
        return `${prefix}ระดับความสำคัญ (Priority)`;
      case 'roles':
        return `${prefix}บทบาท (Role)`;
    }
  });

  protected readonly activeCounts = computed(() => ({
    groups: this.groups().filter((g) => g.active).length,
    types: this.types().filter((t) => t.active).length,
    statuses: this.statuses().filter((s) => s.active).length,
    priorities: this.priorities().filter((p) => p.active).length,
    roles: this.roles().filter((r) => r.active).length,
  }));

  protected readonly teamOptions = computed(() => [
    { text: '— ไม่ผูกแผนก/ทีม —', value: '' },
    ...this.scorecard.teams().map((t) => ({ text: t.name, value: t.id })),
  ]);

  protected readonly peopleOptions = computed(() =>
    this.scorecard
      .people()
      .map((p) => ({
        text: `${p.nickname || p.fullName} (${p.department || p.track})`,
        value: p.id,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );

  protected readonly ticketTypeOptions = MASTER_TICKET_TYPES.map((t) => ({ text: t, value: t }));
  protected readonly trackOptions = [
    { text: '— ตามผู้รับผิดชอบ/โปรเจกต์ —', value: '' },
    ...MASTER_TRACKS.map((t) => ({ text: t, value: t })),
  ];
  protected readonly workflowStatusOptions = WORKFLOW_STATUSES.map((s) => ({ text: s, value: s }));
  protected readonly baseAccessOptions = ACCESS_ROLES.map((r) => ({
    text: ROLE_LABELS[r].label,
    value: r,
  }));

  // Filtered datasets for grids
  protected readonly filteredGroups = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const teamNameById = new Map(this.scorecard.teams().map((t) => [t.id, t.name]));
    return this.groups()
      .filter((g) => !q || g.name.toLowerCase().includes(q) || (g.description ?? '').toLowerCase().includes(q))
      .map((g) => ({
        ...g,
        teamLabel: g.teamId ? (teamNameById.get(g.teamId) ?? g.teamId) : '—',
        sourceLabel: g.source === 'openproject' ? 'myProject' : 'สร้างในระบบ',
        activeLabel: g.active ? 'ใช้งาน' : 'ปิดใช้งาน',
      }));
  });

  protected readonly filteredTypes = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.types()
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.scoringCategory.toLowerCase().includes(q))
      .map((t) => ({
        ...t,
        milestoneLabel: t.isMilestone ? 'Milestone' : 'Work Package',
        trackLabel: t.defaultTrack ?? '—',
        sourceLabel: t.source === 'openproject' ? 'myProject' : 'สร้างในระบบ',
        activeLabel: t.active ? 'ใช้งาน' : 'ปิดใช้งาน',
      }));
  });

  protected readonly filteredStatuses = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.statuses()
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.stageBucket.toLowerCase().includes(q))
      .map((s) => ({
        ...s,
        flagsLabel: [
          s.isClosed ? 'Closed' : '',
          s.isFairCutoff ? 'Fair Cutoff' : '',
          s.isReopenTrigger ? 'Reopen' : '',
        ]
          .filter(Boolean)
          .join(' · ') || '—',
        sourceLabel: s.source === 'openproject' ? 'myProject' : 'สร้างในระบบ',
        activeLabel: s.active ? 'ใช้งาน' : 'ปิดใช้งาน',
      }));
  });

  protected readonly filteredPriorities = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.priorities()
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .map((p) => ({
        ...p,
        defaultLabel: p.isDefault ? 'ค่าเริ่มต้น' : '—',
        sourceLabel: p.source === 'openproject' ? 'myProject' : 'สร้างในระบบ',
        activeLabel: p.active ? 'ใช้งาน' : 'ปิดใช้งาน',
      }));
  });

  protected readonly filteredRoles = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    return this.roles()
      .filter(
        (r) =>
          !q ||
          r.name.toLowerCase().includes(q) ||
          (r.code ?? '').toLowerCase().includes(q) ||
          r.baseAccess.toLowerCase().includes(q),
      )
      .map((r) => ({
        ...r,
        codeLabel: r.code ?? '—',
        overrideLabel: r.overrideCount > 0 ? `ปรับเฉพาะ (${r.overrideCount})` : 'ตามฐาน',
        sourceLabel: r.source === 'openproject' ? 'myProject' : 'สร้างในระบบ',
        activeLabel: r.active ? 'ใช้งาน' : 'ปิดใช้งาน',
      }));
  });

  protected readonly activeToneMap: Record<string, BadgeTone> = {
    ใช้งาน: 'success',
    ปิดใช้งาน: 'secondary',
  };

  protected readonly sourceToneMap: Record<string, BadgeTone> = {
    myProject: 'info',
    สร้างในระบบ: 'violet',
  };

  protected readonly baseAccessToneMap: Record<string, BadgeTone> = {
    admin: 'danger',
    executive: 'violet',
    manager: 'info',
    lead: 'teal',
    member: 'secondary',
  };

  protected readonly groupColumns: SfGridColumn[] = [
    { field: 'name', headerText: 'ชื่อกรุ๊ป (Group)', width: 195 },
    { field: 'opGroupId', headerText: 'รหัส myProject', width: 126, textAlign: 'Right', cellType: 'code' },
    { field: 'memberCount', headerText: 'สมาชิก', width: 85, textAlign: 'Right', cellType: 'metric', format: 'N0', suffix: ' คน' },
    { field: 'teamLabel', headerText: 'ทีม/แผนกที่ผูก', width: 155 },
    { field: 'sourceLabel', headerText: 'แหล่งข้อมูล', width: 96, cellType: 'badge', toneMap: this.sourceToneMap },
    { field: 'activeLabel', headerText: 'สถานะ', width: 92, cellType: 'badge', toneMap: this.activeToneMap },
    { field: 'actions', headerText: 'จัดการ', width: 185, textAlign: 'Center', allowFiltering: false, allowSorting: false },
  ];

  protected readonly typeColumns: SfGridColumn[] = [
    { field: 'name', headerText: 'ประเภทใบงาน (OP Type)', width: 200 },
    { field: 'opTypeId', headerText: 'รหัส myProject', width: 126, textAlign: 'Right', cellType: 'code' },
    { field: 'scoringCategory', headerText: 'หมวดคิดคะแนน', width: 130, cellType: 'badge', badgeTone: 'primary' },
    { field: 'trackLabel', headerText: 'สายงาน', width: 88 },
    { field: 'milestoneLabel', headerText: 'ชนิด', width: 108 },
    { field: 'sourceLabel', headerText: 'แหล่งข้อมูล', width: 96, cellType: 'badge', toneMap: this.sourceToneMap },
    { field: 'activeLabel', headerText: 'สถานะ', width: 92, cellType: 'badge', toneMap: this.activeToneMap },
    { field: 'actions', headerText: 'จัดการ', width: 135, textAlign: 'Center', allowFiltering: false, allowSorting: false },
  ];

  protected readonly statusColumns: SfGridColumn[] = [
    { field: 'name', headerText: 'ชื่อสถานะ (OP Status)', width: 195 },
    { field: 'opStatusId', headerText: 'รหัส myProject', width: 126, textAlign: 'Right', cellType: 'code' },
    { field: 'stageBucket', headerText: 'คอลัมน์บอร์ด', width: 128, cellType: 'badge', badgeTone: 'teal' },
    { field: 'flagsLabel', headerText: 'กฎคะแนน / Fair Cutoff', width: 165 },
    { field: 'sourceLabel', headerText: 'แหล่งข้อมูล', width: 96, cellType: 'badge', toneMap: this.sourceToneMap },
    { field: 'activeLabel', headerText: 'สถานะ', width: 92, cellType: 'badge', toneMap: this.activeToneMap },
    { field: 'actions', headerText: 'จัดการ', width: 135, textAlign: 'Center', allowFiltering: false, allowSorting: false },
  ];

  protected readonly priorityColumns: SfGridColumn[] = [
    { field: 'rankOrder', headerText: 'ลำดับ', width: 80, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'name', headerText: 'ระดับความสำคัญ (Priority)', width: 195 },
    { field: 'opPriorityId', headerText: 'รหัส myProject', width: 126, textAlign: 'Right', cellType: 'code' },
    { field: 'defaultLabel', headerText: 'ค่าเริ่มต้น', width: 105 },
    { field: 'sourceLabel', headerText: 'แหล่งข้อมูล', width: 98, cellType: 'badge', toneMap: this.sourceToneMap },
    { field: 'activeLabel', headerText: 'สถานะ', width: 94, cellType: 'badge', toneMap: this.activeToneMap },
    { field: 'actions', headerText: 'จัดการ', width: 135, textAlign: 'Center', allowFiltering: false, allowSorting: false },
  ];

  protected readonly roleColumns: SfGridColumn[] = [
    { field: 'codeLabel', headerText: 'รหัส', width: 70, cellType: 'code' },
    { field: 'name', headerText: 'ชื่อบทบาท (Role)', width: 200 },
    { field: 'baseAccess', headerText: 'ระดับสิทธิ์ฐาน', width: 116, cellType: 'badge', toneMap: this.baseAccessToneMap },
    { field: 'overrideLabel', headerText: 'สิทธิ์เฉพาะโมดูล', width: 126 },
    { field: 'sourceLabel', headerText: 'แหล่งข้อมูล', width: 92, cellType: 'badge', toneMap: this.sourceToneMap },
    { field: 'activeLabel', headerText: 'สถานะ', width: 88, cellType: 'badge', toneMap: this.activeToneMap },
    { field: 'actions', headerText: 'จัดการ', width: 192, textAlign: 'Center', allowFiltering: false, allowSorting: false },
  ];

  protected readonly groupGridOptions: SfGridOptions = listGridOptions({ id: 'master-groups-grid-v2', pageSize: 15, search: false });
  protected readonly typeGridOptions: SfGridOptions = listGridOptions({ id: 'master-types-grid-v2', pageSize: 15, search: false });
  protected readonly statusGridOptions: SfGridOptions = listGridOptions({ id: 'master-statuses-grid-v2', pageSize: 15, search: false });
  protected readonly priorityGridOptions: SfGridOptions = listGridOptions({ id: 'master-priorities-grid-v2', pageSize: 15, search: false });
  protected readonly roleGridOptions: SfGridOptions = listGridOptions({ id: 'master-roles-grid-v3', pageSize: 15, search: false });

  private readonly route = inject(ActivatedRoute);

  constructor() {
    void this.scorecard.whenReady().then(() => this.reload());
    // Deep link, e.g. /admin/master-data?tab=roles from the 5-role matrix on /admin.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const tab = params.get('tab');
      if (tab) this.setTab(tab);
    });
  }

  protected setTab(id: string): void {
    if (id === 'groups' || id === 'types' || id === 'statuses' || id === 'priorities' || id === 'roles') {
      this.activeTab.set(id);
      this.searchQuery.set('');
    }
  }

  protected async reload(): Promise<void> {
    this.accessRefreshKey.update((n) => n + 1);
    this.loading.set(true);
    this.error.set('');
    try {
      const res = await this.api.getMasterData(true);
      this.applySnapshot(res);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'ไม่สามารถโหลดทะเบียนระบบได้');
    } finally {
      this.loading.set(false);
    }
  }

  private applySnapshot(res: {
    groups?: MasterGroup[];
    types?: MasterType[];
    statuses?: MasterStatus[];
    priorities?: MasterPriority[];
    roles?: MasterRole[];
  }): void {
    const groups = res.groups ?? [];
    const types = res.types ?? [];
    const statuses = res.statuses ?? [];
    const priorities = res.priorities ?? [];
    const roles = res.roles ?? [];
    this.groups.set(groups);
    this.types.set(types);
    this.statuses.set(statuses);
    this.priorities.set(priorities);
    this.roles.set(roles);
    applyMasterRegistrySnapshot({
      groups: groups.filter((g) => g.active),
      types: types.filter((t) => t.active),
      statuses: statuses.filter((s) => s.active),
      priorities: priorities.filter((p) => p.active),
      roles: roles.filter((r) => r.active),
    });
  }

  protected async syncFromMyProject(): Promise<void> {
    if (!this.canEdit() || this.syncing()) return;
    this.syncing.set(true);
    this.error.set('');
    try {
      const res = await this.api.syncMasterDataFromOpenProject();
      if (!res.ok) {
        const msg = res.message || 'ซิงก์ทะเบียนจาก myProject ไม่สำเร็จ';
        this.error.set(msg);
        this.notice.warning(msg);
        return;
      }
      this.applySnapshot(res);
      const c = res.counts;
      const msg = c
        ? `ซิงก์สำเร็จ · กรุ๊ป ${c.groups} (สมาชิก ${c.groupMembers}) · Type ${c.types} · สถานะ ${c.statuses} · Priority ${c.priorities} · Role ${c.roles}`
        : 'ซิงก์ทะเบียนจาก myProject สำเร็จ';
      this.notice.success(msg, 'ซิงก์ทะเบียนระบบ');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ซิงก์ทะเบียนไม่สำเร็จ';
      this.error.set(msg);
      this.notice.error(msg);
    } finally {
      this.syncing.set(false);
    }
  }

  protected openCreateModal(): void {
    const tab = this.activeTab();
    this.editTab.set(tab);
    this.editId.set(undefined);
    this.formName.set('');
    this.formDescription.set('');
    this.formTeamId.set('');
    this.formColor.set('');
    this.formActive.set(true);
    this.formSortOrder.set(100);
    this.formIsMilestone.set(false);
    this.formScoringCategory.set('Feature');
    this.formDefaultTrack.set('');
    this.formIsClosed.set(false);
    this.formStageBucket.set('Backlog');
    this.formIsFairCutoff.set(false);
    this.formIsReopenTrigger.set(false);
    this.formIsDefault.set(false);
    this.formCode.set('');
    this.formBaseAccess.set('member');
    this.editModalOpen.set(true);
  }

  protected openEditModal(tab: MasterTab, row: any): void {
    this.editTab.set(tab);
    this.editId.set(row.id);
    this.formName.set(row.name ?? '');
    this.formActive.set(row.active !== false);
    this.formSortOrder.set(Number(row.sortOrder ?? row.rankOrder ?? 100));
    this.formColor.set(row.color ?? '');
    this.formDescription.set(row.description ?? '');
    this.formTeamId.set(row.teamId ?? '');
    this.formIsMilestone.set(Boolean(row.isMilestone));
    this.formScoringCategory.set((row.scoringCategory as TicketType) ?? 'Feature');
    this.formDefaultTrack.set(row.defaultTrack ?? '');
    this.formIsClosed.set(Boolean(row.isClosed));
    this.formStageBucket.set((row.stageBucket as WorkflowStatus) ?? 'Backlog');
    this.formIsFairCutoff.set(Boolean(row.isFairCutoff));
    this.formIsReopenTrigger.set(Boolean(row.isReopenTrigger));
    this.formIsDefault.set(Boolean(row.isDefault));
    this.formCode.set(row.code ?? '');
    this.formBaseAccess.set((row.baseAccess as AccessRole) ?? 'member');
    this.editModalOpen.set(true);
  }

  protected closeEditModal(): void {
    this.editModalOpen.set(false);
  }

  protected async saveEditModal(): Promise<void> {
    const name = this.formName().trim();
    if (!name || this.saving()) {
      this.notice.warning('กรุณากรอกชื่อรายการ');
      return;
    }
    this.saving.set(true);
    try {
      const tab = this.editTab();
      const id = this.editId();
      if (tab === 'groups') {
        await this.api.saveMasterGroup({
          id,
          name,
          description: this.formDescription(),
          teamId: this.formTeamId() || null,
          active: this.formActive(),
          sortOrder: this.formSortOrder(),
        });
      } else if (tab === 'types') {
        await this.api.saveMasterType({
          id,
          name,
          color: this.formColor() || null,
          isMilestone: this.formIsMilestone(),
          scoringCategory: this.formScoringCategory(),
          defaultTrack: (this.formDefaultTrack() as Track) || null,
          active: this.formActive(),
          sortOrder: this.formSortOrder(),
        });
      } else if (tab === 'statuses') {
        await this.api.saveMasterStatus({
          id,
          name,
          color: this.formColor() || null,
          isClosed: this.formIsClosed(),
          stageBucket: this.formStageBucket(),
          isFairCutoff: this.formIsFairCutoff(),
          isReopenTrigger: this.formIsReopenTrigger(),
          active: this.formActive(),
          sortOrder: this.formSortOrder(),
        });
      } else if (tab === 'priorities') {
        await this.api.saveMasterPriority({
          id,
          name,
          color: this.formColor() || null,
          rankOrder: this.formSortOrder(),
          isDefault: this.formIsDefault(),
          active: this.formActive(),
        });
      } else if (tab === 'roles') {
        await this.api.saveMasterRole({
          id,
          name,
          code: this.formCode() || null,
          baseAccess: this.formBaseAccess(),
          description: this.formDescription(),
          active: this.formActive(),
          sortOrder: this.formSortOrder(),
        });
      }
      this.editModalOpen.set(false);
      await this.reload();
      this.notice.success(`บันทึก "${name}" เรียบร้อยแล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected openMembersModal(group: MasterGroup): void {
    this.membersTargetGroup.set(group);
    this.selectedMemberIds.set([...(group.memberIds ?? [])]);
    this.membersModalOpen.set(true);
  }

  protected onMembersChange(val: unknown): void {
    const arr = Array.isArray(val) ? val.map(String) : [];
    this.selectedMemberIds.set(arr);
  }

  protected async saveGroupMembers(): Promise<void> {
    const g = this.membersTargetGroup();
    if (!g || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.setMasterGroupMembers(g.id, this.selectedMemberIds());
      this.membersModalOpen.set(false);
      await this.reload();
      this.notice.success(`บันทึกสมาชิกกรุ๊ป ${g.name} เรียบร้อยแล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกสมาชิกไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async openRolePermissionsModal(role: MasterRole): Promise<void> {
    this.permTargetRole.set(role);
    this.permRows.set([]);
    this.permModalOpen.set(true);
    this.permLoading.set(true);
    try {
      const res = await this.api.getMasterRolePermissions(role.id);
      this.permRows.set(res.permissions);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'โหลดสิทธิ์ไม่สำเร็จ');
      this.permModalOpen.set(false);
    } finally {
      this.permLoading.set(false);
    }
  }

  protected togglePerm(moduleKey: string, action: RbacAction, checked: boolean): void {
    this.permRows.update((rows) =>
      rows.map((r) => (r.moduleKey === moduleKey ? { ...r, [action]: checked, isOverride: true } : r)),
    );
  }

  protected moduleName(key: string): string {
    return this.rbacModules.find((m) => m.key === key)?.name ?? key;
  }

  protected async saveRolePermissions(): Promise<void> {
    const role = this.permTargetRole();
    if (!role || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.saveMasterRolePermissions(role.id, this.permRows());
      this.permModalOpen.set(false);
      await this.reload();
      this.notice.success(`บันทึกสิทธิ์ Role "${role.name}" เรียบร้อยแล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกสิทธิ์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async resetRolePermissions(): Promise<void> {
    const role = this.permTargetRole();
    if (!role || this.saving()) return;
    this.saving.set(true);
    try {
      const res = await this.api.resetMasterRolePermissions(role.id);
      this.permRows.set(res.permissions);
      await this.reload();
      this.notice.info(`รีเซ็ตสิทธิ์ "${role.name}" กลับตามระดับฐาน (${role.baseAccess}) แล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'รีเซ็ตสิทธิ์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected confirmDelete(tab: MasterTab, row: { id: string; name: string }): void {
    this.pendingDelete.set({ tab, id: row.id, name: row.name });
    this.deleteConfirm?.open();
  }

  protected async executeDelete(): Promise<void> {
    const p = this.pendingDelete();
    if (!p || this.saving()) return;
    this.saving.set(true);
    try {
      if (p.tab === 'groups') await this.api.deleteMasterGroup(p.id);
      else if (p.tab === 'types') await this.api.deleteMasterType(p.id);
      else if (p.tab === 'statuses') await this.api.deleteMasterStatus(p.id);
      else if (p.tab === 'priorities') await this.api.deleteMasterPriority(p.id);
      else if (p.tab === 'roles') await this.api.deleteMasterRole(p.id);
      this.pendingDelete.set(null);
      await this.reload();
      this.notice.success(`ลบ "${p.name}" เรียบร้อยแล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ลบรายการไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected setFormScoringCategory(v: string): void {
    this.formScoringCategory.set(v as TicketType);
  }

  protected setFormStageBucket(v: string): void {
    this.formStageBucket.set(v as WorkflowStatus);
  }

  protected setFormBaseAccess(v: string): void {
    this.formBaseAccess.set(v as AccessRole);
  }

  protected async syncAllProjectsMemberships(): Promise<void> {
    if (!this.canEdit() || this.syncingMemberships()) return;
    this.syncingMemberships.set(true);
    try {
      const res = await this.api.syncAllProjectMemberships();
      if (!res.ok) {
        this.notice.error(res.message || 'ซิงก์สมาชิกโปรเจกต์ทั้งหมดไม่สำเร็จ');
        return;
      }
      const errCount = res.errors?.length ?? 0;
      const accessChanged = res.accessChanged ?? 0;
      this.notice.success(
        `ซิงก์สมาชิกโปรเจกต์แล้ว ${res.projectsSynced ?? 0} โปรเจกต์ (${res.totalMemberships ?? 0} รายการ)${errCount > 0 ? ` · ข้าม ${errCount}` : ''}${accessChanged > 0 ? ` · ปรับสิทธิ์ตาม myProject ${accessChanged} คน` : ''}`,
      );
      this.accessRefreshKey.update((n) => n + 1);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ซิงก์สมาชิกโปรเจกต์ไม่สำเร็จ');
    } finally {
      this.syncingMemberships.set(false);
    }
  }

  protected async openInspectModal(): Promise<void> {
    const firstPerson = this.peopleOptions()[0]?.value ?? '';
    if (!this.inspectPersonId() && firstPerson) {
      this.inspectPersonId.set(firstPerson);
    }
    this.inspectModalOpen.set(true);
    await this.loadInspectSnapshot();
  }

  protected onInspectPersonChange(personId: string): void {
    this.inspectPersonId.set(personId ?? '');
    void this.loadInspectSnapshot();
  }

  protected onInspectProjectChange(projectIdStr: string): void {
    this.inspectProjectIdStr.set(projectIdStr ?? '');
    void this.loadInspectSnapshot();
  }

  private async loadInspectSnapshot(): Promise<void> {
    const pid = this.inspectPersonId().trim();
    if (!pid) {
      this.inspectSnapshot.set(null);
      return;
    }
    this.inspectLoading.set(true);
    try {
      const rawProj = this.inspectProjectIdStr().trim();
      const projectId = rawProj && Number.isFinite(Number(rawProj)) ? Number(rawProj) : null;
      const res = await this.api.getEffectivePermissions({ personId: pid, projectId });
      this.inspectSnapshot.set(res);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ไม่สามารถคำนวณสิทธิ์รายบุคคลได้');
      this.inspectSnapshot.set(null);
    } finally {
      this.inspectLoading.set(false);
    }
  }
}
