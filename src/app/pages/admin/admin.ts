import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { SCORING_ADMIN_TABS } from '../../core/navigation';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import {
  alertRules,
  canEditAdmin,
  currentViewer,
  departmentTrackOverrides,
  levelOverrides,
  onTimeTargetPct,
  resetDepartmentTrackOverrides,
  setAlertRules,
  setDepartmentTrackOverride,
  setPersonAccess,
  setPersonLevel,
  setTrackWeights,
  setViewer,
  setWeeklyQuota,
  trackWeights,
  weeklyQuotas,
} from '../../core/admin-settings';
import {
  ApiClient,
  AuditLogDto,
  AuditVerifyDto,
  RetentionRunDto,
  ScoreMetaDto,
  ScoreRecomputeDto,
} from '../../core/api-client';
import { AccessRole, Level, Person, TrackCode, normalizeTrack, trackShortLabel } from '../../core/models';
import { mapDepartmentToTeam } from '../../../../shared/domain/op-team-staging';
import { trackToneMap } from '../../shared/ui/badge';
import {
  ALL_ROLES,
  DEFAULT_RBAC_MATRIX,
  RBAC_MODULES,
  ROLE_LABELS,
  RbacAction,
  RbacModuleDef,
  RbacRolePermission,
} from '../../../../shared/domain/rbac';
import { ShellNotice } from '../../core/shell-notice';
import { DEFAULT_TRACK_WEIGHTS } from '../../core/scoring';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { beToCe, ceToBe, createYearCycle, type ScorecardCycleStatus } from '../../../../shared/domain/scorecard-cycle';
import { TeamVisibilityRule } from '../../../../shared/domain/team-visibility';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { listOrgTeamOptions, listWorkspaceTrackChipOptions } from '../../../../shared/domain/workspace-scope';
import {
  AsideNavItem,
  ConfirmDialogComponent,
  DateOnlyPipe,
  DateTimePipe,
  FilterChipOption,
  FilterChipsComponent,
  FormFieldComponent,
  PageHeadComponent,
  PersonAvatarComponent,
  ProfileCardComponent,
  SectionCardComponent,
  lookupTeamName,
  StatusBadgeComponent,
  WorkspaceAsidebarComponent,
} from '../../shared/ui';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../shared/sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfMultiSelectComponent } from '../../shared/sf/sf-multiselect/sf-multiselect';
import { SfNumberComponent } from '../../shared/sf/sf-number/sf-number';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';

const ADMIN_SECTIONS = ['cycles', 'users', 'rbac', 'matrix', 'scoring', 'audit', 'governance'] as const;
type AdminSection = (typeof ADMIN_SECTIONS)[number];

function isAdminSection(id: string): id is AdminSection {
  return (ADMIN_SECTIONS as readonly string[]).includes(id);
}

@Component({
  selector: 'app-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TabScrollerDirective,
    SfButtonComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    DateOnlyPipe,
    DateTimePipe,
    PageHeadComponent,
    PersonAvatarComponent,
    ProfileCardComponent,
    SectionCardComponent,
    FormFieldComponent,
    StatusBadgeComponent,
    WorkspaceAsidebarComponent,
    SfCheckboxComponent,
    SfDatePickerComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfMessageComponent,
    SfMultiSelectComponent,
    SfNumberComponent,
    SfProgressComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './admin.html',
})
export class AdminPage {
  protected readonly pageName = pageName;
  protected readonly trackShortLabel = trackShortLabel;
  protected readonly trackToneMap = trackToneMap;
  protected readonly Math = Math;
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly notice = inject(ShellNotice);
  protected readonly theme = inject(ThemeService);

  protected readonly adminSection = signal<AdminSection>('users');
  /** Scoring sections (โควตา & น้ำหนัก, รอบประเมิน) belong to the scoring hub; the rest to system settings. */
  protected readonly inScoringHub = computed(() => SCORING_ADMIN_TABS.includes(this.adminSection()));
  protected readonly adminNavItems = computed<AsideNavItem[]>(() =>
    this.allAdminNavItems().filter((item) => SCORING_ADMIN_TABS.includes(item.id) === this.inScoringHub()),
  );
  private readonly allAdminNavItems = computed<AsideNavItem[]>(() => [
    { id: 'users', label: 'สิทธิ์ & พนักงาน', description: 'บทบาท · ระดับ · หัวหน้าสายงาน', icon: 'e-icons e-people', badge: this.scorecard.people().length, badgeTone: 'primary' },
    { id: 'rbac', label: 'เมทริกซ์ 5 บทบาท', description: 'RBAC 13 โมดูล × 7 การกระทำ', icon: 'e-icons e-lock', badgeTone: 'info' },
    { id: 'matrix', label: 'เมทริกซ์ข้ามทีม', description: 'สิทธิ์ดูงานระหว่างแผนก', icon: 'e-icons e-grid-view' },
    { id: 'cycles', label: 'รอบประเมิน', description: 'ปี พ.ศ. · ช่วงวัน · รอบระบบ', icon: 'e-icons e-day', badge: this.cycles().length, badgeTone: 'info' },
    { id: 'scoring', label: 'โควตา & น้ำหนัก', description: 'โควตา MD · น้ำหนัก · แจ้งเตือน', icon: 'e-icons e-settings' },
    { id: 'audit', label: 'ประวัติ Audit Log', description: 'บันทึกการแก้ไขสิทธิ์ล่าสุด', icon: 'e-icons e-clock', badge: this.auditLogs().length || null },
    { id: 'governance', label: 'ธรรมาภิบาลข้อมูล', description: 'คะแนนทางการ · Audit chain · ระยะเก็บข้อมูล', icon: 'e-icons e-lock', badgeTone: 'warning', badge: this.auditVerify() && !this.auditVerify()!.ok ? '!' : null },
  ]);
  /** Section clicks go through the URL so the hub menu and top tabs follow. */
  protected openAdminSection(id: string): void {
    if (!isAdminSection(id) || id === this.adminSection()) return;
    if (SCORING_ADMIN_TABS.includes(id)) {
      void this.router.navigate(['/admin', id]);
      return;
    }
    void this.router.navigate(['/admin'], { queryParams: { tab: id === 'users' ? null : id } });
  }

  protected setAdminSection(id: string): void {
    if (isAdminSection(id)) {
      this.adminSection.set(id);
      if (id === 'governance') {
        void this.loadGovernance();
      }
    }
  }

  // ----- Data governance (Score Ledger · audit chain · retention) -----
  protected readonly scoreMeta = signal<ScoreMetaDto | null>(null);
  protected readonly auditVerify = signal<AuditVerifyDto | null>(null);
  protected readonly lastRecompute = signal<ScoreRecomputeDto | null>(null);
  protected readonly lastRetention = signal<RetentionRunDto | null>(null);
  protected readonly governanceBusy = signal<'meta' | 'verify' | 'recompute' | 'retention' | null>(null);
  protected readonly ledgerParity = this.scorecard.ledgerParity;

  protected async loadGovernance(): Promise<void> {
    if (!this.scorecard.usingApi() || this.governanceBusy()) return;
    this.governanceBusy.set('meta');
    try {
      this.scoreMeta.set(await this.api.getScoreMeta());
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'โหลดสถานะคะแนนไม่สำเร็จ', 'ธรรมาภิบาลข้อมูล');
    } finally {
      this.governanceBusy.set(null);
    }
  }

  protected async verifyAuditChain(): Promise<void> {
    this.governanceBusy.set('verify');
    try {
      const res = await this.api.verifyAuditChain();
      this.auditVerify.set(res);
      if (res.ok) {
        this.notice.success(`ตรวจ ${res.rows.toLocaleString('th-TH')} รายการ ไม่พบการแก้ไข`, 'Audit chain สมบูรณ์');
      } else {
        this.notice.error(`พบจุดผิดปกติ ${res.problems.length} รายการ`, 'Audit chain ไม่สมบูรณ์');
      }
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ตรวจ audit chain ไม่สำเร็จ', 'Audit chain');
    } finally {
      this.governanceBusy.set(null);
    }
  }

  protected async recomputeScores(): Promise<void> {
    this.governanceBusy.set('recompute');
    try {
      const res = await this.api.recomputeScores();
      this.lastRecompute.set(res);
      if (res.ok) {
        this.notice.success(`อัปเดต ${res.changed ?? 0} จาก ${res.tickets ?? 0} ใบ`, 'คำนวณคะแนนใหม่แล้ว');
        await this.scorecard.loadLedgerTotals();
      } else {
        this.notice.warning(res.message ?? 'ลองใหม่อีกครั้งภายหลัง', 'คำนวณคะแนนใหม่');
      }
      this.scoreMeta.set(await this.api.getScoreMeta());
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'คำนวณคะแนนใหม่ไม่สำเร็จ', 'คำนวณคะแนนใหม่');
    } finally {
      this.governanceBusy.set(null);
    }
  }

  protected async runRetention(): Promise<void> {
    this.governanceBusy.set('retention');
    try {
      const res = await this.api.runRetention();
      this.lastRetention.set(res);
      const total = res.audit + res.scoreHistory + res.syncRuns + res.feedback;
      this.notice.success(total ? `ลบข้อมูลที่เกินระยะเก็บ ${total} รายการ` : 'ไม่มีข้อมูลที่เกินระยะเก็บ', 'ระยะเก็บข้อมูล');
      void this.loadAuditLogs();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ลบข้อมูลตามระยะเก็บไม่สำเร็จ', 'ระยะเก็บข้อมูล');
    } finally {
      this.governanceBusy.set(null);
    }
  }

  protected readonly auditColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 65, textAlign: 'Right', cellType: 'code' },
    { field: 'actorName', headerText: 'ผู้ดำเนินการ', width: 120, cellType: 'person' },
    { field: 'action', headerText: 'การกระทำ', width: 155, cellType: 'code' },
    { field: 'target', headerText: 'เป้าหมาย', width: 115 },
    { field: 'detail', headerText: 'รายละเอียด', width: 205 },
    { field: 'createdAt', headerText: 'เวลา', width: 140, cellType: 'datetime' },
  ];
  protected readonly auditGridOptions: SfGridOptions = listGridOptions({
    id: 'admin-audit-grid-v2',
    height: '260',
    excelExport: true,
    exportFileName: 'admin-audit-log',
  });

  protected readonly fields = { text: 'text', value: 'value' };
  protected readonly devLoginEnabled = this.scorecard.devLoginEnabled;
  protected readonly devLoginTarget = signal('');
  /** Real people for the dev-login picker (only shown when the server allows dev login). */
  protected readonly devLoginOptions = computed(() =>
    this.scorecard
      .roster()
      .filter((person) => person.active !== false)
      .map((person) => ({ text: `${person.nickname || person.fullName} · ${person.access}`, value: person.id }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );
  protected readonly levelOptions = [
    { text: 'Senior', value: 'Senior' },
    { text: 'Mid', value: 'Mid' },
    { text: 'Junior', value: 'Junior' },
    { text: 'เดือนแรก', value: 'FirstMonth' },
  ];
  protected readonly accessOptions = [
    { text: 'Admin (ผู้ดูแลระบบสูงสุด)', value: 'admin' },
    { text: 'Executive (ผู้บริหาร)', value: 'executive' },
    { text: 'Manager (ผู้จัดการฝ่าย)', value: 'manager' },
    { text: 'Lead / Senior (หัวหน้าทีม)', value: 'lead' },
    { text: 'Member (พนักงานทั่วไป)', value: 'member' },
  ];
  protected readonly departmentTrackOptions = [
    { text: 'อัตโนมัติ (ตามกฎ myProject)', value: 'AUTO' },
    { text: 'IMP · Implement', value: 'IMP' },
    { text: 'RND · R&D', value: 'RND' },
    { text: 'QA · QA / Tester', value: 'QA' },
    { text: 'UXBA · UX / BA', value: 'UXBA' },
    { text: 'SUP · Support', value: 'SUP' },
    { text: 'INFRA · Infra / DevOps', value: 'INFRA' },
  ];
  protected readonly departmentTrackSaving = signal(false);

  protected readonly departmentTrackRows = computed(() => {
    const overrides = departmentTrackOverrides();
    const byDept = new Map<string, { count: number; tracks: Set<TrackCode> }>();
    for (const p of this.scorecard.people()) {
      if (p.active === false) continue;
      const dept = (p.department ?? '').trim();
      if (!dept) continue;
      const entry = byDept.get(dept) ?? { count: 0, tracks: new Set<TrackCode>() };
      entry.count += 1;
      entry.tracks.add(normalizeTrack(p.track));
      byDept.set(dept, entry);
    }
    for (const dept of Object.keys(overrides)) {
      if (!byDept.has(dept)) {
        byDept.set(dept, { count: 0, tracks: new Set<TrackCode>() });
      }
    }
    return [...byDept.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'th'))
      .map(([department, info]) => {
        const autoTrack = normalizeTrack(mapDepartmentToTeam(department).track);
        const override = overrides[department] ?? null;
        const effectiveTrack = override ?? autoTrack;
        return {
          department,
          count: info.count,
          autoTrack,
          effectiveTrack,
          selectedValue: override ?? 'AUTO',
          source: override ? ('override' as const) : ('auto' as const),
          mixedRoleTracks: !override && info.tracks.size > 1,
          tone: trackToneMap[effectiveTrack] ?? 'primary',
        };
      });
  });

  protected readonly departmentOverrideCount = computed(() => Object.keys(departmentTrackOverrides()).length);
  protected readonly departmentTrackColumns: SfGridColumn[] = [
    { field: 'department', headerText: 'แผนกจาก myProject', width: 260, cellType: 'title-sub', subtitleField: 'mixedNote' },
    { field: 'count', headerText: 'พนักงาน', width: 110, textAlign: 'Right', cellType: 'metric', suffix: ' คน' },
    { field: 'effectiveTrackLabel', headerText: 'สายงานที่ใช้อยู่', width: 180, cellType: 'badge', toneMap: trackToneMap },
    { field: 'sourceLabel', headerText: 'ที่มา', width: 170, cellType: 'badge' },
    { field: 'selectedValue', headerText: 'กำหนดสายงานคิดคะแนน', width: 240, allowFiltering: false, allowSorting: false },
  ];
  protected readonly departmentTrackGridOptions: SfGridOptions = listGridOptions({
    id: 'admin-department-track-grid',
    excelExport: true,
    csvExport: true,
    exportFileName: 'department-tracks',
  });
  protected readonly departmentTrackGridRows = computed(() =>
    this.departmentTrackRows().map((row) => ({
      ...row,
      mixedNote: row.mixedRoleTracks ? 'มีบางคนแยกสายตามตำแหน่ง/ฝ่ายย่อย (เช่น QA, UX/BA)' : '',
      effectiveTrackLabel: `${row.effectiveTrack} · ${trackShortLabel(row.effectiveTrack)}`,
      sourceLabel: row.source === 'override' ? 'กำหนดเอง' : `อัตโนมัติ (${row.autoTrack})`,
      sourceTone: row.source === 'override' ? 'violet' : 'secondary',
    })),
  );

  protected readonly sixTrackFormulas = computed(() => {
    const w = trackWeights();
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    return [
      {
        code: 'IMP' as TrackCode,
        label: 'Implement (IMP)',
        tone: trackToneMap['IMP'] ?? 'primary',
        editable: true,
        formula: `คะแนนใบงาน ${pct(w.implement.ticket)} · แผน ${pct(w.implement.plan)} · ความแม่นยำ ${pct(w.implement.accuracy)} · คุณภาพ ${pct(w.implement.quality)}`,
      },
      {
        code: 'RND' as TrackCode,
        label: 'R&D (RND)',
        tone: trackToneMap['RND'] ?? 'teal',
        editable: true,
        formula: `หลักฐานส่งมอบ (DoD) ${pct(w.research.dod)} · งานทดลอง (Spike) ${pct(w.research.spike)} · ผลลัพธ์รับเข้า ${pct(w.research.outcome)} · รีวิว & Reopen ${pct(w.research.review)}`,
      },
      {
        code: 'QA' as TrackCode,
        label: 'QA / Tester (QA)',
        tone: trackToneMap['QA'] ?? 'info',
        editable: false,
        formula: 'คะแนนใบงาน 40% · ความแม่นยำ 25% · คุณภาพ 20% · DoD / แผน 15%',
      },
      {
        code: 'UXBA' as TrackCode,
        label: 'UX / BA (UXBA)',
        tone: trackToneMap['UXBA'] ?? 'violet',
        editable: false,
        formula: 'ความแม่นยำ 40% · คะแนนใบงาน 25% · คุณภาพ 20% · แผน 15%',
      },
      {
        code: 'SUP' as TrackCode,
        label: 'Support (SUP)',
        tone: trackToneMap['SUP'] ?? 'warning',
        editable: false,
        formula: 'คะแนนใบงาน 45% · แผน 20% · คุณภาพ 20% · ความแม่นยำ 15%',
      },
      {
        code: 'INFRA' as TrackCode,
        label: 'Infra / DevOps (INFRA)',
        tone: trackToneMap['INFRA'] ?? 'coral',
        editable: false,
        formula: 'คะแนนใบงาน 40% · คุณภาพ 25% · ความแม่นยำ 20% · แผน 15%',
      },
    ];
  });

  protected async onDepartmentTrackChange(department: string, raw: string): Promise<void> {
    if (!this.canEdit() || this.departmentTrackSaving()) return;
    const next: TrackCode | null = raw === 'AUTO' ? null : (raw as TrackCode);
    if (!setDepartmentTrackOverride(department, next)) return;
    this.departmentTrackSaving.set(true);
    try {
      await this.persistSettings();
      if (this.usingApi()) {
        await this.scorecard.reloadFromApi();
      }
      this.appendLocalAudit(
        'settings.department_track',
        department,
        next ? `กำหนดสายงานคิดคะแนนเป็น ${next}` : 'คืนค่ากลับเป็นอัตโนมัติตาม myProject',
      );
    } finally {
      this.departmentTrackSaving.set(false);
    }
  }

  protected async onResetDepartmentTracks(): Promise<void> {
    if (!this.canEdit() || this.departmentTrackSaving() || this.departmentOverrideCount() === 0) return;
    if (!resetDepartmentTrackOverrides()) return;
    this.departmentTrackSaving.set(true);
    try {
      await this.persistSettings();
      if (this.usingApi()) {
        await this.scorecard.reloadFromApi();
      }
      this.appendLocalAudit('settings.department_track.reset', 'all', 'ล้างการกำหนดสายงานรายแผนกทั้งหมด');
    } finally {
      this.departmentTrackSaving.set(false);
    }
  }
  protected readonly levels: readonly Level[] = ['Senior', 'Mid', 'Junior', 'FirstMonth'];
  protected readonly viewer = currentViewer;
  protected readonly session = currentSession;
  protected readonly canEdit = canEditAdmin;
  protected readonly quotas = weeklyQuotas;
  protected readonly onTimeTarget = onTimeTargetPct;
  protected readonly roster = this.scorecard.roster;
  protected readonly personQuery = signal('');
  protected readonly cycles = this.scorecard.cycles;
  protected readonly activeCycleId = this.scorecard.activeCycleId;
  protected readonly cycleBusy = signal(false);
  protected readonly cycleMessage = signal('');
  protected readonly cycleError = signal('');
  private readonly nowBe = ceToBe(new Date().getFullYear());
  protected readonly cycleYearBe = signal(this.nowBe);
  protected readonly cycleLabel = signal(`ปี ${this.nowBe}`);
  protected readonly cycleStartOn = signal(`${beToCe(this.nowBe)}-01-01`);
  protected readonly cycleEndOn = signal(`${beToCe(this.nowBe)}-12-31`);
  protected readonly cycleTeamIds = signal<string[]>([]);
  protected readonly cycleStatus = signal<ScorecardCycleStatus>('open');
  protected readonly cycleStatusOptions = [
    { text: 'เปิด (open)', value: 'open' },
    { text: 'ร่าง (draft)', value: 'draft' },
    { text: 'ปิด (closed)', value: 'closed' },
  ];
  protected readonly cycleTeamOptions = computed(() =>
    listOrgTeamOptions(this.scorecard.people(), this.scorecard.teams()).map((row) => ({
      text: row.label,
      value: row.id,
    })),
  );
  protected readonly auditLogs = signal<AuditLogDto[]>([
    {
      id: 1,
      actorId: 'paweena',
      actorName: 'ปวีณา',
      action: 'system.bootstrap',
      target: 'scorecard',
      detail: 'เริ่มต้นระบบตัวกลางซิงก์และตรวจสอบคะแนนใบงาน',
      createdAt: '2025-10-31T09:00:00Z',
    },
  ]);

  protected readonly rosterViewMode = signal<'grid' | 'card'>('grid');
  protected readonly rosterViewOptions: FilterChipOption[] = [
    { id: 'grid', label: 'ตาราง' },
    { id: 'card', label: 'การ์ด' },
  ];

  protected setRosterView(id: string): void {
    if (id === 'grid' || id === 'card') {
      this.rosterViewMode.set(id);
    }
  }
  protected readonly rosterCardPage = signal(1);
  protected readonly rosterCardPageSize = 12;

  protected readonly rosterGridColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 165 },
    { field: 'role', headerText: 'ตำแหน่ง / อีเมล', width: 165, visible: false },
    { field: 'track', headerText: 'สายงาน', width: 80, textAlign: 'Center' },
    { field: 'access', headerText: 'บทบาท (Role)', width: 135 },
    { field: 'manager', headerText: 'หัวหน้าสายงาน', width: 140 },
    { field: 'level', headerText: 'ระดับ', width: 95 },
    { field: 'allowedTeams', headerText: 'ทีมที่มองเห็นได้', width: 175 },
  ];

  protected readonly managerOptions = computed(() => [
    { text: '-- ไม่มี (สูงสุดในสายงาน) --', value: '' },
    ...this.scorecard.people().map((p) => ({
      text: `${p.nickname} · ${p.role || p.jobTitle || p.level} (${p.access ?? 'member'})`,
      value: p.id,
    })),
  ]);

  protected readonly visibilityMessage = signal('');
  protected readonly visibilityError = signal('');
  protected readonly visibilityBusy = signal(false);
  protected readonly matrixRules = signal<TeamVisibilityRule[]>([]);
  private readonly matrixInitialized = signal(false);

  protected readonly orgTeams = computed(() =>
    listOrgTeamOptions(this.scorecard.people(), this.scorecard.teams()),
  );

  /** Cycle team ids → team names (unknown ids stay as-is). */
  protected teamNames(ids: readonly string[]): string {
    const byId = new Map(this.orgTeams().map((t) => [t.id, t.label]));
    return ids.map((id) => byId.get(id) ?? id).join(', ');
  }

  protected readonly teamSelectOptions = computed(() =>
    this.orgTeams().map((t) => ({ text: t.label, value: t.id })),
  );

  protected rosterAllowedTeams(person: Person): string[] {
    return person.allowedTeams ?? this.scorecard.visibility().userOverrides[person.id] ?? [];
  }

  protected async onAllowedTeams(personId: string, teams: string[]): Promise<void> {
    if (!this.canEdit()) return;
    const ok = await this.scorecard.updateUserAllowedTeams(personId, teams ?? []);
    if (ok) {
      this.notice.success('อัปเดตสิทธิ์การมองเห็นทีมสำเร็จ');
    }
  }

  protected isTeamSharing(sourceId: string, targetId: string): boolean {
    const rules = this.matrixRules();
    return rules.some((r) => r.sourceTeamId === sourceId && r.targetTeamId === targetId);
  }

  protected toggleTeamSharing(sourceId: string, targetId: string, checked: boolean): void {
    if (!this.canEdit()) return;
    this.matrixRules.update((current) => {
      if (checked) {
        if (!current.some((r) => r.sourceTeamId === sourceId && r.targetTeamId === targetId)) {
          return [...current, { sourceTeamId: sourceId, targetTeamId: targetId }];
        }
        return current;
      } else {
        return current.filter((r) => !(r.sourceTeamId === sourceId && r.targetTeamId === targetId));
      }
    });
  }

  protected async saveTeamMatrix(): Promise<void> {
    if (!this.canEdit()) return;
    this.visibilityBusy.set(true);
    this.visibilityError.set('');
    this.visibilityMessage.set('');
    try {
      const ok = await this.scorecard.updateVisibilityMatrix(this.matrixRules());
      if (ok) {
        this.visibilityMessage.set('บันทึกเมทริกซ์การแชร์ทีมเรียบร้อยแล้ว');
        this.notice.success('บันทึกเมทริกซ์การแชร์ทีมสำเร็จ');
      } else {
        this.visibilityError.set('บันทึกไม่สำเร็จ');
      }
    } catch (err) {
      this.visibilityError.set(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      this.visibilityBusy.set(false);
    }
  }

  protected readonly rosterGridOptions: SfGridOptions = listGridOptions({
    id: 'admin-roster-grid-v2',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'team-roster-roles',
    searchFields: ['nickname', 'fullName', 'email', 'role', 'jobTitle', 'id', 'department', 'track', 'level', 'access'],
  });

  protected rosterTeamName(person: Person): string {
    return lookupTeamName(resolvePersonTeamId(person), this.scorecard.teams());
  }

  protected readonly pagedRosterCards = computed(() => {
    const all = this.filteredRoster();
    const page = this.rosterCardPage();
    const start = (page - 1) * this.rosterCardPageSize;
    return all.slice(start, start + this.rosterCardPageSize);
  });

  protected readonly totalCardPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredRoster().length / this.rosterCardPageSize))
  );

  protected setCardPage(page: number): void {
    if (page >= 1 && page <= this.totalCardPages()) {
      this.rosterCardPage.set(page);
    }
  }

  protected readonly rosterTeamFilter = signal('');
  protected readonly rosterTrackFilter = signal('All');
  protected readonly rosterRoleFilter = signal('');

  protected readonly rosterTeamFilterOptions = computed(() => [
    { text: 'ทุกแผนก / ทีม', value: '' },
    ...this.orgTeams().map((t) => ({ text: t.label, value: t.id })),
  ]);

  protected readonly rosterTrackFilterOptions = computed(() =>
    listWorkspaceTrackChipOptions(this.scorecard.people(), this.scorecard.tickets()).map((row) => ({
      text: row.id === 'All' ? 'ทุกสายงาน' : row.label,
      value: row.id,
    })),
  );

  protected readonly rosterRoleFilterOptions = [
    { text: 'ทุกสิทธิ์ (Role)', value: '' },
    { text: 'Admin (ผู้ดูแลระบบ)', value: 'admin' },
    { text: 'Executive (ผู้บริหาร)', value: 'executive' },
    { text: 'Manager (ผู้จัดการ)', value: 'manager' },
    { text: 'Lead (หัวหน้าทีม)', value: 'lead' },
    { text: 'Member (พนักงาน)', value: 'member' },
  ];

  protected readonly hasRosterFilter = computed(
    () =>
      (this.rosterViewMode() === 'card' && !!this.personQuery().trim()) ||
      !!this.rosterTeamFilter() ||
      this.rosterTrackFilter() !== 'All' ||
      !!this.rosterRoleFilter(),
  );

  protected onPersonQuery(value: string): void {
    this.personQuery.set(value ?? '');
    this.rosterCardPage.set(1);
  }

  protected onRosterTeamFilter(value: string): void {
    this.rosterTeamFilter.set(value ?? '');
    this.rosterCardPage.set(1);
  }

  protected onRosterTrackFilter(value: string): void {
    this.rosterTrackFilter.set(value || 'All');
    this.rosterCardPage.set(1);
  }

  protected onRosterRoleFilter(value: string): void {
    this.rosterRoleFilter.set(value ?? '');
    this.rosterCardPage.set(1);
  }

  protected clearRosterFilters(): void {
    this.personQuery.set('');
    this.rosterTeamFilter.set('');
    this.rosterTrackFilter.set('All');
    this.rosterRoleFilter.set('');
    this.rosterCardPage.set(1);
  }

  protected readonly filteredRoster = computed(() => {
    const q = this.rosterViewMode() === 'card' ? this.personQuery().trim().toLowerCase() : '';
    const team = this.rosterTeamFilter();
    const track = this.rosterTrackFilter();
    const role = this.rosterRoleFilter();
    return this.roster().filter((person) => {
      if (team && resolvePersonTeamId(person) !== team) return false;
      if (track !== 'All' && normalizeTrack(person.track) !== normalizeTrack(track)) return false;
      const access = person.access ?? 'member';
      if (role && access !== role) return false;
      if (!q) return true;
      return (
        person.nickname.toLowerCase().includes(q) ||
        (person.fullName ?? '').toLowerCase().includes(q) ||
        person.id.toLowerCase().includes(q) ||
        (person.email ?? '').toLowerCase().includes(q) ||
        (person.role ?? '').toLowerCase().includes(q) ||
        (person.jobTitle ?? '').toLowerCase().includes(q) ||
        (person.department ?? '').toLowerCase().includes(q) ||
        person.track.toLowerCase().includes(q) ||
        person.level.toLowerCase().includes(q) ||
        access.toLowerCase().includes(q)
      );
    });
  });
  protected readonly usingApi = this.scorecard.usingApi;
  protected readonly accessBanner = computed(() => {
    const parts = [
      this.canEdit() ? 'แก้ได้' : 'ดูได้อย่างเดียว',
      this.usingApi() ? 'ต่อ API' : 'ออฟไลน์',
    ];
    const user = this.session();
    if (user) {
      parts.push(`session: ${user.person.nickname} (${user.access})`);
    }
    return parts.join(' · ');
  });
  protected readonly weights = computed(() => {
    const current = trackWeights();
    return {
      implementTicket: Math.round(current.implement.ticket * 100),
      implementPlan: Math.round(current.implement.plan * 100),
      implementAccuracy: Math.round(current.implement.accuracy * 100),
      implementQuality: Math.round(current.implement.quality * 100),
      researchDod: Math.round(current.research.dod * 100),
      researchSpike: Math.round(current.research.spike * 100),
      researchOutcome: Math.round(current.research.outcome * 100),
      researchReview: Math.round(current.research.review * 100),
    };
  });
  protected readonly implementWeightSum = computed(() => {
    const w = this.weights();
    return w.implementTicket + w.implementPlan + w.implementAccuracy + w.implementQuality;
  });
  protected readonly researchWeightSum = computed(() => {
    const w = this.weights();
    return w.researchDod + w.researchSpike + w.researchOutcome + w.researchReview;
  });

  constructor() {
    void this.scorecard.whenReady().then(() => this.loadAuditLogs());
    void this.loadRbacMatrix();
    // Follow route data (scoring/cycles) and ?tab= on every change.
    const routeSection = this.route.snapshot.data['initialSection'] as string | undefined;
    if (routeSection && isAdminSection(routeSection)) {
      this.setAdminSection(routeSection);
    }
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      if (routeSection && isAdminSection(routeSection)) {
        this.setAdminSection(routeSection);
        return;
      }
      const tab = params.get('tab');
      if (tab && SCORING_ADMIN_TABS.includes(tab)) {
        void this.router.navigate(['/admin', tab], { replaceUrl: true });
        return;
      }
      this.setAdminSection(tab && isAdminSection(tab) ? tab : 'users');
    });
    effect(() => {
      const v = this.scorecard.visibility();
      if (!this.matrixInitialized() && v.matrix) {
        this.matrixRules.set([...v.matrix]);
        this.matrixInitialized.set(true);
      }
    });
  }

  protected onCycleYearBe(value: number): void {
    const yearBe = Math.trunc(Number(value || this.nowBe));
    this.cycleYearBe.set(yearBe);
    const yearCe = beToCe(yearBe);
    this.cycleLabel.set(`ปี ${yearBe}`);
    this.cycleStartOn.set(`${yearCe}-01-01`);
    this.cycleEndOn.set(`${yearCe}-12-31`);
  }

  protected onCycleLabel(value: string): void {
    this.cycleLabel.set(value ?? '');
  }

  protected onCycleStart(iso: string): void {
    this.cycleStartOn.set(iso ?? '');
  }

  protected onCycleEnd(iso: string): void {
    this.cycleEndOn.set(iso ?? '');
  }

  protected onCycleTeams(values: string[]): void {
    this.cycleTeamIds.set([...(values ?? [])]);
  }

  protected onCycleStatus(value: string): void {
    if (value === 'open' || value === 'draft' || value === 'closed') {
      this.cycleStatus.set(value);
    }
  }

  protected async reloadCycles(): Promise<void> {
    this.cycleError.set('');
    try {
      await this.scorecard.reloadFromApi();
      this.cycleMessage.set('รีเฟรชรอบจากเซิร์ฟเวอร์แล้ว');
    } catch (err) {
      this.cycleError.set(err instanceof Error ? err.message : 'รีเฟรชรอบไม่สำเร็จ');
    }
  }

  protected readonly cycleFormOpen = signal(false);

  protected toggleCycleForm(): void {
    this.cycleFormOpen.update((v) => !v);
  }

  protected async createCycle(): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.cycleBusy.set(true);
    this.cycleError.set('');
    this.cycleMessage.set('');
    try {
      const draft = createYearCycle({
        yearBe: this.cycleYearBe(),
        label: this.cycleLabel(),
        teamIds: this.cycleTeamIds(),
        status: this.cycleStatus(),
      });
      const result = await this.api.createScorecardCycle({
        yearBe: this.cycleYearBe(),
        label: this.cycleLabel() || draft.label,
        startOn: this.cycleStartOn(),
        endOn: this.cycleEndOn(),
        teamIds: this.cycleTeamIds(),
        status: this.cycleStatus(),
        activate: true,
      });
      if (!result.ok) {
        this.cycleError.set(result.message ?? 'เปิดรอบไม่สำเร็จ');
        return;
      }
      await this.scorecard.reloadFromApi();
      this.cycleMessage.set(`เปิดรอบ ${result.cycle?.label ?? ''} แล้ว และตั้งเป็นรอบระบบ`);
    } catch (err) {
      this.cycleError.set(err instanceof Error ? err.message : 'เปิดรอบไม่สำเร็จ');
    } finally {
      this.cycleBusy.set(false);
    }
  }

  protected async activateCycle(id: string): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.cycleBusy.set(true);
    this.cycleError.set('');
    try {
      const result = await this.api.activateScorecardCycle(id);
      if (!result.ok) {
        this.cycleError.set(result.message ?? 'เปิดเป็นรอบระบบไม่สำเร็จ');
        return;
      }
      await this.scorecard.reloadFromApi();
      this.cycleMessage.set('ตั้งเป็นรอบระบบแล้ว — กด “ใช้รอบระบบ” บนแถบฟิลเตอร์เพื่อกรองทันที');
    } catch (err) {
      this.cycleError.set(err instanceof Error ? err.message : 'เปิดเป็นรอบระบบไม่สำเร็จ');
    } finally {
      this.cycleBusy.set(false);
    }
  }

  /** Cycle waiting for the user to confirm its deletion. */
  protected readonly pendingCycleDelete = signal<{ id: string; label: string } | null>(null);
  protected readonly cycleDeleteMessage = computed(() => {
    const c = this.pendingCycleDelete();
    if (!c) return '';
    const active = c.id === this.activeCycleId() ? ' รอบนี้เป็นรอบระบบอยู่ ตัวกรองที่ใช้รอบนี้จะต้องเลือกใหม่' : '';
    return `ลบรอบ “${c.label}” ออกจากระบบ? การลบย้อนกลับไม่ได้${active}`;
  });

  protected askDeleteCycle(cycle: { id: string; label: string }, dialog: { open(): void }): void {
    if (!this.canEdit()) return;
    this.pendingCycleDelete.set({ id: cycle.id, label: cycle.label });
    dialog.open();
  }

  protected confirmDeleteCycle(): void {
    const c = this.pendingCycleDelete();
    this.pendingCycleDelete.set(null);
    if (c) void this.deleteCycle(c.id);
  }

  protected async deleteCycle(id: string): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.cycleBusy.set(true);
    this.cycleError.set('');
    try {
      const result = await this.api.deleteScorecardCycle(id);
      if (!result.ok) {
        this.cycleError.set(result.message ?? 'ลบรอบไม่สำเร็จ');
        return;
      }
      await this.scorecard.reloadFromApi();
      this.cycleMessage.set('ลบรอบแล้ว');
    } catch (err) {
      this.cycleError.set(err instanceof Error ? err.message : 'ลบรอบไม่สำเร็จ');
    } finally {
      this.cycleBusy.set(false);
    }
  }

  protected async loadAuditLogs(): Promise<void> {
    if (!this.usingApi()) {
      return;
    }
    try {
      const res = await this.api.getAuditLogs({ page: 1, pageSize: 100, sort: 'id', dir: 'desc' });
      if (res.logs.length > 0) {
        this.auditLogs.set(
          res.logs.map((row) => ({
            ...row,
            detail: formatAuditDetail(row.detail),
          })),
        );
      }
    } catch {
      // Keep local audit logs
    }
  }

  protected resetWeights(): void {
    if (!this.canEdit()) {
      return;
    }
    setTrackWeights(DEFAULT_TRACK_WEIGHTS);
    void this.persistSettings();
  }


  protected onQuota(level: Level, value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }
    setWeeklyQuota(level, value);
    void this.persistSettings();
  }

  protected onLevel(personId: string, value: string): void {
    if (!value || !this.levels.includes(value as Level)) {
      return;
    }
    setPersonLevel(personId, value as Level);
    this.appendLocalAudit('person.update_level', personId, `level=${value}`);
    void this.persistSettings();
  }

  protected async onAccess(personId: string, val: string): Promise<void> {
    if (!['admin', 'executive', 'manager', 'lead', 'member'].includes(val)) {
      return;
    }
    const roleVal = val as AccessRole;
    if (this.usingApi()) {
      try {
        await this.api.updatePersonAccess(personId, { access: roleVal });
        setPersonAccess(personId, roleVal);
        this.appendLocalAudit('person.update_access', personId, `access=${val}`);
        this.notice.success(`อัปเดตสิทธิ์ของ ${personId} เป็น ${val} แล้ว`);
        await this.loadAuditLogs();
      } catch (err) {
        this.notice.error(`อัปเดตสิทธิ์ของ ${personId} ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    if (!setPersonAccess(personId, roleVal)) {
      return;
    }
    this.appendLocalAudit('person.update_access', personId, `access=${val}`);
    this.notice.success(`อัปเดตสิทธิ์ของ ${personId} เป็น ${val} แล้ว`);
  }

  protected async onManager(personId: string, managerId: string): Promise<void> {
    const clean = managerId ? managerId.trim() : null;
    if (this.usingApi()) {
      try {
        await this.api.updatePersonAccess(personId, { managerId: clean });
        this.appendLocalAudit('person.update_manager', personId, `manager=${clean ?? 'none'}`);
        this.notice.success(`อัปเดตหัวหน้าสายงานของ ${personId} เรียบร้อยแล้ว`);
        await this.scorecard.reloadFromApi();
        await this.loadAuditLogs();
      } catch (err) {
        this.notice.error(`อัปเดตหัวหน้าสายงานไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // --- RBAC 5-Role Matrix Signals & Operations ---
  protected readonly rbacMatrix = signal<RbacRolePermission[]>([]);
  protected readonly rbacModules = signal<RbacModuleDef[]>([]);
  protected readonly selectedRbacRole = signal<AccessRole>('manager');
  protected readonly rbacSaving = signal(false);
  protected readonly rbacRoles = ALL_ROLES;
  protected readonly rbacRoleMeta = ROLE_LABELS;
  protected readonly rbacRoleChipOptions = computed((): FilterChipOption[] =>
    this.rbacRoles.map((role) => ({ id: role, label: this.rbacRoleMeta[role].label })),
  );

  protected setRbacRole(id: string): void {
    if ((this.rbacRoles as readonly string[]).includes(id)) {
      this.selectedRbacRole.set(id as AccessRole);
    }
  }

  protected async loadRbacMatrix(): Promise<void> {
    if (!this.usingApi()) {
      this.rbacMatrix.set([...DEFAULT_RBAC_MATRIX]);
      this.rbacModules.set([...RBAC_MODULES]);
      return;
    }
    try {
      const res = await this.api.getRbacMatrix();
      this.rbacMatrix.set(res.matrix);
      this.rbacModules.set(res.modules);
    } catch {
      this.rbacMatrix.set([...DEFAULT_RBAC_MATRIX]);
      this.rbacModules.set([...RBAC_MODULES]);
    }
  }

  protected async saveRbacMatrix(): Promise<void> {
    if (!this.canEdit()) return;
    this.rbacSaving.set(true);
    try {
      const res = await this.api.updateRbacMatrix(this.rbacMatrix());
      if (res.ok) {
        this.rbacMatrix.set(res.matrix);
        this.notice.success('บันทึกเมทริกซ์สิทธิ์ RBAC 5 บทบาท เรียบร้อยแล้ว');
        await this.loadAuditLogs();
      }
    } catch (err) {
      this.notice.error(`บันทึก RBAC ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.rbacSaving.set(false);
    }
  }

  protected togglePermission(role: AccessRole, moduleKey: string, action: RbacAction): void {
    if (role === 'admin' || !this.canEdit()) return;
    this.rbacMatrix.update((matrix) => {
      return matrix.map((item) => {
        if (item.role === role && item.moduleKey === moduleKey) {
          return { ...item, [action]: !item[action] };
        }
        return item;
      });
    });
  }

  protected toggleModuleRow(role: AccessRole, moduleKey: string, targetVal: boolean): void {
    if (role === 'admin' || !this.canEdit()) return;
    this.rbacMatrix.update((matrix) => {
      return matrix.map((item) => {
        if (item.role === role && item.moduleKey === moduleKey) {
          return {
            ...item,
            canView: targetVal,
            canCreate: targetVal,
            canEdit: targetVal,
            canDelete: targetVal,
            canApprove: targetVal,
            canSync: targetVal,
            canExport: targetVal,
          };
        }
        return item;
      });
    });
  }

  protected getRoleModulePermission(role: AccessRole, moduleKey: string): RbacRolePermission | undefined {
    return this.rbacMatrix().find((m) => m.role === role && m.moduleKey === moduleKey);
  }

  protected onWeight(key: WeightKey, raw: number): void {
    if (!Number.isFinite(raw)) {
      return;
    }
    const current = trackWeights();
    const next = {
      implement: { ...current.implement },
      research: { ...current.research },
    };
    const value = raw / 100;
    if (key.track === 'implement') {
      next.implement[key.part] = value;
    } else {
      next.research[key.part] = value;
    }
    setTrackWeights(next);
    void this.persistSettings();
  }

  protected onOnTimeTarget(value: number): void {
    if (!Number.isFinite(value) || value < 50 || value > 100) {
      return;
    }
    setAlertRules({ ...alertRules(), onTimeTargetPct: Math.round(value) });
    void this.persistSettings();
  }

  protected async devLogin(personId: string): Promise<void> {
    setViewer(personId);
    this.appendLocalAudit('auth.login', personId, 'switch account');
    if (!this.usingApi()) {
      this.notice.success(`สลับผู้ใช้งานเป็น ${personId} แล้ว`);
      return;
    }
    try {
      const result = await this.api.devLogin(personId);
      if (!result.ok) {
        this.notice.error('dev login ไม่สำเร็จ (ตรวจ AUTH_DEV_LOGIN)');
        return;
      }
      await this.scorecard.reloadFromApi();
      this.notice.success(`login เป็น ${result.person?.nickname ?? personId}`);
    } catch {
      this.notice.error('dev login ไม่สำเร็จ');
    }
  }

  protected async logout(): Promise<void> {
    try {
      await this.api.logout();
      await this.scorecard.reloadFromApi();
      this.notice.info('ออกจากระบบแล้ว');
    } catch {
      this.notice.error('logout ไม่สำเร็จ');
    }
  }

  private appendLocalAudit(action: string, target: string, detail: string): void {
    this.auditLogs.update((current) => [
      {
        id: (current[0]?.id ?? 0) + 1,
        actorId: this.viewer().id,
        actorName: this.viewer().nickname,
        action,
        target,
        detail,
        createdAt: new Date().toISOString(),
      },
      ...current,
    ]);
  }

  private async persistSettings(): Promise<void> {
    if (!this.canEdit() || !this.usingApi()) {
      return;
    }
    try {
      await this.api.saveSettings({
        weeklyQuotas: weeklyQuotas(),
        trackWeights: trackWeights(),
        alertRules: alertRules(),
        levelOverrides: levelOverrides(),
        departmentTrackOverrides: departmentTrackOverrides(),
      });
      this.notice.success('บันทึก settings ไปที่เซิร์ฟเวอร์แล้ว');
    } catch {
      this.notice.error('บันทึก settings ไม่สำเร็จ');
    }
  }
}

type WeightKey =
  | { track: 'implement'; part: 'ticket' | 'plan' | 'accuracy' | 'quality' }
  | { track: 'research'; part: 'dod' | 'spike' | 'outcome' | 'review' };

function formatAuditDetail(raw: string | null | undefined): string {
  const text = (raw ?? '').trim();
  if (!text) return '—';
  if (!text.startsWith('{') && !text.startsWith('[')) {
    return text.length > 140 ? `${text.slice(0, 137)}…` : text;
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return `รายการ ${parsed.length} รายการ`;
    }
    if (parsed && typeof parsed === 'object') {
      const entries = Object.entries(parsed as Record<string, unknown>)
        .slice(0, 4)
        .map(([k, v]) => {
          const val = Array.isArray(v)
            ? `[${v.length}]`
            : v && typeof v === 'object'
              ? '{…}'
              : String(v ?? '—');
          return `${k}: ${val}`;
        });
      const summary = entries.join(' · ');
      return summary.length > 140 ? `${summary.slice(0, 137)}…` : summary;
    }
  } catch {
    // fallback to truncated text
  }
  return text.length > 140 ? `${text.slice(0, 137)}…` : text;
}
