import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, ViewChild, computed, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import {
  ApiClient,
  DiscoveredOpCustomFieldDto,
  GitLabIntegration,
  GitLabUsernameCheckResult,
  GitLabUsernameCheckRow,
  GitLabUsernameFixResult,
  OpenProjectEnumerationCatalogEntry,
  OpenProjectGroupCatalogEntry,
  OpenProjectIntegration,
  OpenProjectSyncAudit,
  TeamsIntegration,
} from '../../core/api-client';
import {
  canEditAdmin,
  masterPriorities,
  masterStatuses,
  masterTypes,
} from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { GitLabLinkStatusService } from '../../core/gitlab-link-status.service';
import { ShellNotice } from '../../core/shell-notice';
import { TicketType } from '../../core/models';
import {
  AutoSlaConfig,
  AutoSlaPriorityTypeRule,
  DEFAULT_AUTO_SLA_CONFIG,
  DEFAULT_AUTO_SLA_DAYS_BY_TYPE,
  DEFAULT_PRIORITY_ORDER,
  DuePriorityKey,
  shiftWorkingDays,
} from '../../../../shared/domain/policy-sla';
import {
  AsideNavItem,
  BadgeTone,
  ConfirmDialogComponent,
  DateTimePipe,
  formatDateOnly,
  EcosystemHubComponent,
  EcosystemHubNode,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  LoadingSkeletonComponent,
  PageHeadComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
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
import { SfTabItem, SfTabsComponent } from '../../shared/sf/sf-tabs/sf-tabs';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import {
  IntegrationStatusInput,
  integrationHealth,
  integrationHealthLabel,
  integrationLastRunDay,
} from '../../../../shared/domain/integration-status';
import { TeamsRoutingComponent } from './teams-routing/teams-routing';
import { OpsDeliveryComponent } from './ops-delivery/ops-delivery';

type CustomFieldKey =
  | 'receiptDate'
  | 'replyDate'
  | 'alertDate'
  | 'policyDate'
  | 'planDate'
  | 'cfDueDate'
  | 'firstDueOn'
  | 'size'
  | 'track'
  | 'type'
  | 'variance'
  | 'unplanned'
  | 'storyPoints'
  | 'discipline'
  | 'workCategory'
  | 'reviewRounds'
  | 'blocker'
  | 'dodPassed'
  | 'unitTest'
  | 'checkPass'
  | 'inTimeBox'
  | 'childTicketsSized'
  | 'mrLink'
  | 'bugCause'
  | 'pocResult'
  | 'weekOffset'
  | 'baselineDue'
  | 'exceptionTag'
  | 'rdWorkTrack'
  | 'spikeOutcome'
  | 'estimatedHours'
  | 'actualHours'
  | 'testFailedCount'
  | 'testFailedExtra'
  | 'testFailType'
  | 'testFailDetail'
  | 'bugCauseDetail'
  | 'problemCause'
  | 'problemCauseAlt'
  | 'solution'
  | 'solutionAlt'
  | 'immediateId'
  | 'effectFromImmediate'
  | 'programmer';

function emptyCustomFields(): Record<CustomFieldKey, string> {
  return {
    receiptDate: '',
    replyDate: '',
    alertDate: '',
    policyDate: '',
    planDate: '',
    cfDueDate: '',
    firstDueOn: '',
    size: '',
    track: '',
    type: '',
    variance: '',
    unplanned: '',
    storyPoints: '',
    discipline: '',
    workCategory: '',
    reviewRounds: '',
    blocker: '',
    dodPassed: '',
    unitTest: '',
    checkPass: '',
    inTimeBox: '',
    childTicketsSized: '',
    mrLink: '',
    bugCause: '',
    pocResult: '',
    weekOffset: '',
    baselineDue: '',
    exceptionTag: '',
    rdWorkTrack: '',
    spikeOutcome: '',
    estimatedHours: '',
    actualHours: '',
    testFailedCount: '',
    testFailedExtra: '',
    testFailType: '',
    testFailDetail: '',
    bugCauseDetail: '',
    problemCause: '',
    problemCauseAlt: '',
    solution: '',
    solutionAlt: '',
    immediateId: '',
    effectFromImmediate: '',
    programmer: '',
  };
}

/** Tickets a sync left out: blocked ones and, in the pilot stage, those of people who are switched off. */
function skippedNote(skipped: number | undefined): string {
  return skipped ? ` · ข้าม ${skipped} ใบ (ปิดซิงก์ไว้ หรือเจ้าของใบปิดใช้งานอยู่)` : '';
}

@Component({
  selector: 'app-integrations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    SfTooltipComponent,
    FilterChipsComponent,
    DateTimePipe,
    EcosystemHubComponent,
    PageHeadComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    KpiStatCardComponent,
    LoadingSkeletonComponent,
    SfCheckboxComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfMessageComponent,
    SfMultiSelectComponent,
    SfNumberComponent,
    SfTextBoxComponent,
    ConfirmDialogComponent,
    TeamsRoutingComponent,
    OpsDeliveryComponent,
  ],
  templateUrl: './integrations.html',
})
export class IntegrationsPage {
  protected readonly pageName = pageName;
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);

  protected readonly intSection = signal<'op-conn' | 'op-audit' | 'op-sla' | 'op-logs' | 'gitlab' | 'teams' | 'ops-delivery' | 'sync-blocklist'>('op-conn');
  protected readonly editingConnection = signal(false);
  protected readonly editingGitlab = signal(false);
  protected readonly editingTeams = signal(false);
  protected readonly intSectionOptions = computed<FilterChipOption[]>(() =>
    this.intNavItems().map((item) => ({ id: item.id, label: item.label, count: typeof item.badge === 'number' ? item.badge : undefined })),
  );
  /** Node status from the shared definition: "connected" needs usable credentials and a successful last run. */
  /** Top banner: says "connected" only when the last sync really succeeded. */
  private connectionSummary(info: OpenProjectIntegration): string {
    const health = integrationHealth(info);
    if (health === 'not-configured') {
      return info.tokenUnreadable
        ? 'myProject: Token ที่บันทึกไว้อ่านไม่ได้ — กรอก API Token ใหม่แล้วกดบันทึก'
        : 'myProject: ยังไม่ได้ตั้งค่า — กรอก URL และ API Token แล้วกดบันทึก';
    }
    const status = integrationHealthLabel(health, { lastRunDay: integrationLastRunDay(info.lastRuns) });
    const staging = (info.teamStaging ?? 'all') === 'all' ? 'ทุกทีม' : 'เฉพาะทีม R&D';
    return `myProject: ${status} · เขียนกลับ myProject: ${info.writeback ? 'เปิด' : 'ปิด'} · ทีมที่ซิงก์: ${staging}`;
  }

  private hubStatus(
    input: IntegrationStatusInput,
    action: 'ซิงก์' | 'ส่ง',
  ): Pick<EcosystemHubNode, 'status' | 'statusText'> {
    const health = integrationHealth(input);
    return {
      status: health === 'ok' ? 'connected' : health === 'syncing' ? 'syncing' : 'pending',
      statusText: integrationHealthLabel(health, { action, lastRunDay: integrationLastRunDay(input.lastRuns) }),
    };
  }

  private navBadge(configured: boolean | undefined, enabled: boolean): Pick<AsideNavItem, 'badge' | 'badgeTone'> {
    if (!configured) {
      return { badge: 'ยังไม่ตั้งค่า', badgeTone: 'warning' };
    }
    return enabled ? { badge: 'เปิด', badgeTone: 'success' } : { badge: 'ปิด', badgeTone: 'secondary' };
  }

  protected readonly hubNodes = computed<EcosystemHubNode[]>(() => {
    const syncing = this.saving();
    const runs = this.data()?.lastRuns?.length ?? 0;
    return [
      {
        id: 'op-conn',
        label: 'myProject',
        sublabel: 'myProject API v3',
        tone: 'primary',
        side: 'left',
        slot: 0,
        icon: 'myproject',
        ...(syncing
          ? { status: 'syncing' as const, statusText: 'กำลังซิงก์' }
          : this.hubStatus({ configured: this.data()?.configured ?? false, enabled: this.enabled(), lastRuns: this.data()?.lastRuns }, 'ซิงก์')),
      },
      {
        id: 'gitlab',
        label: 'GitLab MR',
        sublabel: 'Merge Requests & CI',
        tone: 'coral',
        side: 'left',
        slot: 1,
        icon: 'gitlab',
        ...this.hubStatus(
          { configured: this.gitlabData()?.configured ?? false, enabled: this.gitlabEnabled(), lastRuns: this.gitlabData()?.lastRuns },
          'ซิงก์',
        ),
      },
      {
        id: 'teams',
        label: 'MS Teams',
        sublabel: 'Webhook & SLA Alerts',
        tone: 'violet',
        side: 'left',
        slot: 2,
        icon: 'teams',
        ...this.hubStatus(
          { configured: this.teamsData()?.configured ?? false, enabled: this.teamsEnabled(), lastRuns: this.teamsData()?.lastRuns },
          'ส่ง',
        ),
      },
      {
        id: 'op-sla',
        label: 'Policy & SLA',
        sublabel: 'Custom Fields · Auto-SLA',
        tone: 'cyan',
        side: 'right',
        slot: 0,
        icon: 'ai',
        status: 'connected',
        statusText: 'ตั้งค่า SLA',
      },
      {
        id: 'op-audit',
        label: 'แมปสถานะ & ผู้ใช้',
        sublabel: 'Status · Types · Users',
        tone: 'emerald',
        side: 'right',
        slot: 1,
        icon: 'calendar',
        status: 'connected',
        statusText: 'Sync Audit',
      },
      {
        id: 'op-logs',
        label: 'ประวัติซิงก์ OP',
        sublabel: 'บันทึกรอบดึงข้อมูล',
        tone: 'amber',
        side: 'right',
        slot: 2,
        icon: 'qa',
        status: runs > 0 ? 'connected' : 'pending',
        statusText: runs > 0 ? `${runs} รอบล่าสุด` : 'ยังไม่มีรอบซิงก์',
      },
    ];
  });
  protected readonly intNavItems = computed<AsideNavItem[]>(() => [
    { id: 'op-conn', label: 'เชื่อมต่อ myProject', description: 'URL · Token · โปรเจกต์', icon: 'e-icons e-link', ...this.navBadge(this.data()?.configured, this.enabled()) },
    { id: 'op-audit', label: 'แมปสถานะ & ผู้ใช้', description: 'สถานะ · ประเภทใบงาน · จับคู่คน', icon: 'e-icons e-list-unordered' },
    { id: 'op-sla', label: 'Custom Fields & SLA', description: 'Policy/Receipt/Reply · Auto-SLA', icon: 'e-icons e-clock' },
    { id: 'op-logs', label: 'ประวัติซิงก์ OP', description: 'บันทึกการดึงข้อมูลล่าสุด', icon: 'e-icons e-table', badge: this.data()?.lastRuns?.length || null },
    { id: 'gitlab', label: 'GitLab / mygit MR', description: 'API v4 · Repo · ประวัติซิงก์', icon: 'e-icons e-timeline-work-week', ...this.navBadge(this.gitlabData()?.configured, this.gitlabEnabled()) },
    { id: 'teams', label: 'Microsoft Teams', description: 'Incoming Webhook & Alerts', icon: 'e-icons e-comment-show', ...this.navBadge(this.teamsData()?.configured, this.teamsEnabled()) },
    { id: 'ops-delivery', label: 'คิวส่งข้อความ & Webhook', description: 'Teams ที่รอส่งซ้ำ · ส่งไม่สำเร็จ · GitLab webhook', icon: 'e-icons e-send' },
    { id: 'sync-blocklist', label: 'ถังขยะ & บล็อกลิสต์', description: 'Archived · Blocklist · Purge', icon: 'e-icons e-trash', badge: this.archivedTickets().length || null, badgeTone: 'warning' },
  ]);
  protected readonly showSyncHub = signal(false);
  protected toggleSyncHub(): void {
    this.showSyncHub.update((v) => !v);
  }
  protected setIntSection(id: string): void {
    if (id === 'op-conn' || id === 'op-audit' || id === 'op-sla' || id === 'op-logs' || id === 'gitlab' || id === 'teams' || id === 'ops-delivery' || id === 'sync-blocklist') {
      this.intSection.set(id);
    }
  }

  // Phase 4: Sync Lifecycle & Blocklist State
  protected readonly syncSources = signal<{ openproject: boolean; gitlab: boolean }>({ openproject: true, gitlab: true });
  protected readonly syncBlocklist = signal<any[]>([]);
  protected readonly archivedTickets = signal<any[]>([]);
  protected readonly blocklistFilter = signal<'archived_tickets' | 'blocked_entities'>('archived_tickets');
  protected readonly blocklistChipOptions = computed((): FilterChipOption[] => [
    { id: 'archived_tickets', label: 'ใบงานในถังขยะ', count: this.archivedTickets().length },
    { id: 'blocked_entities', label: 'บล็อกลิสต์โปรเจกต์และรายการ', count: this.syncBlocklist().length },
  ]);

  protected setBlocklistFilter(id: string): void {
    if (id === 'archived_tickets' || id === 'blocked_entities') {
      this.blocklistFilter.set(id);
    }
  }
  @ViewChild('purgeDialog') private purgeDialog?: ConfirmDialogComponent;
  protected readonly purgeTargetTicket = signal<any | null>(null);
  protected readonly purgeConfirmInput = signal('');
  protected readonly purgeLoading = signal(false);
  protected readonly blocklistLoading = signal(false);

  protected readonly canEdit = canEditAdmin;
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal('');
  protected readonly data = signal<OpenProjectIntegration | null>(null);
  protected readonly gitlabData = signal<GitLabIntegration | null>(null);
  protected readonly teamsData = signal<TeamsIntegration | null>(null);

  // OpenProject state
  protected readonly baseUrl = signal('');
  protected readonly token = signal('');
  protected readonly enabled = signal(true);
  protected readonly hoursPerMd = signal(6);
  protected readonly projectsText = signal('');
  protected readonly projectTrackText = signal('{}');
  protected readonly defaultTrack = signal('Implement');
  protected readonly teamStaging = signal<'rd' | 'all'>('all');
  protected readonly projectsEmptyWarning = computed(
    () => !this.projectsText().split(',').map((s) => s.trim()).filter(Boolean).length,
  );
  protected readonly projectCatalog = signal<
    { id: number; identifier: string; name: string; active: boolean }[]
  >([]);
  protected readonly typeCatalog = signal<
    { id: number; name: string; color?: string; isMilestone?: boolean }[]
  >([]);
  protected readonly enumerationCatalog = signal<OpenProjectEnumerationCatalogEntry[]>([]);
  protected readonly groupCatalog = signal<OpenProjectGroupCatalogEntry[]>([]);
  protected readonly rosterGroupIds = signal<number[]>([]);
  protected readonly syncAudit = signal<OpenProjectSyncAudit | null>(null);
  protected readonly auditLoading = signal(false);
  protected readonly customFields = signal<Record<CustomFieldKey, string>>(emptyCustomFields());
  protected readonly discoveredFields = signal<DiscoveredOpCustomFieldDto[]>([]);
  protected readonly useManualFieldInput = signal(false);

  protected readonly groupSelectOptions = computed(() =>
    this.groupCatalog().map((g) => ({
      text: `${g.name} (#${g.id}${g.memberCount != null ? ` · ${g.memberCount} คน` : ''})`,
      value: String(g.id),
    })),
  );

  protected readonly rosterGroupIdStrings = computed(() =>
    this.rosterGroupIds().map((id) => String(id)),
  );

  protected readonly slaCustomFieldRows: { key: CustomFieldKey; label: string; hint: string }[] = [
    { key: 'receiptDate', label: 'Receipt Date (วันรับเรื่อง)', hint: 'เช่น customField43' },
    { key: 'alertDate', label: 'Alert Date (วันเตือนล่วงหน้า)', hint: 'เช่น customField163' },
    { key: 'policyDate', label: 'Policy Date (เส้นตาย Policy SLA)', hint: 'เช่น customField185' },
    { key: 'replyDate', label: 'Reply Date (วันส่งมอบ/ตอบกลับ)', hint: 'เช่น customField44' },
    { key: 'cfDueDate', label: 'Due Date (Custom Field)', hint: 'เช่น customField46' },
    { key: 'planDate', label: 'Plan Date (วันแผนงาน)', hint: 'เช่น customField45' },
    { key: 'firstDueOn', label: 'วันส่งครั้งแรก', hint: 'เฉพาะกรณีล็อกแยกจากวันกำหนดส่ง' },
  ];

  protected readonly customFieldRows: { key: CustomFieldKey; label: string; hint: string }[] = [
    ...this.slaCustomFieldRows,
    { key: 'programmer', label: 'Programmer (ผู้พัฒนาหลัก)', hint: 'เช่น customField42 — ใช้แทน Assignee สำหรับคิดคะแนน Dev' },
    { key: 'size', label: 'ขนาด', hint: 'XS S M L XL' },
    { key: 'track', label: 'สายงาน', hint: 'Implement · RD · QA · UXBA · SUP · INFRA' },
    { key: 'type', label: 'ประเภท', hint: 'งานใหม่ / บั๊ก / งานทดลอง' },
    { key: 'variance', label: 'ความคลาดเคลื่อน', hint: 'NONE REQ BLK ENV LEG' },
    { key: 'unplanned', label: 'งานนอกแผน', hint: 'ใช่/ไม่ใช่' },
    { key: 'storyPoints', label: 'แต้มงาน', hint: '1 2 3 5 8 13' },
    { key: 'discipline', label: 'สายเทคนิค', hint: 'FE BE Full-Stack …' },
    { key: 'workCategory', label: 'หมวดงาน', hint: 'งานใหม่ / บั๊กภายใน' },
    { key: 'reviewRounds', label: 'รอบรีวิว', hint: 'จำนวนเต็มตั้งแต่ 0' },
    { key: 'blocker', label: 'ติดบล็อก', hint: 'ใช่/ไม่ใช่' },
    { key: 'dodPassed', label: 'หลักฐานส่งมอบผ่าน', hint: 'ใช่/ไม่ใช่' },
    { key: 'unitTest', label: 'ชุดทดสอบ', hint: 'เช่น customField · อ่านอย่างเดียวในหน้ารายละเอียด' },
    { key: 'checkPass', label: 'ผลตรวจ / คะแนนตรวจ', hint: 'ใช่/ไม่ใช่ · อ่านอย่างเดียว' },
    { key: 'inTimeBox', label: 'งานทดลองอยู่ในกรอบเวลา', hint: 'ใช่/ไม่ใช่' },
    { key: 'childTicketsSized', label: 'ใบงานลูกมีขนาดแล้ว', hint: 'ใช่/ไม่ใช่' },
    { key: 'mrLink', label: 'ลิงก์คำขอรวมโค้ด', hint: 'ที่อยู่ลิงก์' },
    { key: 'bugCause', label: 'หมวดสาเหตุบั๊ก (ผู้ทดสอบ)', hint: 'เช่น customField220 · Logic UI API …' },
    { key: 'bugCauseDetail', label: 'รายละเอียดสาเหตุบั๊ก (ผู้ทดสอบ)', hint: 'เช่น customField219' },
    { key: 'problemCause', label: 'สาเหตุของปัญหา', hint: 'เช่น customField215' },
    { key: 'problemCauseAlt', label: 'สาเหตุ (ชุดสำรอง)', hint: 'เช่น customField222 · ใช้เมื่อช่องหลักว่าง' },
    { key: 'solution', label: 'แนวทางการแก้ไข', hint: 'เช่น customField217' },
    { key: 'solutionAlt', label: 'การแก้ไข (ชุดสำรอง)', hint: 'เช่น customField223 · ใช้เมื่อช่องหลักว่าง' },
    { key: 'immediateId', label: 'รหัสงานเร่งด่วน', hint: 'เช่น customField48' },
    { key: 'effectFromImmediate', label: 'ผลกระทบจากงานเร่งด่วน', hint: 'ใช่/ไม่ใช่ · เช่น customField47' },
    { key: 'pocResult', label: 'ผลทดลอง', hint: 'นำไปใช้ / ยกเลิก' },
    { key: 'weekOffset', label: 'เลื่อนสัปดาห์', hint: '0 1 2 ขึ้นไป ถ้าคำนวณไม่ได้' },
    { key: 'baselineDue', label: 'วันกำหนดตั้งต้น', hint: 'วันที่ตั้งต้นจากฟิลด์กำหนดเอง' },
    { key: 'exceptionTag', label: 'ป้ายข้อยกเว้น', hint: 'เช่น BUG / EXCEPTION' },
    { key: 'rdWorkTrack', label: 'แนวงานวิจัย', hint: 'แนวงาน R&D จากฟิลด์กำหนดเอง' },
    { key: 'spikeOutcome', label: 'ผลงานทดลอง', hint: 'ผลงานทดลอง / PoC จากฟิลด์กำหนดเอง' },
    { key: 'estimatedHours', label: 'Estimated Man-hours (ชม. ประมาณการ)', hint: 'เช่น customField190 · ใช้เมื่อ estimatedTime ว่าง' },
    { key: 'actualHours', label: 'Actual Man-hours (ชม. ทำจริง)', hint: 'เช่น customField189 · เทียบกับเวลาที่ลงในใบ ใช้ค่าที่มากกว่า' },
    { key: 'testFailedCount', label: 'Test Failed (จำนวนครั้งทดสอบไม่ผ่าน)', hint: 'เช่น customField127 · นับร่วมกับ reopen' },
    { key: 'testFailedExtra', label: 'Test Failed+1 (เคสเพิ่มเติม)', hint: 'เช่น customField128' },
    { key: 'testFailType', label: 'Test Failed Type', hint: 'multi-select · เช่น customField198' },
    { key: 'testFailDetail', label: 'Test Failed Detail', hint: 'เช่น customField199' },
  ];

  protected readonly defaultTrackOptions: { text: string; value: string }[] = [
    { text: 'Implement (IMP)', value: 'Implement' },
    { text: 'R&D (RND)', value: 'RD' },
    { text: 'QA', value: 'QA' },
    { text: 'Product / BA / UX (UXBA)', value: 'UXBA' },
    { text: 'Support (SUP)', value: 'SUP' },
    { text: 'Infra / DevOps (INFRA)', value: 'INFRA' },
  ];

  protected readonly generalCustomFieldRows = this.customFieldRows.filter(
    (r) => !this.slaCustomFieldRows.some((s) => s.key === r.key),
  );

  // Auto-SLA state
  protected readonly autoSlaEnabled = signal<boolean>(DEFAULT_AUTO_SLA_CONFIG.enabled);
  protected readonly alertLeadWorkingDays = signal<number>(DEFAULT_AUTO_SLA_CONFIG.alertLeadWorkingDays);
  protected readonly autoSlaDaysByType = signal<Record<TicketType, number>>({
    ...DEFAULT_AUTO_SLA_DAYS_BY_TYPE,
  });
  protected readonly priorityTypeRules = signal<AutoSlaPriorityTypeRule[]>([]);
  protected readonly newRulePriority = signal<string>('Immediate');
  protected readonly newRuleOpType = signal<string>('*');
  protected readonly newRulePolicyDays = signal<number>(1);
  protected readonly newRuleAlertLeadDays = signal<number>(0);
  protected readonly reapplyingAutoSla = signal<boolean>(false);
  protected readonly duePriorityPreset = signal<string>(
    DEFAULT_AUTO_SLA_CONFIG.duePriorityChain.join(','),
  );

  protected readonly priorityOptions = computed<{ text: string; value: string }[]>(() => {
    const masterNames = masterPriorities()
      .filter((p) => p.active !== false && p.name?.trim())
      .map((p) => p.name.trim());
    const fromCat = this.enumerationCatalog()
      .filter((e) => e.type === 'Priority' && e.active !== false && e.name?.trim())
      .map((e) => e.name.trim());
    const base = masterNames.length > 0 ? masterNames : (fromCat.length > 0 ? fromCat : [...DEFAULT_PRIORITY_ORDER]);
    const orderMap = new Map<string, number>(
      DEFAULT_PRIORITY_ORDER.map((p, idx) => [p.toLowerCase(), idx]),
    );
    const merged = new Set<string>(base);
    for (const rule of this.priorityTypeRules()) {
      if (rule.priority?.trim()) merged.add(rule.priority.trim());
    }
    const sorted = Array.from(merged).sort((a, b) => {
      const ia = orderMap.get(a.toLowerCase()) ?? 99;
      const ib = orderMap.get(b.toLowerCase()) ?? 99;
      return ia !== ib ? ia - ib : a.localeCompare(b);
    });
    return sorted.map((p) => ({ text: p, value: p }));
  });

  protected readonly opTypeOptions = computed<{ text: string; value: string }[]>(() => {
    const opts: { text: string; value: string }[] = [
      { text: '* · ทุก Type (ค่าเริ่มต้นของ Priority นี้)', value: '*' },
    ];
    const seen = new Set<string>(['*']);
    const masterList = masterTypes().filter((t) => t.active !== false);
    const typeSource = masterList.length > 0 ? masterList : this.typeCatalog();
    for (const t of typeSource) {
      const name = t.name?.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      opts.push({ text: name, value: name });
    }
    for (const rule of this.priorityTypeRules()) {
      const name = rule.opType?.trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      opts.push({ text: name, value: name });
    }
    return opts;
  });

  protected readonly priorityRuleGroups = computed<
    { priority: string; tone: BadgeTone; rules: AutoSlaPriorityTypeRule[] }[]
  >(() => {
    const orderMap = new Map<string, number>();
    this.priorityOptions().forEach((opt, idx) => orderMap.set(opt.value.toLowerCase(), idx));
    const grouped = new Map<string, { priority: string; rules: AutoSlaPriorityTypeRule[] }>();
    for (const rule of this.priorityTypeRules()) {
      const key = rule.priority.trim().toLowerCase();
      const bucket = grouped.get(key);
      if (bucket) {
        bucket.rules.push(rule);
      } else {
        grouped.set(key, { priority: rule.priority.trim(), rules: [rule] });
      }
    }
    const toneForPriority = (p: string): BadgeTone => {
      const lower = p.toLowerCase();
      if (lower.includes('immediate') || lower.includes('urgent') || lower.includes('critical')) return 'danger';
      if (lower.includes('high')) return 'warning';
      if (lower.includes('normal') || lower.includes('medium')) return 'primary';
      return 'secondary';
    };
    return Array.from(grouped.entries())
      .sort(([ka], [kb]) => (orderMap.get(ka) ?? 99) - (orderMap.get(kb) ?? 99))
      .map(([, group]) => ({
        priority: group.priority,
        tone: toneForPriority(group.priority),
        rules: [...group.rules].sort((a, b) => {
          if (a.opType === '*') return 1;
          if (b.opType === '*') return -1;
          return a.opType.localeCompare(b.opType);
        }),
      }));
  });

  protected readonly autoSlaTypeRows: { key: TicketType; label: string; hint: string }[] = [
    { key: 'Bug-Investigate', label: 'Bug-Investigate (วิเคราะห์บั๊ก)', hint: 'แนะนำ 2 วันทำการ' },
    { key: 'Bug-Fix', label: 'Bug-Fix (แก้บั๊ก)', hint: 'แนะนำ 3 วันทำการ' },
    { key: 'Ops', label: 'Ops / Service Request', hint: 'แนะนำ 2 วันทำการ' },
    { key: 'Spike', label: 'งานทดลอง / R&D PoC', hint: 'แนะนำ 3 วันทำการ' },
    { key: 'Feature', label: 'Feature (ฟีเจอร์ใหม่)', hint: 'แนะนำ 5 วันทำการ' },
    { key: 'CR', label: 'CR / Customization', hint: 'แนะนำ 5 วันทำการ' },
    { key: 'TechDebt', label: 'TechDebt / Refactor', hint: 'แนะนำ 5 วันทำการ' },
  ];

  protected readonly duePriorityOptions: { text: string; value: string }[] = [
    {
      value: 'dueDate,cfDueDate,policyDate,planDate',
      text: 'มาตรฐาน: Due Date → CF Due Date → Policy Date → Plan Date',
    },
    {
      value: 'policyDate,cfDueDate,dueDate,planDate',
      text: 'ยึด Policy SLA เป็นหลัก: Policy Date → CF Due Date → Due Date → Plan Date',
    },
    {
      value: 'cfDueDate,policyDate,dueDate,planDate',
      text: 'ยึด Custom Due Date ก่อน: CF Due Date → Policy Date → Due Date → Plan Date',
    },
    {
      value: 'dueDate,policyDate,cfDueDate,planDate',
      text: 'Due Date มาตรฐาน → Policy Date → CF Due Date → Plan Date',
    },
  ];
  protected readonly mapPersonId = signal('');
  protected readonly mapOpUserId = signal<number | null>(null);

  // GitLab state
  protected readonly gitlabBaseUrl = signal('');
  protected readonly gitlabProjectIdsText = signal('');
  protected readonly gitlabToken = signal('');
  protected readonly gitlabEnabled = signal(true);
  protected readonly discoveryHint = signal('');

  // Teams state
  protected readonly teamsChannel = signal('scorecard-alerts');
  protected readonly teamsWebhookUrl = signal('');
  protected readonly teamsEnabled = signal(true);

  protected readonly integrationTabs: SfTabItem[] = [
    { id: 'op', header: 'myProject' },
    { id: 'gitlab', header: 'GitLab (mygit MR)' },
    { id: 'teams', header: 'Microsoft Teams' },
  ];
  protected readonly opRunColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 78, cellType: 'code' },
    { field: 'status', headerText: 'สถานะ', width: 110, cellType: 'badge' },
    { field: 'started_at', headerText: 'เริ่ม', width: 170, cellType: 'datetime' },
    { field: 'added', headerText: 'เพิ่ม', width: 85, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'updated', headerText: 'อัปเดต', width: 85, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'unchanged', headerText: 'ไม่เปลี่ยน', width: 100, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'skipped', headerText: 'ข้าม', width: 85, textAlign: 'Right', cellType: 'metric', format: 'N0' },
  ];
  protected readonly gitlabRunColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 78, cellType: 'code' },
    { field: 'status', headerText: 'สถานะ', width: 110, cellType: 'badge' },
    { field: 'started_at', headerText: 'เริ่ม', width: 170, cellType: 'datetime' },
    { field: 'updated', headerText: 'จับคู่ใบงาน', width: 110, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'unchanged', headerText: 'ไม่ตรงรหัส', width: 110, textAlign: 'Right', cellType: 'metric', format: 'N0' },
  ];
  protected readonly teamsRunColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 78, cellType: 'code' },
    { field: 'status', headerText: 'สถานะ', width: 110, cellType: 'badge' },
    { field: 'started_at', headerText: 'เวลาส่ง', width: 170, cellType: 'datetime' },
    { field: 'added', headerText: 'จำนวนข้อความ', width: 130, textAlign: 'Right', cellType: 'metric', format: 'N0' },
  ];
  protected readonly runGridOptions: SfGridOptions = listGridOptions({ pageSize: 8 });
  protected readonly archivedTicketColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัสใบงาน', width: 120, cellType: 'code' },
    { field: 'title', headerText: 'หัวข้อใบงาน', width: 200 },
    { field: 'projectKey', headerText: 'โปรเจกต์', width: 110 },
    { field: 'assigneeName', headerText: 'ผู้รับผิดชอบ', width: 160, cellType: 'person', personIdField: 'assigneeId' },
    { field: 'deletedAt', headerText: 'วันเวลาที่ลบ', width: 150, cellType: 'datetime' },
    { field: 'reason', headerText: 'เหตุผล', width: 140 },
    { field: 'actions', headerText: 'การจัดการ', width: 170, textAlign: 'Right', allowFiltering: false, allowSorting: false },
  ];
  protected readonly archivedTicketGridOptions: SfGridOptions = listGridOptions({
    id: 'integrations-archived-tickets-grid',
    excelExport: true,
    csvExport: true,
    exportFileName: 'archived-tickets',
  });
  protected readonly syncBlocklistColumns: SfGridColumn[] = [
    { field: 'source', headerText: 'แหล่งข้อมูล', width: 120, cellType: 'code' },
    { field: 'entityType', headerText: 'ประเภท', width: 100 },
    { field: 'externalId', headerText: 'รหัสภายนอก', width: 130, cellType: 'code' },
    { field: 'reason', headerText: 'เหตุผล', width: 160 },
    { field: 'deletedBy', headerText: 'ผู้ดำเนินการ', width: 130 },
    { field: 'deletedAt', headerText: 'วันที่บล็อก', width: 150, cellType: 'datetime' },
    { field: 'actions', headerText: 'การจัดการ', width: 120, textAlign: 'Right', allowFiltering: false, allowSorting: false },
  ];
  protected readonly syncBlocklistGridOptions: SfGridOptions = listGridOptions({
    id: 'integrations-sync-blocklist-grid',
    excelExport: true,
    csvExport: true,
    exportFileName: 'sync-blocklist',
  });
  protected readonly archivedTicketRows = computed(() =>
    this.archivedTickets().map((item) => ({
      ...item,
      projectKey: item.projectKey || '—',
      assigneeName: item.assigneeName || item.assigneeId || '—',
      reason: item.reason || '—',
    })),
  );
  protected readonly syncBlocklistRows = computed(() =>
    this.syncBlocklist().map((row) => ({
      ...row,
      reason: row.reason || '—',
      deletedBy: row.deletedBy || 'System',
    })),
  );

  // ── GitLab username check (admin) ─────────────────────────────────────────
  @ViewChild('glUserDialog') private glUserDialog?: ConfirmDialogComponent;
  protected readonly glUserCheck = signal<GitLabUsernameCheckResult | null>(null);
  protected readonly glUserChecking = signal(false);
  protected readonly glUserFixing = signal(false);
  protected readonly glUserError = signal('');
  protected readonly glUserRejected = signal<GitLabUsernameFixResult['rejected']>([]);
  protected readonly glUserSelected = signal<ReadonlySet<string>>(new Set());
  /** Bumped on bulk (de)select so the grid redraws its checkboxes; single clicks do not redraw. */
  private readonly glUserGridVersion = signal(0);
  protected readonly glUserFixMode = signal<'suggest' | 'clear'>('suggest');
  protected readonly glUserNotFound = computed<GitLabUsernameCheckRow[]>(() =>
    (this.glUserCheck()?.rows ?? []).filter((r) => r.status === 'not-found'),
  );
  protected readonly glUserGridRows = computed(() => {
    this.glUserGridVersion();
    const selected = untracked(this.glUserSelected);
    return this.glUserNotFound().map((r) => ({
      ...r,
      selected: selected.has(r.personId),
      suggestionText: r.suggestion ?? '',
      sourceText:
        r.suggestionSource === 'local-part'
          ? 'ตัดโดเมนอีเมลออก'
          : r.suggestionSource === 'search-email'
            ? 'ค้นด้วยอีเมล'
            : r.suggestionSource === 'search-name'
              ? 'ค้นด้วยชื่อ'
              : '',
    }));
  });
  protected readonly glUserSelectedRows = computed(() => {
    const selected = this.glUserSelected();
    return this.glUserNotFound().filter((r) => selected.has(r.personId));
  });
  protected readonly glUserSuggestTargets = computed(() => this.glUserSelectedRows().filter((r) => !!r.suggestion));
  protected readonly glUserAllSelected = computed(() => {
    const rows = this.glUserNotFound();
    return rows.length > 0 && this.glUserSelectedRows().length === rows.length;
  });
  protected readonly glUserConfirmCount = computed(() =>
    this.glUserFixMode() === 'suggest' ? this.glUserSuggestTargets().length : this.glUserSelectedRows().length,
  );
  protected readonly glUserConfirmMessage = computed(() => {
    const n = this.glUserConfirmCount();
    return this.glUserFixMode() === 'suggest'
      ? `เปลี่ยนชื่อผู้ใช้ GitLab ของ ${n} คน เป็นชื่อที่แนะนำ ระบบจะตรวจกับ GitLab อีกครั้งก่อนบันทึก และบันทึกประวัติการแก้ไว้`
      : `ล้างชื่อผู้ใช้ GitLab ที่ไม่พบของ ${n} คน (คนเหล่านี้จะไม่มีข้อมูล Git จนกว่าจะตั้งชื่อใหม่ในหน้าบุคลากร) และบันทึกประวัติการแก้ไว้`;
  });
  protected readonly glUserColumns: SfGridColumn[] = [
    { field: 'selected', headerText: 'เลือก', width: 72, textAlign: 'Center', templateKey: 'select', allowSorting: false, allowFiltering: false },
    { field: 'nickname', headerText: 'ชื่อ', width: 170, cellType: 'person', personIdField: 'personId' },
    { field: 'username', headerText: 'ชื่อที่ตั้งไว้ (ไม่พบใน GitLab)', width: 230, cellType: 'code' },
    { field: 'suggestionText', headerText: 'ชื่อที่แนะนำ', width: 170, templateKey: 'suggestion' },
    { field: 'sourceText', headerText: 'ที่มา', width: 140 },
  ];
  protected readonly glUserGridOptions: SfGridOptions = listGridOptions({ pageSize: 10, search: false });

  protected readonly fields = { text: 'text', value: 'value' };

  /** What the sync really uses for each status and type; it is changed on the system registry page. */
  protected readonly statusRows = computed(() =>
    masterStatuses().map((s) => ({
      name: s.name,
      stageBucket: s.stageBucket,
      effect:
        [
          s.isClosed || s.stageBucket === 'Done' ? 'ปิดงาน' : '',
          s.isFairCutoff ? 'นับเป็นวันส่งงาน' : '',
          s.isReopenTrigger ? 'นับเป็นตีกลับ' : '',
        ]
          .filter(Boolean)
          .join(' · ') || '—',
    })),
  );
  protected readonly typeRows = computed(() =>
    masterTypes().map((t) => ({ name: t.name, scoringCategory: t.scoringCategory, trackLabel: t.defaultTrack ?? '—' })),
  );
  protected readonly statusColumns: SfGridColumn[] = [
    { field: 'name', headerText: 'สถานะใน myProject', width: 200 },
    { field: 'stageBucket', headerText: 'ขั้นงานบนบอร์ด', width: 130, cellType: 'badge' },
    { field: 'effect', headerText: 'ผลกับคะแนน', width: 140 },
  ];
  protected readonly typeColumns: SfGridColumn[] = [
    { field: 'name', headerText: 'ประเภทใน myProject', width: 200 },
    { field: 'scoringCategory', headerText: 'หมวดคิดคะแนน', width: 130, cellType: 'badge', badgeTone: 'primary' },
    { field: 'trackLabel', headerText: 'สายงานตั้งต้น', width: 120 },
  ];
  protected readonly registryGridOptions: SfGridOptions = listGridOptions({ pageSize: 25, search: false });

  private readonly route = inject(ActivatedRoute);

  constructor() {
    void this.reload();
    // Deep link from other pages, e.g. /integrations?section=teams from the Teams alerts page.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const section = params.get('section');
      if (section) this.setIntSection(section);
    });
  }

  protected async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [info, glInfo, tmInfo] = await Promise.all([
        this.api.getOpenProject(),
        this.api.getGitLab().catch(() => null),
        this.api.getTeams().catch(() => null),
      ]);
      this.data.set(info);
      this.baseUrl.set(info.baseUrl);
      this.enabled.set(info.enabled);
      this.hoursPerMd.set(info.hoursPerMd);
      this.teamStaging.set(info.teamStaging ?? 'all');
      this.projectCatalog.set(info.projectCatalog ?? []);
      this.typeCatalog.set(info.typeCatalog ?? []);
      this.enumerationCatalog.set(info.enumerationCatalog ?? []);
      this.groupCatalog.set(info.groupCatalog ?? []);
      this.rosterGroupIds.set(info.rosterGroupIds ?? []);
      if (info.customFieldCatalog?.length) {
        this.discoveredFields.set(info.customFieldCatalog);
      }
      const mappedProjects = Array.isArray(info.mapping['projects'])
        ? (info.mapping['projects'] as string[])
        : [];
      this.projectsText.set(mappedProjects.join(', '));
      this.projectTrackText.set(JSON.stringify(info.mapping['projectTrack'] ?? {}, null, 2));
      this.defaultTrack.set(String(info.mapping['defaultTrack'] ?? 'Implement'));
      const custom = (info.mapping['customFields'] ?? {}) as Record<string, string>;
      const next = emptyCustomFields();
      for (const row of this.customFieldRows) {
        next[row.key] = custom[row.key] ?? '';
      }
      this.customFields.set(next);

      const rawAutoSla = (info.mapping['autoSla'] ?? null) as Partial<AutoSlaConfig> | null;
      this.autoSlaEnabled.set(rawAutoSla?.enabled ?? DEFAULT_AUTO_SLA_CONFIG.enabled);
      this.alertLeadWorkingDays.set(
        Number.isFinite(rawAutoSla?.alertLeadWorkingDays)
          ? Number(rawAutoSla!.alertLeadWorkingDays)
          : DEFAULT_AUTO_SLA_CONFIG.alertLeadWorkingDays,
      );
      this.autoSlaDaysByType.set({
        ...DEFAULT_AUTO_SLA_DAYS_BY_TYPE,
        ...(rawAutoSla?.daysByType ?? {}),
      });
      this.priorityTypeRules.set(
        Array.isArray(rawAutoSla?.priorityTypeRules)
          ? rawAutoSla!.priorityTypeRules
              .filter((r) => r && typeof r.priority === 'string' && r.priority.trim().length > 0)
              .map((r) => ({
                priority: r.priority.trim(),
                opType: typeof r.opType === 'string' && r.opType.trim() ? r.opType.trim() : '*',
                policyWorkingDays: Number.isFinite(Number(r.policyWorkingDays))
                  ? Math.max(0, Math.min(90, Math.round(Number(r.policyWorkingDays))))
                  : 5,
                alertLeadWorkingDays: Number.isFinite(Number(r.alertLeadWorkingDays))
                  ? Math.max(0, Math.min(30, Math.round(Number(r.alertLeadWorkingDays))))
                  : 1,
              }))
          : [],
      );
      const chain = Array.isArray(rawAutoSla?.duePriorityChain) && rawAutoSla!.duePriorityChain.length > 0
        ? rawAutoSla!.duePriorityChain.join(',')
        : DEFAULT_AUTO_SLA_CONFIG.duePriorityChain.join(',');
      this.duePriorityPreset.set(chain);

      if (glInfo) {
        this.gitlabData.set(glInfo);
        this.gitlabBaseUrl.set(glInfo.baseUrl);
        this.gitlabProjectIdsText.set(glInfo.projectIds.join(', '));
        this.gitlabEnabled.set(glInfo.enabled);
      }

      if (tmInfo) {
        this.teamsData.set(tmInfo);
        this.teamsChannel.set(tmInfo.channel);
        this.teamsEnabled.set(tmInfo.enabled);
      }

      void this.loadSyncBlocklist();

      this.message.set(this.connectionSummary(info));
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      const isServerDown =
        !raw ||
        raw.includes('500') ||
        raw.includes('Internal server error') ||
        raw.includes('Failed to fetch') ||
        raw.startsWith('{');
      this.error.set(
        isServerDown
          ? 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ API ได้ในขณะนี้ (กำลังทำงานในโหมดออฟไลน์ — เปิด Backend Server เพื่อจัดการการเชื่อมต่อจริง)'
          : raw,
      );
    } finally {
      this.loading.set(false);
    }
  }

  protected personOptions(): { text: string; value: string }[] {
    return (this.data()?.people ?? []).map((person) => ({
      text: person.nickname,
      value: person.id,
    }));
  }

  protected unmappedOptions(): { text: string; value: number }[] {
    return (this.data()?.unmappedUsers ?? []).map((user) => ({
      text: `${user.name}${user.email ? ` · ${user.email}` : ''}`,
      value: user.opUserId,
    }));
  }

  protected async save(): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      let projectTrack: Record<string, string> = {};
      try {
        projectTrack = JSON.parse(this.projectTrackText() || '{}') as Record<string, string>;
      } catch {
        this.error.set('projectTrack ต้องเป็น JSON object');
        return;
      }
      const current = this.data()?.mapping ?? {};
      const customFields = { ...this.customFields() };
      for (const key of Object.keys(customFields) as CustomFieldKey[]) {
        customFields[key] = customFields[key].trim();
      }
      const projects = this.projectsText()
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const duePriorityChain = this.duePriorityPreset()
        .split(',')
        .map((k) => k.trim() as DuePriorityKey)
        .filter((k) => ['dueDate', 'cfDueDate', 'policyDate', 'planDate'].includes(k));
      const autoSla: AutoSlaConfig = {
        enabled: this.autoSlaEnabled(),
        alertLeadWorkingDays: Math.max(0, Math.round(this.alertLeadWorkingDays())),
        daysByType: { ...this.autoSlaDaysByType() },
        duePriorityChain:
          duePriorityChain.length > 0 ? duePriorityChain : [...DEFAULT_AUTO_SLA_CONFIG.duePriorityChain],
        priorityTypeRules: this.priorityTypeRules(),
      };
      const mapping = {
        ...current,
        projects,
        projectTrack,
        defaultTrack: this.defaultTrack(),
        customFields: {
          ...((current['customFields'] as Record<string, string> | undefined) ?? {}),
          ...customFields,
        },
        autoSla,
      };
      const result = await this.api.saveOpenProject({
        baseUrl: this.baseUrl().trim(),
        token: this.token().trim() || undefined,
        enabled: this.enabled(),
        hoursPerMd: this.hoursPerMd(),
        rosterGroupIds: this.rosterGroupIds(),
        mapping,
      });
      if (result.errors?.length) {
        this.error.set(result.errors.join('; '));
        return;
      }
      this.token.set('');
      this.data.set(result);
      this.message.set('บันทึกการตั้งค่าแล้ว');
      await this.scorecard.reloadFromApi();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async syncNow(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      const result = await this.api.syncOpenProject();
      await this.scorecard.reloadFromApi();
      await this.reload();
      this.message.set(
        `ซิงก์เสร็จ · เพิ่ม ${result.added} · อัปเดต ${result.updated} · ไม่เปลี่ยน ${result.unchanged}${skippedNote(result.skipped)}`,
      );
      if (result.errors.length) {
        this.error.set(result.errors.slice(0, 5).join(' | '));
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'ซิงก์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async syncUsersNow(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.api.syncOpenProjectUsers();
      await this.scorecard.reloadFromApi();
      await this.reload();
      const rosterNote =
        result.rosterGroupIds && result.rosterGroupIds.length
          ? ` · ในกลุ่ม roster ${result.inGroup ?? 0} คน · เปิด ${result.activated ?? 0} · ปิด ${result.deactivated ?? 0}`
          : '';
      const text = `ซิงก์พนักงาน myProject สำเร็จ · ทั้งหมด ${result.total} คน · เพิ่มใหม่ ${result.created} คน · อัปเดต/เชื่อมโยง ${result.linked + result.updated} คน${rosterNote}`;
      this.message.set(text);
      this.notice.success(text);
      if (result.errors && result.errors.length) {
        this.error.set(result.errors.slice(0, 3).join(' | '));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ซิงก์พนักงานไม่สำเร็จ';
      this.error.set(msg);
      this.notice.error(msg);
    } finally {
      this.saving.set(false);
    }
  }

  protected async mapUser(): Promise<void> {
    const personId = this.mapPersonId();
    const opUserId = this.mapOpUserId();
    if (!this.canEdit() || !personId || opUserId === null) {
      return;
    }
    this.saving.set(true);
    try {
      const result = await this.api.mapOpenProjectUser(personId, opUserId);
      this.data.set(result);
      this.message.set('จับคู่ผู้ใช้แล้ว');
      this.mapPersonId.set('');
      this.mapOpUserId.set(null);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'จับคู่ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async saveGitLabConfig(): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      const projectIds = this.gitlabProjectIdsText()
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      const info = await this.api.saveGitLab({
        baseUrl: this.gitlabBaseUrl().trim(),
        projectIds,
        token: this.gitlabToken().trim() || undefined,
        enabled: this.gitlabEnabled(),
      });
      this.gitlabToken.set('');
      this.gitlabData.set(info);
      this.message.set('บันทึกการตั้งค่า GitLab แล้ว');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'บันทึก GitLab ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async discoverCustomFieldsNow(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      const res = await this.api.discoverOpenProjectFields();
      if (!res.ok) {
        this.discoveryHint.set(res.message || 'สแกน Schema จาก myProject ไม่สำเร็จ');
        this.notice.warning(this.discoveryHint());
        return;
      }
      this.discoveredFields.set(res.fields ?? []);
      this.useManualFieldInput.set(false);
      const suggestedEntries = Object.entries(res.suggested ?? {});
      if (suggestedEntries.length > 0) {
        this.customFields.update((prev) => {
          const next = { ...prev };
          for (const [k, v] of suggestedEntries) {
            if (k in next && v) {
              next[k as CustomFieldKey] = v;
            }
          }
          return next;
        });
      }
      const matchedSummary = suggestedEntries.map(([k, v]) => `${k}→${v}`).join(', ');
      this.discoveryHint.set(
        `สแกนพบ Custom Fields ใน myProject ${res.fields.length} รายการ · จับคู่อัตโนมัติ ${suggestedEntries.length} ฟิลด์` +
          (matchedSummary ? ` (${matchedSummary})` : '') +
          ' — กด “บันทึกการตั้งค่า myProject” เพื่อยืนยัน',
      );
      this.notice.success(this.discoveryHint(), 'สแกนจับคู่ Custom Fields สำเร็จ');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'สแกนฟิลด์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected applyMyHrDefaultSlaFields(): void {
    this.customFields.update((prev) => ({
      ...prev,
      receiptDate: 'customField43',
      replyDate: 'customField44',
      planDate: 'customField45',
      cfDueDate: 'customField46',
      alertDate: 'customField163',
      policyDate: 'customField185',
    }));
    this.notice.info(
      'เติมรหัสมาตรฐาน myProject (customField43/44/45/46/163/185) แล้ว — กดบันทึกเพื่อใช้งาน',
    );
  }

  protected discoveredFieldOptions(currentValue: string): { text: string; value: string }[] {
    const list = this.discoveredFields();
    const opts: { text: string; value: string }[] = [{ text: '— ไม่ใช้งาน (ว่าง) —', value: '' }];
    const seen = new Set<string>(['']);
    for (const f of list) {
      if (seen.has(f.key)) continue;
      seen.add(f.key);
      opts.push({
        text: `${f.name} (${f.key} · ${f.type})`,
        value: f.key,
      });
    }
    if (currentValue && !seen.has(currentValue)) {
      opts.push({
        text: `${currentValue} (ค่าที่ตั้งไว้)`,
        value: currentValue,
      });
    }
    return opts;
  }

  protected setAutoSlaDaysForType(type: TicketType, value: number): void {
    const days = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 1;
    this.autoSlaDaysByType.update((prev) => ({ ...prev, [type]: days }));
  }

  protected onNewRulePriority(value: unknown): void {
    this.newRulePriority.set(String(value ?? '').trim() || 'Normal');
  }

  protected onNewRuleOpType(value: unknown): void {
    this.newRuleOpType.set(String(value ?? '').trim() || '*');
  }

  protected onNewRulePolicyDays(value: unknown): void {
    const n = Number(value);
    this.newRulePolicyDays.set(Number.isFinite(n) ? Math.max(0, Math.min(90, Math.round(n))) : 5);
  }

  protected onNewRuleAlertLeadDays(value: unknown): void {
    const n = Number(value);
    this.newRuleAlertLeadDays.set(Number.isFinite(n) ? Math.max(0, Math.min(30, Math.round(n))) : 1);
  }

  protected addOrUpdatePriorityTypeRule(): void {
    const priority = this.newRulePriority().trim();
    if (!priority) return;
    const opType = this.newRuleOpType().trim() || '*';
    const policyWorkingDays = Math.max(0, Math.min(90, Math.round(Number(this.newRulePolicyDays()) || 0)));
    const alertLeadWorkingDays = Math.max(0, Math.min(30, Math.round(Number(this.newRuleAlertLeadDays()) || 0)));
    const key = `${priority.toLowerCase()}||${opType.toLowerCase()}`;
    let replaced = false;
    this.priorityTypeRules.update((prev) => {
      const next = prev.map((r) => {
        if (`${r.priority.trim().toLowerCase()}||${r.opType.trim().toLowerCase()}` === key) {
          replaced = true;
          return { priority, opType, policyWorkingDays, alertLeadWorkingDays };
        }
        return r;
      });
      if (!replaced) {
        next.push({ priority, opType, policyWorkingDays, alertLeadWorkingDays });
      }
      return next;
    });
    if (replaced) {
      this.notice.info(`อัปเดตกฎ ${priority} → ${opType} (Policy +${policyWorkingDays} · Alert -${alertLeadWorkingDays} วันทำการ) แล้ว`);
    } else {
      this.notice.success(`เพิ่มกฎ ${priority} → ${opType} แล้ว — กด“บันทึกกฎ Auto-SLA”เพื่อใช้งานจริง`);
    }
  }

  protected updatePriorityRuleDays(
    priority: string,
    opType: string,
    field: 'policyWorkingDays' | 'alertLeadWorkingDays',
    value: unknown,
  ): void {
    const n = Number(value);
    const max = field === 'policyWorkingDays' ? 90 : 30;
    const clean = Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;
    const key = `${priority.trim().toLowerCase()}||${opType.trim().toLowerCase()}`;
    this.priorityTypeRules.update((prev) =>
      prev.map((r) =>
        `${r.priority.trim().toLowerCase()}||${r.opType.trim().toLowerCase()}` === key
          ? { ...r, [field]: clean }
          : r,
      ),
    );
  }

  protected removePriorityTypeRule(priority: string, opType: string): void {
    const key = `${priority.trim().toLowerCase()}||${opType.trim().toLowerCase()}`;
    this.priorityTypeRules.update((prev) =>
      prev.filter((r) => `${r.priority.trim().toLowerCase()}||${r.opType.trim().toLowerCase()}` !== key),
    );
  }

  protected applyStarterPriorityRules(): void {
    const catalogTypes = new Set(this.typeCatalog().map((t) => t.name.trim()));
    const has = (name: string): boolean => catalogTypes.size === 0 || catalogTypes.has(name);
    const starter: AutoSlaPriorityTypeRule[] = [
      ...(has('DEV-Bugs Fix')
        ? [{ priority: 'Immediate', opType: 'DEV-Bugs Fix', policyWorkingDays: 1, alertLeadWorkingDays: 0 }]
        : []),
      ...(has('SE-Incident')
        ? [{ priority: 'Immediate', opType: 'SE-Incident', policyWorkingDays: 1, alertLeadWorkingDays: 0 }]
        : []),
      { priority: 'Immediate', opType: '*', policyWorkingDays: 2, alertLeadWorkingDays: 1 },
      ...(has('DEV-Bugs Fix')
        ? [{ priority: 'High', opType: 'DEV-Bugs Fix', policyWorkingDays: 2, alertLeadWorkingDays: 1 }]
        : []),
      ...(has('CS-Service Request')
        ? [{ priority: 'High', opType: 'CS-Service Request', policyWorkingDays: 2, alertLeadWorkingDays: 1 }]
        : []),
      { priority: 'High', opType: '*', policyWorkingDays: 3, alertLeadWorkingDays: 1 },
      ...(has('CS-Service Request')
        ? [{ priority: 'Normal', opType: 'CS-Service Request', policyWorkingDays: 3, alertLeadWorkingDays: 1 }]
        : []),
      ...(has('DEV-Customization')
        ? [{ priority: 'Normal', opType: 'DEV-Customization', policyWorkingDays: 5, alertLeadWorkingDays: 1 }]
        : []),
      { priority: 'Normal', opType: '*', policyWorkingDays: 5, alertLeadWorkingDays: 1 },
      { priority: 'Low', opType: '*', policyWorkingDays: 7, alertLeadWorkingDays: 2 },
    ];
    this.priorityTypeRules.set(starter);
    this.notice.info(
      `เติมชุดกฎตัวอย่าง Priority → Type (${starter.length} รายการ) แล้ว — ตรวจสอบ/ปรับวันและกด“บันทึกกฎ Auto-SLA”`,
    );
  }

  protected previewRuleDates(policyDays: number, alertLeadDays: number): string {
    const sampleReceipt = '2026-12-07';
    const pDays = Math.max(0, Math.min(90, Math.round(Number(policyDays) || 0)));
    const aLead = Math.max(0, Math.min(30, Math.round(Number(alertLeadDays) || 0)));
    const policy = shiftWorkingDays(sampleReceipt, pDays);
    const alert = shiftWorkingDays(policy, -aLead);
    return `ตัวอย่าง (รับ ${formatDateOnly(sampleReceipt)}): เตือน ${formatDateOnly(alert)} · Policy ${formatDateOnly(policy)}`;
  }

  protected async reapplyAutoSlaNow(): Promise<void> {
    if (!this.canEdit() || this.reapplyingAutoSla() || this.saving()) return;
    this.reapplyingAutoSla.set(true);
    this.error.set('');
    try {
      await this.save();
      if (this.error()) return;
      const res = await this.api.reapplyOpenProjectAutoSla();
      if (!res.ok) {
        this.error.set(res.message || 'คำนวณ Auto-SLA ใหม่ไม่สำเร็จ');
        return;
      }
      await this.scorecard.reloadFromApi();
      const msg =
        res.message ??
        `คำนวณ Auto-SLA ใหม่เรียบร้อย · อัปเดต ${res.updated.toLocaleString()} / ${res.scanned.toLocaleString()} ใบ (คงค่าจาก myProject ${res.skippedNative.toLocaleString()} ใบ)`;
      this.message.set(msg);
      this.notice.success(msg, 'Auto-SLA Reapply');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'คำนวณ Auto-SLA ใหม่ไม่สำเร็จ';
      this.error.set(msg);
      this.notice.error(msg);
    } finally {
      this.reapplyingAutoSla.set(false);
    }
  }

  protected resetAutoSlaDefaults(): void {
    this.autoSlaEnabled.set(DEFAULT_AUTO_SLA_CONFIG.enabled);
    this.alertLeadWorkingDays.set(DEFAULT_AUTO_SLA_CONFIG.alertLeadWorkingDays);
    this.autoSlaDaysByType.set({ ...DEFAULT_AUTO_SLA_DAYS_BY_TYPE });
    this.priorityTypeRules.set([]);
    this.duePriorityPreset.set(DEFAULT_AUTO_SLA_CONFIG.duePriorityChain.join(','));
    this.notice.info('คืนค่าเริ่มต้น Auto-SLA Policy แล้ว — กดบันทึกเพื่อใช้งาน');
  }

  protected async discoverOpenProject(): Promise<void> {
    this.saving.set(true);
    try {
      const res = await this.api.discoverOpenProject();
      if (res.source !== 'live') {
        this.discoveryHint.set(res.message || 'ยังดึง discovery จาก myProject ไม่ได้ (โหมดออฟไลน์)');
        this.notice.warning(this.discoveryHint());
        return;
      }
      this.projectCatalog.set(
        res.projects.map((p, index) => ({
          id: Number(p.id) || index + 1,
          identifier: p.identifier,
          name: p.name || p.identifier,
          active: p.active,
        })),
      );
      if (res.types?.length) {
        this.typeCatalog.set(
          res.types.map((t) => ({ id: t.id, name: t.name, isMilestone: t.isMilestone })),
        );
      }
      if (res.enumerations?.length) this.enumerationCatalog.set(res.enumerations);
      if (res.groups?.length) this.groupCatalog.set(res.groups);
      if (res.rosterGroupIds) this.rosterGroupIds.set(res.rosterGroupIds);
      if (res.customFields?.length) this.discoveredFields.set(res.customFields);
      const statusHints = res.statuses.slice(0, 12).map((s) => s.name).join(', ');
      this.discoveryHint.set(
        `พบโปรเจกต์ ${res.projects.length} · สถานะ ${res.statuses.length} · ประเภท ${res.types.length}` +
          ` · กลุ่ม ${res.groups?.length ?? 0} · Enum ${res.enumerations?.length ?? 0} · CF ${res.customFields?.length ?? 0}` +
          (statusHints ? ` · ตัวอย่างสถานะ: ${statusHints}` : '') +
          ' · catalog ถูกบันทึกแล้ว — เลือก identifier / Groups ด้านล่างแล้วกดบันทึก',
      );
      this.notice.success(this.discoveryHint(), 'ดึงรายการ myProject แล้ว');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'Discovery ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected useActiveProjectsFromCatalog(): void {
    const ids = this.projectCatalog()
      .filter((p) => p.active && p.identifier)
      .map((p) => p.identifier);
    this.projectsText.set(ids.join(', '));
  }

  protected clearSyncProjects(): void {
    this.projectsText.set('');
  }

  protected onRosterGroupsChange(value: unknown): void {
    const raw = Array.isArray(value) ? value : [];
    this.rosterGroupIds.set(
      raw.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0),
    );
  }

  protected async runSyncAudit(): Promise<void> {
    this.auditLoading.set(true);
    try {
      const audit = await this.api.getOpenProjectSyncAudit();
      this.syncAudit.set(audit);
      if (audit.source !== 'live') {
        this.notice.warning(audit.message || 'ตรวจซิงก์ไม่สำเร็จ');
        return;
      }
      if (audit.groups?.length) {
        this.groupCatalog.set(
          audit.groups.map((g) => ({
            id: g.id,
            name: g.name,
            memberCount: g.memberCount,
          })),
        );
      }
      this.notice.success(
        `Users OP ${audit.users?.opTotal ?? 0} · Active คนในระบบ ${audit.users?.peopleActive ?? 0} · Types unmapped ${audit.types?.unmapped.length ?? 0} · Status unmapped ${audit.statuses?.unmapped.length ?? 0}`,
        'รายงานเทียบซิงก์ myProject',
      );
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'ตรวจซิงก์ไม่สำเร็จ');
    } finally {
      this.auditLoading.set(false);
    }
  }

  protected async discoverGitLabProjects(): Promise<void> {
    this.saving.set(true);
    try {
      const res = await this.api.listGitLabProjects();
      if (res.source !== 'live' || res.projects.length === 0) {
        this.discoveryHint.set(res.message || 'ยังดึงรายชื่อ repo จาก GitLab ไม่ได้');
        this.notice.warning(this.discoveryHint());
        return;
      }
      const ids = res.projects.map((p) => p.id).join(', ');
      this.gitlabProjectIdsText.set(ids);
      this.discoveryHint.set(`ดึง repo ${res.projects.length} รายการแล้ว — กดบันทึกเพื่อเก็บ Project IDs`);
      this.notice.success(this.discoveryHint(), 'Discovery GitLab');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'Discovery GitLab ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  private readonly gitlabLinks = inject(GitLabLinkStatusService);

  protected async syncGitLabNow(): Promise<void> {
    this.saving.set(true);
    this.error.set('');
    try {
      const result = await this.api.syncGitLab();
      if (!result.ok && result.message) {
        this.error.set(result.message);
        return;
      }
      await this.scorecard.reloadFromApi();
      await this.reload();
      const unmatchedCount = result.unmatched?.length ?? 0;
      const errorsList = result.errors ?? [];
      const pc = result.peopleCheck;
      const peopleText = pc ? ` · พนักงานซิงก์ Git ได้ ${pc.ok} คน · ไม่พบใน mygitplus ${pc.notFound} คน (ข้าม)` : '';
      this.message.set(`ซิงก์ GitLab MR เสร็จ · จับคู่ได้ ${result.updated ?? 0} ใบ · ไม่ตรง ${unmatchedCount} รายการ${peopleText}`);
      void this.gitlabLinks.load(true);
      if (errorsList.length) {
        this.error.set(errorsList.join(' | '));
      }
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'ซิงก์ GitLab ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async runGitLabUsernameCheck(): Promise<void> {
    if (!this.canEdit() || this.glUserChecking()) return;
    this.glUserChecking.set(true);
    this.glUserError.set('');
    this.glUserRejected.set([]);
    try {
      const result = await this.api.checkGitLabUsernames();
      this.glUserCheck.set(result);
      void this.gitlabLinks.load(true);
      this.glUserSelected.set(new Set());
      this.glUserGridVersion.update((v) => v + 1);
      if (!result.ok && result.message) this.glUserError.set(result.message);
    } catch (err) {
      this.glUserError.set(err instanceof Error ? err.message : 'ตรวจชื่อผู้ใช้ GitLab ไม่สำเร็จ');
    } finally {
      this.glUserChecking.set(false);
    }
  }

  protected toggleGitLabUserRow(personId: string, checked: boolean): void {
    const next = new Set(this.glUserSelected());
    if (checked) next.add(personId);
    else next.delete(personId);
    this.glUserSelected.set(next);
    // Keep the grid row object in step so paging / sorting redraws the right tick.
    const row = this.glUserGridRows().find((r) => r.personId === personId);
    if (row) row.selected = checked;
  }

  protected selectAllGitLabUsers(checked: boolean): void {
    this.glUserSelected.set(checked ? new Set(this.glUserNotFound().map((r) => r.personId)) : new Set());
    this.glUserGridVersion.update((v) => v + 1);
  }

  protected openGitLabUserFix(mode: 'suggest' | 'clear'): void {
    if (!this.canEdit()) return;
    this.glUserFixMode.set(mode);
    if (this.glUserConfirmCount() === 0) return;
    this.glUserDialog?.open();
  }

  protected async confirmGitLabUserFix(): Promise<void> {
    if (this.glUserFixing()) return;
    const mode = this.glUserFixMode();
    const items =
      mode === 'suggest'
        ? this.glUserSuggestTargets().map((r) => ({ personId: r.personId, username: r.suggestion ?? null }))
        : this.glUserSelectedRows().map((r) => ({ personId: r.personId, username: null }));
    if (items.length === 0) return;
    this.glUserFixing.set(true);
    this.glUserError.set('');
    this.glUserRejected.set([]);
    try {
      const result = await this.api.fixGitLabUsernames(items);
      if (!result.ok) {
        this.glUserRejected.set(result.rejected ?? []);
        this.glUserError.set(result.message || 'บันทึกไม่สำเร็จ');
        return;
      }
      this.notice.success(result.message || `บันทึกแล้ว ${result.changed} คน`, 'ชื่อผู้ใช้ GitLab');
      await this.runGitLabUsernameCheck();
    } catch (err) {
      this.glUserError.set(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      this.glUserFixing.set(false);
    }
  }

  protected glUserRejectedName(personId: string): string {
    return this.glUserNotFound().find((r) => r.personId === personId)?.nickname ?? personId;
  }

  protected async saveTeamsConfig(): Promise<void> {
    if (!this.canEdit()) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      const info = await this.api.saveTeams({
        channel: this.teamsChannel().trim(),
        webhookUrl: this.teamsWebhookUrl().trim() || undefined,
        enabled: this.teamsEnabled(),
      });
      this.teamsWebhookUrl.set('');
      this.teamsData.set(info);
      this.message.set('บันทึกการตั้งค่า Teams Webhook แล้ว');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'บันทึก Teams ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected onBaseUrl(value: string): void {
    this.baseUrl.set(value ?? '');
  }

  protected onToken(value: string): void {
    this.token.set(value ?? '');
  }

  protected onHoursPerMd(value: number): void {
    this.hoursPerMd.set(Number.isFinite(value) ? value : 6);
  }

  protected setCustomField(key: CustomFieldKey, value: string): void {
    this.customFields.update((fields) => ({ ...fields, [key]: value ?? '' }));
  }

  protected onEnabled(checked: boolean): void {
    this.enabled.set(!!checked);
  }

  protected onPerson(value: string): void {
    this.mapPersonId.set(value ?? '');
  }

  protected onOpUser(value: string): void {
    const num = Number(value);
    this.mapOpUserId.set(value && Number.isFinite(num) ? num : null);
  }

  protected runErrors(errors: unknown): string {
    if (Array.isArray(errors)) {
      return errors.map(String).slice(0, 3).join(' · ') || '—';
    }
    return '—';
  }

  protected async loadSyncBlocklist(): Promise<void> {
    this.blocklistLoading.set(true);
    try {
      const res = await this.api.getSyncBlocklist();
      if (res.ok) {
        this.syncBlocklist.set(res.blocklist ?? []);
        this.archivedTickets.set(res.archivedTickets ?? []);
        this.syncSources.set(res.sources ?? { openproject: true, gitlab: true });
      }
    } catch {
      // safe fallback
    } finally {
      this.blocklistLoading.set(false);
    }
  }

  protected async toggleSyncSource(source: 'openproject' | 'gitlab', enabled: boolean): Promise<void> {
    try {
      const res = await this.api.toggleSyncSource(source, enabled);
      if (res.ok) {
        this.syncSources.set(res.sources);
        this.notice.success(`ปรับสถานะการซิงก์ ${source} เป็น ${enabled ? 'เปิดใช้งาน' : 'ระงับชั่วคราว'} เรียบร้อยแล้ว`);
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'ไม่สามารถปรับสถานะการซิงก์ได้');
    }
  }

  protected async restoreArchivedTicket(ticketId: string): Promise<void> {
    try {
      const res = await this.api.restoreTicket(ticketId);
      if (res.ok) {
        this.notice.success(`กู้คืนใบงาน ${ticketId} กลับสู่ระบบเรียบร้อยแล้ว`);
        await this.loadSyncBlocklist();
        await this.scorecard.reloadFromApi();
      } else {
        this.notice.error(res.message || 'กู้คืนใบงานไม่สำเร็จ');
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาดในการกู้คืน');
    }
  }

  protected openPurgeDialog(ticket: any): void {
    this.purgeTargetTicket.set(ticket);
    this.purgeConfirmInput.set('');
    this.purgeDialog?.open();
  }

  protected cancelPurge(): void {
    this.purgeConfirmInput.set('');
    this.purgeTargetTicket.set(null);
  }

  protected async confirmPurgeTicket(): Promise<void> {
    const t = this.purgeTargetTicket();
    if (!t || this.purgeConfirmInput().trim() !== 'PURGE' || this.purgeLoading()) return;
    this.purgeLoading.set(true);
    try {
      const res = await this.api.purgeTicket(t.id, 'PURGE');
      if (res.ok) {
        this.notice.success(`ลบใบงาน ${t.id} ถาวรและบันทึกบล็อกลิสต์กันซิงก์กลับเรียบร้อยแล้ว`);
        this.purgeTargetTicket.set(null);
        this.purgeConfirmInput.set('');
        await this.loadSyncBlocklist();
      } else {
        this.notice.error(res.message || 'ลบถาวรไม่สำเร็จ');
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาดในการลบถาวร');
    } finally {
      this.purgeLoading.set(false);
    }
  }

  protected async unblockEntity(projectKey: string): Promise<void> {
    try {
      const res = await this.api.restoreProject(projectKey);
      if (res.ok) {
        this.notice.success(`ปลดบล็อก ${projectKey} เรียบร้อยแล้ว`);
        await this.loadSyncBlocklist();
      } else {
        this.notice.error(res.message || 'ปลดบล็อกไม่สำเร็จ');
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาด');
    }
  }
}
