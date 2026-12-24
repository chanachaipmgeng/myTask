import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageName } from '../../core/page-name';
import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import { ChangeDetectionStrategy, Component, DestroyRef, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import type { DataStateChangeEventArgs } from '@syncfusion/ej2-angular-grids';
import {
  currentViewer,
  effectiveRole,
  masterPriorities,
  masterStatuses,
  masterTypes,
} from '../../core/admin-settings';
import {
  ApiClient,
  ListQueryParams,
  gridFilterPredicates,
  remoteFilterFieldMap,
  listQueryFromGridState,
} from '../../core/api-client';
import { scorePartNotes } from '../../core/kpi-meaning';
import { MyProjectSyncAdapter } from '../../core/myproject-sync';
import { ScorecardService, TicketRow } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { BugCause, PocResult, Size, Ticket, TicketType, Track, VarianceCode, WorkflowStatus, normalizeTrack } from '../../core/models';
import { applyMasterStatusToTicketPatch } from '../../../../shared/domain/master-registry';
import { canEditBoardPlanning, canMoveWorkflowByRole } from '../../../../shared/domain/workflow';
import { resolveWorkspaceDateRange } from '../../../../shared/domain/workspace-scope';
import { SIZE_POINTS, SIZE_STANDARD_MD, scoreTicket } from '../../core/scoring';
import { parseClosedTicketCsv, parseClosedTicketJson } from '../../core/ticket-file';
import { ShellNotice } from '../../core/shell-notice';
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { ChartDrillService } from '../../core/chart-drill.service';
import { ViewportService } from '../../core/viewport.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import {
  browseRemoteQuery,
  countTicketBrowseStatuses,
  filterTicketsByPeople,
  filterTicketsForBrowse,
  ticketBrowseBucket,
  viewerTeamId,
} from '../../core/ticket-browse';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { todayInBangkok } from '../../core/workflow';
import { closedWindowNote, splitDoneByWindow } from '../../../../shared/domain/closed-window';
import { countUnownedOpenForPeople, unownedOpenNote } from '../../../../shared/domain/ticket-counts';
import { saveBlob } from '../../shared/util/download';
import { REFERENCE_BUG_ID, REFERENCE_SPIKE_ID } from '../../data/seed';
import {
  AssigneeButtonComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  FilterChipOption,
  FilterChipsComponent,
  TicketBrowseBarComponent,
  StatusBadgeComponent,
  blockerToneMap,
  closedToneMap,
  dodToneMap,
  toneForAlertLabel,
  toneForTicketType,
  trackToneMap,
  unplannedYesNoToneMap,
  weekToneMap,
  workflowStatusToneMap,
  type BadgeTone,
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import { SfAccordionComponent, SfAccordionItem } from '../../shared/sf/sf-accordion/sf-accordion';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfChipListComponent } from '../../shared/sf/sf-chiplist/sf-chiplist';
import { SfDatePickerComponent } from '../../shared/sf/sf-datepicker/sf-datepicker';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  SfGridRemoteData,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfNumberComponent } from '../../shared/sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { SfUploaderComponent } from '../../shared/sf/sf-uploader/sf-uploader';
import type { WorkspaceTrackFilter } from '../../../../shared/domain/workspace-scope';
import {
  filterTicketsByWorkspace,
  listWorkspaceTrackChipOptions,
  parseWorkspaceTrackFilter,
} from '../../../../shared/domain/workspace-scope';

/** ฟิลด์เรียงที่ API รองรับบน Ticket ดิบ (คะแนนคำนวณฝั่ง client หลังโหลดหน้า) */
const TICKET_REMOTE_SORT_FIELDS = new Set([
  'id',
  'title',
  'module',
  'estimateMd',
  'actualMd',
  'reviewRounds',
  'reopenCount',
  'assigneeId',
  'workflowStatus',
  'closedOn',
  'track',
  'size',
  'type',
]);

type TrackFilter = WorkspaceTrackFilter;
type TypeFilter = string;

@Component({
  selector: 'app-tickets',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    ClosedDataNoticeComponent,
    SfButtonComponent,
    PersonAvatarComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    KpiStatCardComponent,
    StatusBadgeComponent,
    SectionCardComponent,
    SfAccordionComponent,
    SfCheckboxComponent,
    SfChipListComponent,
    SfDatePickerComponent,
    SfDialogComponent,
    SfDropdownComponent,
    FilterChipsComponent,
    TicketBrowseBarComponent,
    SfGridComponent,
    SfMessageComponent,
    SfNumberComponent,
    SfTextBoxComponent,
    SfUploaderComponent,
  ],
  templateUrl: './tickets.html',
  providers: [TicketBrowseState],
})
export class TicketsPage {
  protected readonly pageName = pageName;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  /** Browser vs server Score Ledger agreement, shown as a badge in the page head. */
  protected readonly ledgerParity = this.scorecard.ledgerParity;
  protected readonly embeddedInTeamShell = computed(() => this.router.url.startsWith('/org/teams/'));
  private readonly api = inject(ApiClient, { optional: true });
  private readonly myProject = inject(MyProjectSyncAdapter);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly assigneeChange = inject(AssigneeChangeService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() =>
    this.isMine() ? [this.activePersonId()] : this.workspace.teamPeopleIds(),
  );
  protected readonly browse = inject(TicketBrowseState);
  protected readonly viewport = inject(ViewportService);

  @ViewChild('selfUpdateDialog') private selfUpdateDialog?: SfDialogComponent;
  @ViewChild('addTicketDialog') private addTicketDialog?: SfDialogComponent;

  protected readonly isMine = computed(
    () => this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member',
  );
  protected readonly role = effectiveRole;
  protected readonly toolsAsideCollapsed = signal(true);
  protected toggleToolsAside(): void {
    this.toolsAsideCollapsed.update((v) => !v);
  }
  protected readonly activePersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  constructor() {
    const mine =
      this.route.snapshot.data['scope'] === 'mine' ||
      effectiveRole() === 'member' ||
      this.route.snapshot.queryParamMap.get('people') === 'mine';
    this.browse.peopleScope.set(mine ? 'mine' : 'team');
    const qParam = this.route.snapshot.queryParamMap.get('q')?.trim() ?? '';
    if (qParam) {
      this.query.set(qParam);
    }
    // หน้านี้คือมุม「คะแนนตอนปิด」— เริ่มที่ใบที่ปิดแล้ว ไม่งั้นเห็นแต่ใบเปิดที่ยังไม่มีคะแนน (ยกเว้นลิงก์มาจากหน้าอื่นพร้อม ?q= หรือ ?status=)
    this.browse.setStatus(this.route.snapshot.queryParamMap.get('status') ?? (qParam ? 'all' : 'done'));
    inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
    // ถ้าผู้ใช้เปลี่ยนสถานะจากแถบตัวกรองกลาง ให้ซิงก์เข้ากับชิปสถานะของหน้านี้ด้วย
    // (เทียบค่าที่เลือกเอง ไม่ใช่ค่าที่ใช้อยู่ เพราะค่าเริ่มต้นเปลี่ยนตามหน้าตอนย้ายหน้า)
    let prevWsStatus = this.workspace.statusChoice();
    effect(() => {
      const next = this.workspace.statusChoice();
      if (next === prevWsStatus) return;
      prevWsStatus = next;
      this.browse.setStatus(next === 'unclosed' ? 'open' : next === 'all' ? 'all' : 'done');
      this.remotePage.set(1);
    });
    // คน/ขอบเขตคนเปลี่ยนจากแถบตัวกรองหลัก → กลับหน้า 1
    let lastPeopleKey = '';
    effect(() => {
      const key = `${this.browse.peopleScope()}|${this.browse.personIds().join(',')}`;
      if (lastPeopleKey && key !== lastPeopleKey) untracked(() => this.remotePage.set(1));
      lastPeopleKey = key;
    });
  }

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(
      this.activePersonId(),
      viewerTeamId(this.scorecard.people(), this.activePersonId()),
    ),
  );

  /** ขอบเขต Global (ทีม/สาย/โปรเจกต์/งวด) โดยไม่ล็อกคนและสถานะ — แถบดูใบงานเป็นเจ้าของสองมิตินั้น */
  private readonly workspaceTickets = computed(() => {
    const scope = this.workspace.scope();
    return filterTicketsByWorkspace(
      this.closedSource.tickets(),
      this.scorecard.people(),
      { ...scope, personId: '', personIds: [], statusScope: 'all' },
      this.workspace.activeCycle(),
    );
  });

  private readonly peopleTickets = computed(() =>
    filterTicketsByPeople(this.workspaceTickets(), this.scorecard.people(), this.browseQuery()),
  );

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));
  protected readonly activePerson = computed(
    () => this.scorecard.roster().find((p) => p.id === this.activePersonId()) ?? null,
  );

  protected openAddTicketDialog(): void {
    this.addError.set('');
    this.addTicketDialog?.open();
  }

  protected closeAddTicketDialog(): void {
    this.addTicketDialog?.close();
  }

  protected readonly accordionItems = computed<SfAccordionItem[]>(() =>
    this.isMine()
      ? [{ id: 'rubric', header: 'เกณฑ์การให้คะแนน 100 คะแนน และตารางขนาดมาตรฐาน (XS–XL)', expanded: false }]
      : [
          { id: 'import', header: 'นำเข้าไฟล์ CSV/JSON และซิงก์ myProject', expanded: false },
          { id: 'rubric', header: 'เกณฑ์การให้คะแนน 100 คะแนน และตารางขนาดมาตรฐาน (XS–XL)', expanded: false },
        ],
  );

  protected readonly ticketColumns = computed<SfGridColumn[]>(() => [
    { field: 'id', headerText: 'รหัส', width: 86 },
    { field: 'title', headerText: 'ชื่องาน', width: this.isMine() ? 200 : 150, visible: true },
    { field: 'module', headerText: 'โมดูล', width: 130, visible: false },
    { field: 'workflowStatus', headerText: 'สถานะงาน', width: 98, filterLabels: WORKFLOW_STATUS_LABEL_TH, remoteFilter: 'workflowStatus' },
    { field: 'manage', headerText: 'จัดการ', width: 128, allowFiltering: false, allowSorting: false },
    { field: 'trackLabel', headerText: 'สาย', width: 100, visible: false },
    { field: 'displayType', headerText: 'ชนิด', width: 96, visible: false, remoteFilter: 'displayType' },
    { field: 'size', headerText: 'ขนาด', width: 84, visible: false, remoteFilter: 'size' },
    { field: 'points', headerText: 'แต้มขนาด', width: 88, textAlign: 'Right', visible: false },
    { field: 'assignee', headerText: 'ผู้รับ', width: 96, visible: !this.isMine() },
    { field: 'estimateMd', headerText: 'Est', width: 68, textAlign: 'Right', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 78, textAlign: 'Right', format: 'N2' },
    { field: 'score', headerText: 'คะแนน', width: 96, textAlign: 'Right' },
    { field: 'ratioLabel', headerText: 'อัตราส่วน', width: 110, visible: false },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 120, visible: false },
    { field: 'weekPoints', headerText: 'คะแนนสัปดาห์', width: 130, textAlign: 'Right', visible: false },
    { field: 'accuracyPoints', headerText: 'คะแนนแม่น', width: 120, textAlign: 'Right', visible: false },
    { field: 'reviewRounds', headerText: 'รอบรีวิว', width: 110, textAlign: 'Right', visible: false },
    { field: 'blockerLabel', headerText: 'ติดขัด', width: 100, visible: false },
    { field: 'reviewPoints', headerText: 'คะแนนรีวิว', width: 120, textAlign: 'Right', visible: false },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 100, textAlign: 'Right', visible: false },
    { field: 'reopenPoints', headerText: 'คะแนนเปิดซ้ำ', width: 130, textAlign: 'Right', visible: false },
    { field: 'varianceCode', headerText: 'สาเหตุคลาด', width: 110, visible: false },
    { field: 'closedLabel', headerText: 'ปิด', width: 90, visible: false },
    { field: 'dodLabel', headerText: 'หลักฐานส่งมอบ', width: 110, visible: false },
    { field: 'spikeLabel', headerText: 'งานทดลอง', width: 90, visible: false },
    { field: 'unplannedLabel', headerText: 'นอกแผน', width: 100, visible: false },
    { field: 'policyDateLabel', headerText: 'กำหนดตาม Policy', width: 135, visible: false },
    { field: 'policySlaLabel', headerText: 'สถานะ SLA', width: 120, visible: false },
    { field: 'receiptDateLabel', headerText: 'วันรับเรื่อง', width: 115, visible: false },
    { field: 'alertDateLabel', headerText: 'วันเตือน', width: 115, visible: false },
    { field: 'replyDateLabel', headerText: 'วันตอบกลับ', width: 115, visible: false },
    { field: 'scoreMeaning', headerText: 'ที่มาของคะแนน', width: 380, visible: false },
    { field: 'alertLabel', headerText: 'แจ้งเตือน', width: 180, visible: false },
    { field: 'closedOnLabel', headerText: 'วันที่ปิด', width: 96 },
    { field: 'note', headerText: 'หมายเหตุ', width: 260, visible: false },
  ]);

  protected readonly ticketAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'estimateMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
    { field: 'actualMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
    { field: 'score', type: 'Average', format: 'N1', prefix: 'เฉลี่ย ' },
  ];

  protected readonly groupBy = signal<'none' | 'track' | 'assignee' | 'project'>('none');
  protected readonly groupByChips: FilterChipOption[] = [
    { id: 'none', label: 'ไม่จัดกลุ่ม' },
    { id: 'track', label: 'ตามสาย' },
    { id: 'assignee', label: 'ตามผู้รับ' },
    { id: 'project', label: 'ตามโมดูล' },
  ];

  protected readonly ticketGridOptions = computed<SfGridOptions>(() => {
    const groupBy = this.useRemote() ? 'none' : this.groupBy();
    const groupField =
      groupBy === 'track' ? 'trackLabel' : groupBy === 'assignee' ? 'assignee' : groupBy === 'project' ? 'module' : '';
    return listGridOptions({
      id: this.isMine()
        ? this.useRemote()
          ? 'my-tickets-score-grid-v18-remote'
          : 'my-tickets-score-grid-v18'
        : this.useRemote()
          ? 'tickets-score-grid-v18-remote'
          : 'tickets-score-grid-v18',
      enablePersistence: true,
      search: false,
      // Online the server opens on the latest closed tickets (remoteSort), which is not a grid column.
      sortSettings: this.useRemote() ? { columns: [] } : {
        columns: [
          {
            field: 'score',
            direction: 'Descending',
          },
        ],
      },
      filtering: 'Excel',
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      pdfExport: true,
      autoFreezeDesktop: 2,
      exportFileName: this.isMine() ? 'my-tickets-scorecard' : 'team-tickets-scorecard',
      remote: this.useRemote(),
      grouping: Boolean(groupField),
      groupColumns: groupField ? [groupField] : [],
    });
  });

  protected setGroupBy(id: string): void {
    if (id === 'track' || id === 'assignee' || id === 'project' || id === 'none') {
      this.groupBy.set(id);
    }
  }
  protected readonly trackToneMap = trackToneMap;
  protected readonly blockerToneMap = blockerToneMap;
  protected readonly closedToneMap = closedToneMap;
  protected readonly dodToneMap = dodToneMap;
  protected readonly unplannedYesNoToneMap = unplannedYesNoToneMap;
  protected readonly weekToneMap = weekToneMap;
  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly sizes = (['XS', 'S', 'M', 'L', 'XL'] as const).map((size) => ({
    size,
    points: SIZE_POINTS[size],
    md: SIZE_STANDARD_MD[size],
  }));
  protected readonly sizeChips = this.sizes.map((item) => `${item.size} ${item.points} points / ${item.md} MD`);
  protected readonly scoreMeaningCards = [
    '40 มาจากส่งตรงสัปดาห์ — ความน่าเชื่อถือของแผน ไม่ใช่ความเร็ว',
    '20 มาจากอัตราส่วน 0.8–1.5 — การตีขนาดเก่งขึ้น เทียบกับตัวเอง',
    '20 มาจากรีวิวไม่เกิน 2 รอบและไม่มี blocker — ยังไม่พังเรื่อง security หรือ boundary',
    '20 มาจากไม่ reopen — ของที่ส่งแล้วอยู่ได้หลัง DEV/UAT',
  ];
  protected readonly trackOptions = listWorkspaceTrackChipOptions()
    .filter((row) => row.id !== 'All')
    .map((row) => ({ text: row.label, value: row.id }));
  protected readonly typeOptions = [
    { text: 'Feature', value: 'Feature' },
    { text: 'CR', value: 'CR' },
    { text: 'Bug-Investigate', value: 'Bug-Investigate' },
    { text: 'Bug-Fix', value: 'Bug-Fix' },
    { text: 'Spike', value: 'Spike' },
    { text: 'Ops', value: 'Ops' },
    { text: 'TechDebt', value: 'TechDebt' },
  ];
  protected readonly sizeOptions = this.sizes.map((item) => ({
    text: `${item.size} · ${item.points} points · ${item.md} MD`,
    value: item.size,
  }));
  protected readonly weekOptions = [
    { text: 'ตรงสัปดาห์ (0)', value: '0' },
    { text: 'เลื่อน 1 สัปดาห์', value: '1' },
    { text: 'เลื่อน 2 สัปดาห์ขึ้นไป', value: '2' },
  ];
  protected readonly varianceOptions = [
    { text: 'NONE', value: 'NONE' },
    { text: 'REQ', value: 'REQ' },
    { text: 'BLK', value: 'BLK' },
    { text: 'ENV', value: 'ENV' },
    { text: 'LEG', value: 'LEG' },
  ];
  protected readonly yesNoOptions = [
    { text: 'ใช่', value: 'yes' },
    { text: 'ไม่', value: 'no' },
  ];
  protected readonly assigneeOptions = computed(() =>
    this.scorecard.people().map((person) => ({
      text: `${person.nickname} · ${person.role}`,
      value: person.id,
    })),
  );

  protected readonly referenceBug = REFERENCE_BUG_ID;
  protected readonly referenceSpike = REFERENCE_SPIKE_ID;
  protected readonly trackFilter = signal<TrackFilter>('All');
  protected readonly typeFilter = signal<TypeFilter>('All');
  /** Search box text exactly as typed; `searchText` is what the lists filter by. */
  protected readonly query = signal('');
  private readonly searchText = computed(() => this.query().trim());
  protected readonly message = signal('');
  protected readonly error = signal('');
  /** Validation error shown inside the add-ticket dialog (the page-level error sits behind the modal). */
  protected readonly addError = signal('');
  /** Add-ticket dialog: where a new ticket is saved. */
  protected readonly addTicketSaveHint = computed(() =>
    this.scorecard.usingApi()
      ? 'บันทึกลงฐานข้อมูลระบบคะแนนทันที (ไม่สร้างใบงานบน myProject — สร้างบน myProject ใช้ปุ่ม“+ สร้างใบงาน”ในหน้างาน)'
      : 'ตอนนี้ไม่ได้เชื่อมต่อ API — ใบงานจะอยู่ในเบราว์เซอร์นี้เท่านั้น ใช้ดูคะแนนจำลอง ไม่ถูกบันทึก',
  );

  /** Remote page state (เมื่อ API ออนไลน์) */
  private readonly remotePage = signal(1);
  private readonly remotePageSize = signal(15);
  private readonly remoteSort = signal('closedOn');
  private readonly remoteDir = signal<'asc' | 'desc'>('desc');
  /** Column filter menus (status, type, size), sent to the API as predicates. */
  private readonly remoteFilters = signal<NonNullable<ListQueryParams['filters']>>([]);
  private readonly remoteRows = signal<TicketRow[]>([]);
  private readonly remoteTotal = signal(0);
  protected readonly remoteClosedCount = signal(0);
  private readonly remoteOpenCount = signal(0);
  private remoteLoadSeq = 0;

  protected readonly useRemote = computed(
    () => Boolean(this.api) && this.scorecard.usingApi(),
  );

  /** สาย/ชนิดมาจากแถบตัวกรองหลักเท่านั้น — เปลี่ยนแล้วกลับไปหน้าแรกของรายการ */
  private readonly syncWorkspaceTrack = effect(() => {
    const track = this.isMine() ? 'All' : this.workspace.track();
    const wsType = this.workspace.opType() || 'All';
    untracked(() => {
      let changed = false;
      if (this.trackFilter() !== track) {
        this.trackFilter.set(track);
        changed = true;
      }
      if (this.typeFilter() !== wsType) {
        this.typeFilter.set(wsType);
        changed = true;
      }
      if (changed) this.remotePage.set(1);
    });
  });

  private readonly reloadRemote = effect(() => {
    if (!this.useRemote()) return;
    this.assigneeChange.saves();
    // อ่านสัญญาณตัวกรองเพื่อให้ effect รีโหลดเมื่อเปลี่ยน
    this.trackFilter();
    this.typeFilter();
    this.searchText();
    this.workspace.teamId();
    this.workspace.groupPersonIds();
    this.workspace.opProject();
    this.workspace.opType();
    this.workspace.priority();
    this.workspace.cycleId();
    this.workspace.fromDate();
    this.workspace.toDate();
    this.workspace.statusScope();
    this.browseQuery();
    this.isMine();
    this.activePersonId();
    this.remotePage();
    this.remotePageSize();
    this.remoteSort();
    this.remoteDir();
    this.remoteFilters();
    void this.loadRemoteTickets();
  });

  protected readonly track = signal<Track>('Implement');
  protected readonly type = signal<TicketType>('Bug-Fix');
  protected readonly opTypeChoice = signal('');
  protected readonly priorityChoice = signal('');
  protected readonly moduleName = signal('');
  protected readonly size = signal<Size>('S');
  protected readonly estimateMd = signal<number | null>(0.5);
  protected readonly actualMd = signal<number | null>(0.75);
  protected readonly weekOffset = signal('0');
  protected readonly reviewRounds = signal<number | null>(1);
  protected readonly blocker = signal('no');
  protected readonly reopenCount = signal<number | null>(0);
  protected readonly variance = signal<VarianceCode>('LEG');
  protected readonly closed = signal('yes');
  protected readonly dodPassed = signal('no');
  protected readonly inTimeBox = signal('yes');
  protected readonly childTicketsSized = signal('yes');
  protected readonly unplanned = signal('no');
  protected readonly assigneeId = signal('itsara');
  protected readonly closedOn = signal<Date | null>(new Date(2025, 9, 31));

  protected readonly alerts = this.scorecard.alerts;

  // Self-Service Ticket Update Dialog state
  protected readonly editingTicketId = signal<string | null>(null);
  protected readonly editWorkflowStatus = signal<WorkflowStatus>('In Progress');
  protected readonly editOpStatus = signal('');
  protected readonly editPriority = signal('');
  protected readonly editActualMd = signal<number | null>(0);
  protected readonly editMrLink = signal('');
  protected readonly editPocResult = signal<string>('');
  protected readonly editBugCause = signal<string>('');
  protected readonly editIsPaused = signal(false);
  protected readonly editPausedDays = signal<number | null>(0);
  protected readonly editUnitTestDone = signal(false);
  protected readonly editMrAttached = signal(false);
  protected readonly editNote = signal('');

  protected readonly masterOpTypeOptions = computed<{ text: string; value: string }[]>(() => [
    { text: '— ตามชนิดใบงานมาตรฐาน —', value: '' },
    ...masterTypes()
      .filter((t) => t.active !== false && !t.isMilestone)
      .map((t) => ({ text: `${t.name} (${t.scoringCategory})`, value: t.name })),
  ]);

  protected readonly priorityOptions = computed<{ text: string; value: string }[]>(() => {
    const active = masterPriorities().filter((p) => p.active !== false);
    if (active.length > 0) {
      return [
        { text: '— ไม่ระบุ —', value: '' },
        ...active.map((p) => ({ text: p.name, value: p.name })),
      ];
    }
    return [
      { text: '— ไม่ระบุ —', value: '' },
      { text: 'Immediate', value: 'Immediate' },
      { text: 'High', value: 'High' },
      { text: 'Normal', value: 'Normal' },
      { text: 'Low', value: 'Low' },
    ];
  });

  protected readonly opStatusOptions = computed<{ text: string; value: string }[]>(() => {
    const editingId = this.editingTicketId();
    const existing = editingId ? this.scorecard.tickets().find((t) => t.id === editingId) : null;
    const fromStage = existing ? existing.workflowStatus ?? (existing.closed ? 'Done' : 'In Progress') : 'In Progress';
    const role = this.isMine() ? 'member' : this.role();
    const list = masterStatuses().filter((s) => {
      if (s.active === false) return false;
      if (this.isMine() && (s.isClosed || s.stageBucket === 'Done')) return false;
      return canMoveWorkflowByRole(role, fromStage, s.stageBucket).ok;
    });
    return [
      { text: '— กำหนดเฉพาะคอลัมน์บอร์ด —', value: '' },
      ...list.map((s) => ({ text: `${s.name} → ${s.stageBucket}`, value: s.name })),
    ];
  });

  protected readonly pocResultOptions = computed<{ text: string; value: string }[]>(() => {
    const base: { text: string; value: string }[] = [
      { text: '— ไม่ระบุ —', value: '' },
      { text: 'Adopted (นำไปใช้จริง)', value: 'Adopted' },
      { text: 'Alternative Chosen (ใช้ทางเลือกอื่น)', value: 'Alternative Chosen' },
      { text: 'Dropped (ยุติแนวทางนี้)', value: 'Dropped' },
    ];
    const seen = new Set(base.map((b) => b.value));
    for (const t of this.closedSource.tickets()) {
      const val = (t.pocResult ?? '').trim();
      if (val && !seen.has(val)) {
        seen.add(val);
        base.push({ text: val, value: val });
      }
    }
    return base;
  });

  protected readonly bugCauseOptions = computed<{ text: string; value: string }[]>(() => {
    const base: { text: string; value: string }[] = [
      { text: '— ไม่ระบุ —', value: '' },
      { text: 'Logic (ตรรกะโค้ด)', value: 'Logic' },
      { text: 'UI (หน้าจอ/การแสดงผล)', value: 'UI' },
      { text: 'API (การเชื่อมต่อ/ข้อมูล)', value: 'API' },
      { text: 'Requirement (โจทย์/สเปกเปลี่ยน)', value: 'Requirement' },
      { text: 'Environment (เซิร์ฟเวอร์/ตั้งค่า)', value: 'Environment' },
    ];
    const seen = new Set(base.map((b) => b.value));
    for (const t of this.closedSource.tickets()) {
      const val = (t.bugCause ?? '').trim();
      if (val && !seen.has(val)) {
        seen.add(val);
        base.push({ text: val, value: val });
      }
    }
    return base;
  });

  protected readonly workflowStatusOptions = computed(() => {
    const base: { text: string; value: WorkflowStatus }[] = [
      { text: 'Backlog (รอเริ่ม)', value: 'Backlog' },
      { text: 'In Progress (กำลังทำ)', value: 'In Progress' },
      { text: 'Code Review (กำลังรีวิวโค้ด)', value: 'Code Review' },
      { text: 'Ready for QA (พร้อมส่งตรวจ)', value: 'Ready for QA' },
      { text: 'In QA (กำลังตรวจ)', value: 'In QA' },
      { text: 'Reopened (เปิดแก้ไขซ้ำ)', value: 'Reopened' },
    ];
    if (!this.isMine() && (this.role() === 'admin' || this.role() === 'manager' || this.role() === 'lead')) {
      base.push({ text: 'Done (เสร็จสมบูรณ์)', value: 'Done' });
    }
    return base;
  });

  protected readonly localRows = computed(() => {
    const track = this.trackFilter();
    const type = this.typeFilter();
    const query = this.searchText().toLowerCase();
    const scopedIds = new Set(
      filterTicketsForBrowse(this.workspaceTickets(), this.scorecard.people(), this.browseQuery()).map(
        (ticket) => ticket.id,
      ),
    );
    return this.scorecard
      .ticketRows()
      .filter((row) => scopedIds.has(row.id))
      .filter(
        (row) =>
          (track === 'All' || normalizeTrack(row.track) === normalizeTrack(track)) &&
          (type === 'All' || row.displayType === type || row.type === type),
      )
      .filter(
        (row) =>
          query === '' ||
          `${row.id} ${row.title} ${row.module} ${row.displayType} ${row.assignee}`.toLowerCase().includes(query),
      );
  });

  protected readonly remoteGridData = computed<SfGridRemoteData<TicketRow>>(() => ({
    result: this.remoteRows(),
    count: this.remoteTotal(),
  }));

  protected readonly gridData = computed(() =>
    this.useRemote() ? this.remoteGridData() : this.localRows(),
  );

  protected readonly rows = computed(() =>
    this.useRemote() ? this.remoteRows() : this.localRows(),
  );

  protected readonly totalRowCount = computed(() =>
    this.useRemote() ? this.remoteTotal() : this.localRows().length,
  );

  /**
   * Card 1 counts what the table lists (from the server: closed tickets go back to the start).
   * Cards 2–4 use the same scope as the work hub (team / people filter, closed this year),
   * so they match /work and /cockpit instead of the 15 rows on the current page.
   */
  protected readonly myTicketStats = computed(() => {
    const list = this.rows();
    const total = this.useRemote() ? this.remoteTotal() : list.length;
    const listedOpen = this.useRemote() ? this.remoteOpenCount() : list.filter((r) => r.score === null).length;
    const listedClosed = this.useRemote() ? this.remoteClosedCount() : list.filter((r) => r.score !== null).length;
    const counts = this.statusCounts();
    const scoped = this.peopleTickets();
    const narrowed = this.browse.narrowPersonIds(this.activePersonId());
    const ownerIds = new Set(
      this.workspace
        .applyToPeople(this.scorecard.people())
        .filter((p) => !narrowed || narrowed.has(p.id))
        .map((p) => p.id),
    );
    const closedRows = this.scorecard.mapTicketsToRows(scoped.filter((t) => t.closed)).filter((r) => r.score !== null);
    const avgScore =
      closedRows.length > 0
        ? Math.round((closedRows.reduce((sum, r) => sum + (r.score ?? 0), 0) / closedRows.length) * 10) / 10
        : 0;
    const totalActualMd =
      Math.round(scoped.filter((t) => t.closed).reduce((sum, t) => sum + (t.actualMd || 0), 0) * 100) / 100;
    return {
      total,
      listedOpen,
      listedClosed,
      /** Open tickets in the same scope as the work hub. */
      openCount: counts.open,
      /** Closed tickets loaded for the same scope (synced ones reach back to 1 January; local ones stay). */
      closedCount: counts.done,
      closedWindowNote: closedWindowNote(
        splitDoneByWindow(scoped.filter((t) => ticketBrowseBucket(t) === 'done'), todayInBangkok()),
      ),
      /** Open tickets in the team's track that nobody owns: on /work, not in this per-person table. */
      unownedNote: this.isMine()
        ? ''
        : unownedOpenNote(
            countUnownedOpenForPeople(
              this.closedSource.tickets(),
              this.scorecard.people(),
              // A narrowed people pick is not a whole team, so the helper returns 0 for it.
              this.scorecard.people().filter((p) => ownerIds.has(p.id)),
            ),
          ),
      scoredCount: closedRows.length,
      avgScore,
      totalActualMd,
    };
  });

  /** «ใบงานในตาราง» → the rows the table lists (local mode only; remote mode pages on the server). */
  protected openListedTickets(): void {
    if (this.useRemote()) return;
    const ids = new Set(this.localRows().map((row) => row.id));
    this.chartDrill.openTickets(
      this.isMine() ? 'ใบงานของฉันในตาราง' : 'ใบงานในตาราง',
      this.closedSource.tickets().filter((t) => ids.has(t.id)),
      { emptyText: 'ไม่มีใบงานในตาราง' },
    );
  }

  /** «ใบที่ยังเปิด» → the same not-done tickets `countTicketBrowseStatuses().open` counts. */
  protected openOpenTickets(): void {
    this.chartDrill.openTickets(
      'ใบที่ยังเปิด',
      this.peopleTickets().filter((t) => ticketBrowseBucket(t) !== 'done'),
      { emptyText: 'ไม่มีใบที่ยังเปิด' },
    );
  }

  protected onGridDataStateChange(state: DataStateChangeEventArgs): void {
    if (!this.useRemote()) return;
    const mapped = listQueryFromGridState(state);
    if (mapped.page) this.remotePage.set(mapped.page);
    if (mapped.pageSize) this.remotePageSize.set(mapped.pageSize);
    if (mapped.sort && TICKET_REMOTE_SORT_FIELDS.has(mapped.sort)) {
      this.remoteSort.set(mapped.sort);
    } else if (mapped.sort) {
      this.remoteSort.set('id');
    }
    if (mapped.dir) this.remoteDir.set(mapped.dir);
    const filters = gridFilterPredicates(
      (state as { where?: unknown }).where,
      remoteFilterFieldMap(this.ticketColumns()),
    );
    if (JSON.stringify(filters) !== JSON.stringify(this.remoteFilters())) {
      this.remoteFilters.set(filters);
      this.remotePage.set(1);
    }
  }

  /** Choices for a column filter menu, from the same slice as the table. */
  protected readonly loadFilterValues = async (apiField: string): Promise<string[]> => {
    if (!this.api) return [];
    return (await this.api.workItemFilterValues(this.buildRemoteQuery(), apiField)).values;
  };

  protected async exportFromServer(): Promise<void> {
    if (!this.api || !this.useRemote()) return;
    try {
      const blob = await this.api.exportWorkItems({
        ...this.buildRemoteQuery(),
        page: undefined,
        pageSize: undefined,
        format: 'csv',
      });
      saveBlob(blob, `work-items-${todayInBangkok()}.csv`);
      this.notice.success('ส่งออกใบงานจากเซิร์ฟเวอร์แล้ว');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ส่งออกไม่สำเร็จ');
    }
  }

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
    this.remotePage.set(1);
  }

  /** กลุ่ม myProject บนแถบหลัก → ส่งเป็นรายชื่อผู้รับไปเซิร์ฟเวอร์ (null = ไม่ได้เลือกกลุ่ม) */
  private groupAssignees(): string[] | null {
    const ids = this.workspace.scope().groupPersonIds;
    return ids ? [...ids] : null;
  }

  private buildRemoteQuery(): ListQueryParams {
    const track = this.trackFilter();
    const type = this.typeFilter();
    const remote = browseRemoteQuery(this.browseQuery());
    const globalTeam = (this.workspace.scope().teamId ?? '').trim();
    const teamId =
      remote.teamId && globalTeam && remote.teamId !== globalTeam
        ? undefined
        : remote.teamId || globalTeam || undefined;
    return {
      page: Math.max(1, this.remotePage()),
      pageSize: Math.max(1, this.remotePageSize()),
      sort: this.remoteSort(),
      dir: this.remoteDir(),
      q: this.searchText() || undefined,
      track: track !== 'All' ? track : undefined,
      opType: type !== 'All' ? type : undefined,
      teamId,
      ...(remote.assigneeIds?.length
        ? { assigneeIds: remote.assigneeIds }
        : !remote.assigneeId && this.groupAssignees()
          ? { assigneeIds: this.groupAssignees()! }
          : { assigneeId: remote.assigneeId }),
      statusScope: remote.statusScope,
      project: this.workspace.opProject() || undefined,
      priority: this.workspace.priority() || undefined,
      ...(resolveWorkspaceDateRange(this.workspace.scope(), this.workspace.activeCycle()) ?? {}),
      filters: this.remoteFilters().length ? this.remoteFilters() : undefined,
    };
  }

  private async loadRemoteTickets(): Promise<void> {
    if (!this.api || !this.useRemote()) return;
    const query = this.browseQuery();
    const remote = browseRemoteQuery(query);
    const globalTeam = (this.workspace.scope().teamId ?? '').trim();
    const teamClash = Boolean(remote.teamId && globalTeam && remote.teamId !== globalTeam);
    const emptyGroup = !remote.assigneeId && !remote.assigneeIds?.length && this.groupAssignees()?.length === 0;
    if (remote.emptySelection || teamClash || emptyGroup) {
      this.remoteRows.set([]);
      this.remoteTotal.set(0);
      this.remoteOpenCount.set(0);
      this.remoteClosedCount.set(0);
      return;
    }
    const seq = ++this.remoteLoadSeq;
    try {
      const res = await this.api.listWorkItems(this.buildRemoteQuery());
      if (seq !== this.remoteLoadSeq) return;
      const tickets = res.tickets ?? res.items ?? res.result ?? [];
      const browsed = filterTicketsForBrowse(tickets, this.scorecard.people(), query);
      const rows = this.scorecard.mapTicketsToRows(browsed);
      this.remoteRows.set(rows);
      const serverTotal = res.count ?? res.total ?? rows.length;
      this.remoteTotal.set(remote.clientNarrows ? rows.length : serverTotal);
      const meta = res as { unclosedCount?: number; closedCount?: number };
      this.remoteOpenCount.set(meta.unclosedCount ?? rows.filter((r) => r.score === null).length);
      this.remoteClosedCount.set(meta.closedCount ?? rows.filter((r) => r.score !== null).length);
      if (res.page && res.page > 0) this.remotePage.set(res.page);
      if (res.pageSize && res.pageSize > 0) this.remotePageSize.set(res.pageSize);
    } catch (err) {
      if (seq !== this.remoteLoadSeq) return;
      this.error.set(err instanceof Error ? err.message : 'โหลดใบงานจาก API ไม่สำเร็จ');
    }
  }

  protected openTicketDetail(ticketId: string): void {
    this.ticketDetail.open(ticketId);
  }

  protected openSelfUpdate(ticketId: string): void {
    const ticket = this.scorecard.tickets().find((t) => t.id === ticketId);
    if (!ticket) return;
    this.editingTicketId.set(ticket.id);
    this.editWorkflowStatus.set(ticket.workflowStatus ?? (ticket.closed ? 'Done' : 'In Progress'));
    this.editOpStatus.set(ticket.opStatus ?? '');
    this.editPriority.set(ticket.priority ?? '');
    this.editActualMd.set(ticket.actualMd);
    this.editMrLink.set(ticket.mrLink ?? '');
    this.editPocResult.set(ticket.pocResult ?? '');
    this.editBugCause.set(ticket.bugCause ?? '');
    this.editIsPaused.set(!!ticket.isPaused);
    this.editPausedDays.set(ticket.pausedDays ?? 0);
    this.editUnitTestDone.set(!!ticket.dodChecklist?.unitTest);
    this.editMrAttached.set(!!ticket.dodChecklist?.mrLinked || !!ticket.mrLink?.trim());
    this.editNote.set(ticket.note ?? '');
    this.selfUpdateDialog?.open();
  }

  protected closeSelfUpdate(): void {
    this.selfUpdateDialog?.close();
    this.editingTicketId.set(null);
  }

  protected onEditStatusChange(value: string): void {
    if (value) {
      this.editWorkflowStatus.set(value as WorkflowStatus);
    }
  }

  protected onEditOpStatusChange(value: string): void {
    const nextOpStatus = (value ?? '').trim();
    this.editOpStatus.set(nextOpStatus);
    if (!nextOpStatus) return;
    const patch = applyMasterStatusToTicketPatch(masterStatuses(), nextOpStatus);
    if (patch) {
      this.editWorkflowStatus.set(patch.workflowStatus);
    }
  }

  protected onEditPocResultChange(value: string): void {
    this.editPocResult.set(value ?? '');
  }

  protected onEditBugCauseChange(value: string): void {
    this.editBugCause.set(value ?? '');
  }

  protected readonly savingSelfUpdate = signal(false);

  protected async saveSelfUpdate(): Promise<void> {
    const id = this.editingTicketId();
    if (!id || this.savingSelfUpdate()) return;
    const existing = this.scorecard.tickets().find((t) => t.id === id);
    if (!existing) return;

    const opStatus = this.editOpStatus().trim();
    const statusPatch = opStatus
      ? applyMasterStatusToTicketPatch(masterStatuses(), opStatus)
      : null;
    const nextStatus = statusPatch ? statusPatch.workflowStatus : this.editWorkflowStatus();
    const isClosed = statusPatch
      ? statusPatch.isClosed
      : nextStatus === 'Done'
        ? true
        : existing.closed && this.isMine()
          ? true
          : false;
    const mrLink = this.editMrLink().trim();
    const pocResult = this.editPocResult().trim();
    const bugCause = this.editBugCause().trim();
    const nextPriority = this.editPriority().trim();
    const next: Ticket = {
      ...existing,
      workflowStatus: nextStatus,
      opStatus: statusPatch?.opStatus ?? (opStatus || existing.opStatus),
      priority: !this.isMine() && nextPriority ? nextPriority : existing.priority,
      closed: isClosed,
      actualMd: Math.max(0, Number(this.editActualMd() ?? existing.actualMd)),
      mrLink: mrLink || undefined,
      pocResult: pocResult || undefined,
      bugCause: bugCause || undefined,
      isPaused: this.editIsPaused(),
      blocker: this.editIsPaused() ? true : existing.blocker,
      pausedDays: Math.max(0, Number(this.editPausedDays() ?? 0)),
      dodChecklist: {
        mrLinked: this.editMrAttached() || !!mrLink,
        unitTest: this.editUnitTestDone(),
        stagingVerified: existing.dodChecklist?.stagingVerified ?? false,
      },
      note: this.editNote().trim(),
    };

    this.savingSelfUpdate.set(true);
    const saved = await this.scorecard.saveTicket(next);
    this.savingSelfUpdate.set(false);
    if (!saved) return;
    if (this.useRemote()) {
      void this.loadRemoteTickets();
    }
    this.notice.success(`บันทึกการอัปเดตใบงาน ${id} เรียบร้อยแล้ว`);
    this.closeSelfUpdate();
  }

  /** The viewer is the ticket's assignee (or on their own "mine" page). */
  protected ownsTicket(assigneeId: string | null | undefined): boolean {
    return this.isMine() || (!!assigneeId && assigneeId === this.activePersonId());
  }

  /** อัปเดตงาน: the assignee, or an assigner (admin/manager/lead) who may set priority/Done for the team. */
  protected canUpdateTicket(assigneeId: string | null | undefined): boolean {
    return this.ownsTicket(assigneeId) || canEditBoardPlanning(this.role());
  }

  /** Assignee of the ticket open in the update dialog — the dispute shortcut is only for its owner. */
  protected readonly editingAssigneeId = computed(() => {
    const id = this.editingTicketId();
    return id ? (this.scorecard.tickets().find((t) => t.id === id)?.assigneeId ?? '') : '';
  });

  protected goToDispute(ticketId: string): void {
    void this.router.navigate(['/quality/disputes'], { queryParams: { ticketId } });
  }

  protected preview() {
    return scoreTicket(this.draft('PREVIEW'));
  }

  protected previewNotes(): string {
    return scorePartNotes(this.preview());
  }

  protected onSearch(value: string): void {
    if (value === this.query()) return;
    this.query.set(value);
    this.remotePage.set(1);
  }

  protected typeTone(label: string): BadgeTone {
    return toneForTicketType(label);
  }

  protected setChoice(field: 'track' | 'type' | 'size' | 'weekOffset' | 'variance' | 'blocker' | 'closed' | 'dodPassed' | 'inTimeBox' | 'childTicketsSized' | 'unplanned' | 'assigneeId', value: string): void {
    if (typeof value !== 'string') {
      return;
    }
    switch (field) {
      case 'track': {
        const parsed = parseWorkspaceTrackFilter(value);
        if (parsed !== 'All') {
          this.track.set(parsed as Track);
        }
        break;
      }
      case 'type':
        if (this.typeOptions.some((option) => option.value === value)) {
          this.type.set(value as TicketType);
        }
        break;
      case 'size':
        if (value === 'XS' || value === 'S' || value === 'M' || value === 'L' || value === 'XL') {
          this.size.set(value);
        }
        break;
      case 'weekOffset':
        this.weekOffset.set(value);
        break;
      case 'variance':
        if (value === 'NONE' || value === 'REQ' || value === 'BLK' || value === 'ENV' || value === 'LEG') {
          this.variance.set(value);
        }
        break;
      case 'blocker':
        this.blocker.set(value);
        break;
      case 'closed':
        this.closed.set(value);
        break;
      case 'dodPassed':
        this.dodPassed.set(value);
        break;
      case 'inTimeBox':
        this.inTimeBox.set(value);
        break;
      case 'childTicketsSized':
        this.childTicketsSized.set(value);
        break;
      case 'unplanned':
        this.unplanned.set(value);
        break;
      case 'assigneeId':
        this.assigneeId.set(value);
        break;
    }
  }

  protected setNumber(field: 'estimateMd' | 'actualMd' | 'reviewRounds' | 'reopenCount', raw: number): void {
    const next = Number.isFinite(raw) ? raw : 0;
    switch (field) {
      case 'estimateMd':
        this.estimateMd.set(next);
        break;
      case 'actualMd':
        this.actualMd.set(next);
        break;
      case 'reviewRounds':
        this.reviewRounds.set(next);
        break;
      case 'reopenCount':
        this.reopenCount.set(next);
        break;
    }
  }

  protected setClosedOnIso(iso: string): void {
    if (!iso) {
      this.closedOn.set(null);
      return;
    }
    const [y, m, d] = iso.split('-').map(Number);
    this.closedOn.set(y && m && d ? new Date(y, m - 1, d) : null);
  }

  protected onModule(value: string): void {
    this.moduleName.set(value ?? '');
  }

  protected alertTone(label: string): BadgeTone {
    return toneForAlertLabel(label);
  }

  protected markReference(args: { data?: object; row?: Element }): void {
    const data = args.data;
    const id = data && 'id' in data ? String(data.id) : '';
    if (!args.row) {
      return;
    }
    if (id === REFERENCE_BUG_ID || id === REFERENCE_SPIKE_ID) {
      args.row.classList.add('reference-row');
    }
    if (data && 'alertLabel' in data && data.alertLabel !== '—') {
      args.row.classList.add('alert-row');
    }
  }

  protected downloadSample(kind: 'csv' | 'json'): void {
    const link = document.createElement('a');
    link.href = kind === 'csv' ? '/samples/closed-tickets.csv' : '/samples/closed-tickets.json';
    link.download = kind === 'csv' ? 'closed-tickets.csv' : 'closed-tickets.json';
    link.click();
  }

  protected async onImport(event: { filesData?: { rawFile?: Blob | string; name?: string }[] }): Promise<void> {
    const item = event.filesData?.[0];
    const raw = item?.rawFile;
    if (!(raw instanceof Blob)) {
      return;
    }
    const name = item?.name ?? '';
    try {
      const text = await raw.text();
      const peopleIds = this.scorecard.people().map((person) => person.id);
      const tickets = name.toLowerCase().endsWith('.json')
        ? parseClosedTicketJson(text, peopleIds)
        : parseClosedTicketCsv(text, peopleIds);
      this.reportImport(this.scorecard.importTickets(tickets), 'นำเข้า');
    } catch (error) {
      this.message.set('');
      this.error.set(error instanceof Error ? error.message : 'นำเข้าไม่สำเร็จ');
    }
  }

  protected async syncMyProject(): Promise<void> {
    try {
      const result = await this.myProject.pullDetailed();
      await this.scorecard.reloadFromApi();
      const parts = [
        `ซิงก์ myProject แล้ว (+${result.sync?.added ?? 0} อัปเดต ${result.sync?.updated ?? 0})`,
      ];
      if (result.sync?.errors?.length) {
        parts.push(`มีข้อผิดพลาด ${result.sync.errors.length} รายการ`);
      }
      this.error.set('');
      this.message.set(parts.join(' · '));
    } catch (error) {
      this.message.set('');
      this.error.set(error instanceof Error ? error.message : 'ซิงก์ไม่สำเร็จ');
    }
  }

  protected setOpTypeChoice(value: string): void {
    const clean = (value ?? '').trim();
    this.opTypeChoice.set(clean);
    if (!clean) return;
    const hit = masterTypes().find(
      (t) => t.name.trim().toLowerCase() === clean.toLowerCase(),
    );
    if (hit) {
      this.type.set(hit.scoringCategory);
      if (hit.defaultTrack) {
        this.track.set(hit.defaultTrack);
      }
    }
  }

  protected add(): void {
    const moduleName = this.moduleName().trim();
    if (moduleName.length === 0) {
      this.addError.set('ใส่ชื่อโมดูล');
      return;
    }
    if (!this.scorecard.people().some((person) => person.id === this.assigneeId())) {
      this.addError.set('เลือกผู้รับผิดชอบ');
      return;
    }
    const week = Number(this.weekOffset());
    if (week !== 0 && week !== 1 && week !== 2) {
      this.addError.set('เลือกสัปดาห์ที่ต้องส่ง');
      return;
    }
    this.addError.set('');
    const ticket = this.scorecard.addTicket(this.draft('', moduleName, week));
    this.moduleName.set('');
    this.opTypeChoice.set('');
    this.priorityChoice.set('');
    this.error.set('');
    const hidden =
      (this.trackFilter() !== 'All' && normalizeTrack(this.trackFilter()) !== normalizeTrack(ticket.track)) ||
      (this.typeFilter() !== 'All' && this.typeFilter() !== ticket.type);
    const text = hidden ? `เพิ่ม ${ticket.id} แล้ว — เปลี่ยนตัวกรองเพื่อดูใบนี้` : `เพิ่ม ${ticket.id} แล้ว`;
    this.message.set(text);
    this.notice.success(text);
    this.closeAddTicketDialog();
  }

  private draft(id: string, moduleName = this.moduleName().trim() || 'Preview', week = Number(this.weekOffset())): Omit<Ticket, 'id'> & { id: string } {
    const isSpike = this.type() === 'Spike';
    const opTypeName = this.opTypeChoice().trim();
    const matchedOpType = opTypeName
      ? masterTypes().find((t) => t.name.trim().toLowerCase() === opTypeName.toLowerCase())
      : undefined;
    const priority = this.priorityChoice().trim();
    return {
      id,
      track: this.track(),
      type: this.type(),
      ...(opTypeName ? { opType: opTypeName } : {}),
      ...(matchedOpType?.opTypeId != null ? { opTypeId: matchedOpType.opTypeId } : {}),
      ...(priority ? { priority } : {}),
      module: moduleName,
      size: this.size(),
      estimateMd: this.estimateMd() ?? 0,
      actualMd: this.actualMd() ?? 0,
      weekOffset: week,
      reviewRounds: Math.round(this.reviewRounds() ?? 0),
      blocker: this.blocker() === 'yes',
      reopenCount: Math.round(this.reopenCount() ?? 0),
      varianceCode: this.variance(),
      closed: this.closed() === 'yes',
      dodPassed: this.dodPassed() === 'yes',
      inTimeBox: isSpike && this.inTimeBox() === 'yes',
      childTicketsSized: isSpike && this.childTicketsSized() === 'yes',
      unplanned: this.unplanned() === 'yes',
      assigneeId: this.assigneeId(),
      closedOn: this.closed() === 'yes' ? toIsoDate(this.closedOn()) : null,
      workingDaysLeft: null,
      note: '',
    };
  }

  private reportImport(result: { added: readonly string[]; skipped: readonly string[] }, action: string): void {
    const added = result.added.map((id) => this.describeImported(id)).join(', ');
    const skipped = result.skipped.length > 0 ? ` ข้ามใบที่มีอยู่แล้ว ${result.skipped.join(', ')}` : '';
    this.error.set('');
    const text =
      result.added.length > 0
        ? `${action} ${added} แล้ว คะแนนคำนวณจากสูตร ไม่ได้เขียนกลับ${skipped}`
        : `${action} ไม่มีใบใหม่${skipped}`;
    this.message.set(text);
    this.notice.success(text);
    this.closeAddTicketDialog();
  }

  private describeImported(id: string): string {
    const ticket = this.scorecard.tickets().find((item) => item.id === id);
    const total = ticket ? scoreTicket(ticket).total : null;
    return `${id} คะแนน ${total ?? 'ยังไม่ปิด'}`;
  }
}

function toIsoDate(value: Date | null): string | null {
  if (!value) {
    return null;
  }
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
