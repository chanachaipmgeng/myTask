import { WorkspaceFilter } from '../../core/workspace-filter';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { ClosedDataNoticeComponent } from '../../shared/ui/closed-data-notice/closed-data-notice';
import { ChangeDetectionStrategy, Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { DragEventArgs, SwimlaneSettingsModel } from '@syncfusion/ej2-kanban';
import { currentViewer, effectiveRole, openprojectWriteback } from '../../core/admin-settings';
import { canOpen } from '../../core/route-access';
import { buildDeliveryTimeline, toDeliveryTimelineModels } from '../../core/delivery-timeline';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import {
  AssigneeButtonComponent,
  ConfirmDialogComponent,
  FilterChipOption,
  FilterChipsComponent,
  FormFieldComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  badgeToneClass,
  resolveBadgeTone,
  sizeToneMap,
  trackToneMap,
} from '../../shared/ui';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../shared/sf/sf-datepicker/sf-datepicker';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfKanbanComponent } from '../../shared/sf/sf-kanban/sf-kanban';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfMultiSelectComponent } from '../../shared/sf/sf-multiselect/sf-multiselect';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { SfTimelineComponent } from '../../shared/sf/sf-timeline/sf-timeline';
import {
  BUG_CAUSES,
  BugCause,
  DISCIPLINES,
  Discipline,
  POC_RESULTS,
  PocResult,
  STORY_POINTS,
  StoryPoint,
  Ticket,
  WORK_CATEGORIES,
  WORKFLOW_STATUSES,
  WorkCategory,
  WorkflowStatus,
  normalizeTrack,
} from '../../core/models';
import {
  CATEGORY_LABELS,
  DISCIPLINE_LABELS,
  canEditBoardPlanning,
  canMoveWorkflowByRole,
  editWorkflow,
  isBugCategory,
  isWorkflowStatus,
  moveOnMyProjectMessage,
  moveWorkflow,
  pipelineReport,
  statusFollowsMyProject,
  todayInBangkok,
  workflowStatusOf,
} from '../../core/workflow';
import { attentionOrder, resolveProjectKey, resolveProjectLabel } from '../../core/work-views';
import { ACCESS_LABEL_TH } from '../../../../shared/domain/access-from-roles';
import { interruptedByLabel } from '../../../../shared/domain/interrupts';
import { PROJECT_STAGE_COLUMNS, WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import {
  countTicketBrowseStatuses,
  ticketMatchesBrowseStatus,
  viewerTeamId,
} from '../../core/ticket-browse';
import { closedCountLabel, splitDoneByWindow } from '../../../../shared/domain/closed-window';
import { ticketAssigneeLabel } from '../../../../shared/domain/ticket-counts';
import { workHubBrowsedTickets, workHubPeopleTickets } from './work-browse';
import { currentSession } from '../../core/session';
import { formatDateOnly, TicketBrowseBarComponent } from '../../shared/ui';
import { WorkHubFilter } from './work-hub-filter';

type SwimlaneMode = 'none' | 'assignee' | 'track' | 'project';

/** เพดานการ์ดต่อคอลัมน์ (กัน DOM ค้าง — AGENTS.md: Kanban ≤ 50 cards/column) */
const MAX_CARDS_PER_COLUMN = 50;

@Component({
  selector: 'app-work-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    ClosedDataNoticeComponent,
    SfButtonComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    FormFieldComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    SfCheckboxComponent,
    SfDatePickerComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfKanbanComponent,
    SfMessageComponent,
    SfMultiSelectComponent,
    SfTextBoxComponent,
    SfTimelineComponent,
    StatusBadgeComponent,
    TicketBrowseBarComponent,
  ],
  templateUrl: './work-board.html',
})
export class WorkBoard {
  protected readonly Math = Math;
  protected readonly formatDateOnly = formatDateOnly;
  protected statusLabel(ticket: Ticket): string {
    const status = workflowStatusOf(ticket);
    return WORKFLOW_STATUS_LABEL_TH[status] ?? status;
  }
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly hub = inject(WorkHubFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly theme = inject(ThemeService);
  private readonly boardRevision = signal(0);

  protected sizeBadgeClass(size: string): string {
    return badgeToneClass(resolveBadgeTone(size, sizeToneMap, 'info'));
  }

  protected trackBadgeClass(track: string): string {
    return badgeToneClass(resolveBadgeTone(track, trackToneMap, 'primary'));
  }

  protected trackShortLabel(track: string | undefined): string {
    return normalizeTrack(track);
  }

  @ViewChild('blockDialog') private blockDialog?: ConfirmDialogComponent;
  @ViewChild('editDialog') private editDialog?: SfDialogComponent;
  @ViewChild('mdShiftDialog') private mdShiftDialog?: ConfirmDialogComponent;
  @ViewChild('moveConfirmDialog') private moveConfirmDialog?: ConfirmDialogComponent;

  /** Move of a myProject ticket waiting for the user's confirmation (status writeback). */
  protected readonly pendingMove = signal<{
    ticketId: string;
    title: string;
    from: WorkflowStatus;
    target: WorkflowStatus;
  } | null>(null);
  protected readonly pendingMoveMessage = computed(() => {
    const p = this.pendingMove();
    if (!p) return '';
    return `${p.ticketId} “${p.title}” · ${this.stageLabel(p.from)} → ${this.stageLabel(p.target)} — สถานะใบงานจริงบน myProject จะเปลี่ยนตามด้วย`;
  });

  private stageLabel(status: WorkflowStatus): string {
    return PROJECT_STAGE_COLUMNS.find((column) => column.status === status)?.label ?? status;
  }

  // MD-DIRECT Auto-Shift Dialog State
  protected readonly pendingMdTicket = signal<Ticket | null>(null);
  protected readonly conflictingWipTickets = signal<Ticket[]>([]);
  protected readonly mdShiftDays = signal<number>(1);
  private mdShiftDecided = false;
  protected readonly mdShiftMessage = computed(
    () =>
      `ต้องการพักงานเดิมและเลื่อนวันส่งออกไป +${this.mdShiftDays()} วันทำการตามขนาดงานด่วน (ข้ามวันหยุดและวันลาของผู้รับ) หรือไม่? ${this.scorecard.describeMdShift(this.conflictingWipTickets(), this.mdShiftDays())}`,
  );
  protected readonly mdShiftConfirmLabel = computed(
    () => `ยืนยันพักงานและเลื่อนวันส่ง (+${this.mdShiftDays()} วัน)`,
  );

  protected readonly role = effectiveRole;
  protected readonly canEditPlanning = computed(() => canEditBoardPlanning(this.role()));
  protected readonly roleBanner = computed(() =>
    this.role() === 'executive'
      ? `${ACCESS_LABEL_TH.executive}: ดูได้อย่างเดียว ย้ายสถานะหรือแก้ฟิลด์ไม่ได้`
      : openprojectWriteback()
        ? this.roleRule()
        : `${this.roleRule()} · ใบของ myProject (OP-) ตอนนี้ต้องย้ายสถานะใน myProject`,
  );
  private readonly roleRule = computed(() =>
    this.canEditPlanning()
      ? `${ACCESS_LABEL_TH[this.role()]}: ลากการ์ดได้ทุกสถานะ (รวมปิดงาน) และแก้ไขฟิลด์วางแผน/ส่งมอบได้ครบ`
      : `${ACCESS_LABEL_TH[this.role()]}: ลากสถานะทำงานได้ถึงพร้อมตรวจ QA / กำลังตรวจ QA และบันทึกได้เฉพาะลิงก์ MR / ผล PoC / สาเหตุบั๊ก (การปิดงานและการตั้งแต้มขนาด/วันส่งครั้งแรกเป็นสิทธิ์ของหัวหน้าทีมหรือผู้ดูแลระบบ)`,
  );

  protected readonly fields = { text: 'text', value: 'value' };
  protected readonly isMine = computed(() => this.hub.scope() === 'mine');
  /** /work/handoff is lead-only; hide the shortcut rather than let the guard bounce the click. */
  protected readonly canOpenHandoff = computed(() => canOpen('/work/handoff'));
  protected readonly swimlaneOptions = computed(() => {
    const options = [
      { text: 'ไม่จัดกลุ่มแถว', value: 'none' },
      { text: 'แยกตามผู้รับผิดชอบ', value: 'assignee' },
      { text: 'แยกตามสายงาน', value: 'track' },
      { text: 'แยกตามโปรเจกต์', value: 'project' },
    ];
    return this.isMine() ? options.filter((option) => option.value !== 'assignee') : options;
  });
  protected readonly swimlaneMode = signal<SwimlaneMode>('none');
  protected readonly swimlaneSettings = computed<SwimlaneSettingsModel>(() => {
    const mode = this.isMine() && this.swimlaneMode() === 'assignee' ? 'none' : this.swimlaneMode();
    if (mode === 'assignee') {
      return { keyField: 'assigneeKey', textField: 'assigneeLabel', showItemCount: true };
    }
    if (mode === 'track') {
      return { keyField: 'trackKey', textField: 'trackLabel', showItemCount: true };
    }
    if (mode === 'project') {
      return { keyField: 'projectKey', textField: 'projectLabel', showItemCount: true };
    }
    return {};
  });

  /** WIP limit สอดคล้อง MD-DIRECT — จำกัดการ์ดต่อคอลัมน์เฉพาะมุมมองคนเดียวเพื่อไม่ขึ้นเตือนแดงเกินจริงทั้งทีม */
  protected readonly columns = computed(() => {
    const singlePersonScope =
      this.isMine() || this.browse.peopleScope() === 'mine' || this.browse.personIds().length === 1;
    const totals = this.columnTotals();
    const chip = this.browse.status();
    const showDone = chip === 'done' || chip === 'all';
    const candidates = WORKFLOW_STATUSES.filter((status) => status !== 'Done' || showDone);
    // Keep core workflow columns visible even when count === 0 so small teams / Leads always have drop targets.
    const visibleColumns = candidates.filter((status) => status !== 'Reopened' || (totals.get(status) ?? 0) > 0);
    return visibleColumns.map((status) => {
      const label = PROJECT_STAGE_COLUMNS.find((column) => column.status === status)?.label ?? status;
      const total = status === 'Done' ? this.statusCounts().done : (totals.get(status) ?? 0);
      const capped = (totals.get(status) ?? 0) > MAX_CARDS_PER_COLUMN;
      return {
        // Render clean count in headerText to avoid Syncfusion's hyphenated "- N ใบงาน" suffix.
        headerText: capped
          ? `${label} · ${MAX_CARDS_PER_COLUMN}/${total.toLocaleString('th-TH')}`
          : `${label} (${total.toLocaleString('th-TH')})`,
        keyField: status,
        showItemCount: false,
        showAddButton: false,
        ...(singlePersonScope && (status === 'In Progress' || status === 'Code Review') ? { maxCount: 3 } : {}),
      };
    });
  });

  /** ยอดใบจริงต่อคอลัมน์ก่อนตัด — ใช้ทั้งหัวคอลัมน์และข้อความแจ้งเตือน */
  private readonly columnTotals = computed(() => {
    const totals = new Map<string, number>();
    for (const ticket of this.visibleTickets()) {
      const status = workflowStatusOf(ticket);
      totals.set(status, (totals.get(status) ?? 0) + 1);
    }
    return totals;
  });
  protected readonly cardSettings = { headerField: 'id', contentField: 'summary' };
  protected readonly disciplineOptions = [
    { text: 'ยังไม่เลือก', value: '' },
    ...DISCIPLINES.map((value) => ({ text: DISCIPLINE_LABELS[value], value })),
  ];
  protected readonly categoryOptions = [
    { text: 'ยังไม่เลือก', value: '' },
    ...WORK_CATEGORIES.map((value) => ({ text: CATEGORY_LABELS[value], value })),
  ];
  protected readonly storyOptions = [
    { text: 'ยังไม่เลือก', value: '' },
    ...STORY_POINTS.map((value) => ({ text: String(value), value: String(value) })),
  ];
  protected readonly pocOptions = [
    { text: 'ยังไม่เลือก', value: '' },
    ...POC_RESULTS.map((value) => ({ text: value, value })),
  ];
  protected readonly causeOptions = [
    { text: 'ยังไม่เลือก', value: '' },
    ...BUG_CAUSES.map((value) => ({ text: value, value })),
  ];

  protected readonly selectedId = signal<string | null>(null);
  protected readonly editDialogTab = signal<'general' | 'timeline' | 'mandate'>('general');
  protected readonly editTabOptions = computed((): FilterChipOption[] => [
    { id: 'general', label: 'ข้อมูลงานและส่งมอบ' },
    { id: 'timeline', label: 'เส้นเหตุการณ์', count: this.deliveryTimeline().length },
    { id: 'mandate', label: this.isMdDirect() ? 'งานด่วนผู้บริหาร · เปิดอยู่' : 'งานด่วนผู้บริหาร' },
  ]);

  protected setEditDialogTab(id: string): void {
    if (id === 'general' || id === 'timeline' || id === 'mandate') {
      this.editDialogTab.set(id);
    }
  }
  protected readonly blockMessage = signal('');
  /** The card whose missing fields stopped the move; null when the reason is not about fields. */
  protected readonly blockedTicketId = signal<string | null>(null);

  protected readonly discipline = signal<string>('');
  protected readonly workCategory = signal<string>('');
  protected readonly storyValue = signal('');
  protected readonly due = signal<Date | null>(null);
  protected readonly dueLocked = signal(false);
  protected readonly mrLink = signal('');
  protected readonly pocResult = signal<string>('');
  protected readonly bugCause = signal<string>('');

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  /** Closed tickets of this year from the server; the app's own list holds only part of them. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly hubOptions = computed(() => this.hub.filterOptions(this.scorecard.people()));

  private readonly peopleTickets = computed(() =>
    workHubPeopleTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));

  protected readonly visibleTickets = computed(() =>
    workHubBrowsedTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  protected readonly cards = computed(() => {
    this.boardRevision();
    const names = new Map(this.scorecard.people().map((person) => [person.id, person.nickname]));
    // เพื่อป้องกัน DOM Freeze เมื่อมีใบงานจำนวนมหาศาล (เช่น 14,000+ ใบใน Backlog)
    // เราจัดกลุ่มและจำกัดจำนวนการ์ดไม่เกิน 50 ใบต่อคอลัมน์บน Kanban board โดยเรียงตามลำดับความสำคัญ
    const countsByStatus = new Map<string, number>();

    const filteredList = attentionOrder(this.visibleTickets()).filter((ticket) => {
      const status = workflowStatusOf(ticket);
      const count = countsByStatus.get(status) ?? 0;
      if (count >= MAX_CARDS_PER_COLUMN) {
        return false;
      }
      countsByStatus.set(status, count + 1);
      return true;
    });

    return filteredList.map((ticket) => {
      const assigneeLabel = ticketAssigneeLabel(ticket.assigneeId, names);
      const trackLabel =
        ticket.track === 'RD' || ticket.track === 'RND'
          ? 'R&D'
          : ticket.track === 'Implement' || ticket.track === 'IMP'
            ? 'Implement'
            : ticket.track;
      const projectLabel = resolveProjectLabel(ticket);
      const projectKey = resolveProjectKey(ticket) || '__none__';
      return {
        id: ticket.id,
        status: workflowStatusOf(ticket),
        title: ticket.title?.trim() || ticket.module,
        module: ticket.module,
        size: ticket.size,
        track: ticket.track,
        trackKey: ticket.track,
        trackLabel,
        projectKey,
        projectLabel,
        assigneeKey: ticket.assigneeId || 'unassigned',
        assigneeLabel,
        storyPoints: ticket.storyPoints ?? null,
        estimateMd: ticket.estimateMd > 0 ? ticket.estimateMd : null,
        dueLabel: formatDateOnly(ticket.dueOn ?? ticket.firstDueOn),
        hasMr: Boolean(ticket.mrLink?.trim()),
        reopenCount: ticket.reopenCount,
        isMdDirect: Boolean(ticket.isMdDirect),
        isPaused: Boolean(ticket.isPaused),
        pausedReason: ticket.pausedReason,
        pausedByTicketId: ticket.pausedByTicketId ?? null,
        interruptedByLabel: interruptedByLabel(ticket),
        summary: [
          projectLabel,
          assigneeLabel,
          ticket.storyPoints ? `${ticket.storyPoints} pts` : ticket.estimateMd > 0 ? `${ticket.estimateMd} MD` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    });
  });

  /** แจ้งเตือนชัดเจนเมื่อมีคอลัมน์เกิน 50 การ์ด เพื่อไม่ให้เข้าใจผิดว่าข้อมูลหาย */
  protected readonly cappedColumnsHint = computed<string | null>(() => {
    const totals = this.columnTotals();
    const capped: string[] = [];
    for (const status of WORKFLOW_STATUSES) {
      const count = totals.get(status) ?? 0;
      if (count > MAX_CARDS_PER_COLUMN) {
        const label = PROJECT_STAGE_COLUMNS.find((col) => col.status === status)?.label ?? status;
        capped.push(`${label} ${count}`);
      }
    }
    if (capped.length === 0) return null;
    return `แสดง ${MAX_CARDS_PER_COLUMN} การ์ดที่ใกล้วันส่งที่สุดต่อคอลัมน์ (${capped.join(', ')}) ใบค้างนานอยู่ท้าย — ดูครบที่แท็บ“รายการใบงาน”`;
  });

  // Velocity / on-time / first-pass are team KPIs over every status in the people scope: the board opens
  // on the「เปิด」chip, so computing them from the visible cards always read「ยังไม่มีใบ Done」.
  protected readonly report = computed(() => pipelineReport(this.peopleTickets(), this.scorecard.people()));

  protected readonly velocityTotal = computed(() =>
    this.report().velocity.reduce((sum, row) => sum + row.points, 0),
  );

  /**
   * Velocity แบบ pts ใช้ได้เฉพาะเมื่อมีใบ Done ที่กรอก Story Points — ข้อมูล OpenProject จริงไม่มีฟิลด์นี้
   * จึงแสดงเป็น Estimate MD ของใบที่ปิดแทน แทนการโชว์「0 pts」ที่ดูเหมือนทีมไม่ได้ปิดงานเลย
   */
  protected readonly velocityLabel = computed(() => {
    const report = this.report();
    if (report.doneTotal === 0) return 'ยังไม่มีใบที่ปิดแล้ว';
    if (report.donePointed > 0) return `${this.velocityTotal()} pts`;
    const md = report.velocity.reduce((sum, row) => sum + row.md, 0);
    return `ปิด ${report.doneTotal} ใบ · ${Math.round(md * 10) / 10} MD`;
  });

  protected readonly velocityNote = computed(() => {
    const report = this.report();
    if (report.doneTotal === 0) return '';
    if (report.donePointed === 0) return 'ยังไม่มีใบที่ปิดแล้วและกรอกแต้มขนาด จึงนับเป็นประมาณการ MD';
    if (report.donePointed < report.doneTotal) {
      return `กรอกแต้มขนาด ${report.donePointed} จาก ${report.doneTotal} ใบที่ปิดแล้ว`;
    }
    return '';
  });

  /** คอลัมน์ Done ว่างในตัวกรองสัปดาห์ แต่ยังมีใบปิดนอกช่วง — อธิบายให้ไม่ดูเหมือนงานหาย */
  protected readonly doneOutsideFilterHint = computed(() => {
    const doneOnBoard = this.cards().filter((card) => card.status === 'Done').length;
    if (doneOnBoard > 0) {
      return '';
    }
    const chip = this.browse.status();
    if (chip === 'done' || chip === 'all') {
      return '';
    }
    const done = this.peopleTickets().filter((ticket) => ticketMatchesBrowseStatus(ticket, 'done'));
    if (done.length === 0) {
      return '';
    }
    // The window is stated only for what was really closed inside it (locally created tickets stay loaded for good).
    return `เสร็จแล้ว ${closedCountLabel(splitDoneByWindow(done, todayInBangkok()))} — กดชิป“เสร็จ”เพื่อดู`;
  });

  protected readonly boardNotice = computed(() => {
    const parts = [this.doneOutsideFilterHint(), this.cappedColumnsHint()].filter((part) => !!part);
    return parts.length ? parts.join(' · ') : null;
  });

  protected readonly boardWeekNote = computed(() => {
    const offset = this.hub.weekOffset();
    const due = this.hub.dueBucket();
    if (offset === 0 && due === 'all') {
      return 'บอร์ดแสดงงานทุกสัปดาห์ · สัปดาห์และถังวันใช้กรองเฉพาะหน้ารายการใบงาน';
    }
    const week = offset === 0 ? 'สัปดาห์นี้' : offset < 0 ? `ย้อน ${Math.abs(offset)} สัปดาห์` : `ถัดไป ${offset} สัปดาห์`;
    return `บอร์ดยังแสดงงานทุกสัปดาห์ · ตัวกรอง${week}บนหน้ารายการใช้กับรายการเท่านั้น`;
  });

  protected readonly categoryHint = computed(() =>
    this.report()
      .categories.slice(0, 3)
      .map((row) => `${row.label} ${row.pct}%`)
      .join(' · '),
  );

  protected readonly selected = computed(
    () => this.scorecard.tickets().find((ticket) => ticket.id === this.selectedId()) ?? null,
  );

  /** เส้นเหตุการณ์ส่งมอบใน Dialog แก้การ์ด */
  protected readonly deliveryTimeline = computed(() => {
    const ticket = this.selected();
    if (!ticket) {
      return [];
    }
    return buildDeliveryTimeline(ticket, this.scorecard.stageLogs());
  });
  protected readonly deliveryTimelineItems = computed(() =>
    toDeliveryTimelineModels(this.deliveryTimeline()),
  );

  private lastFilledId: string | null = null;

  constructor() {
    effect(() => {
      const id = this.selectedId();
      const ticket = this.selected();
      if (id !== this.lastFilledId) {
        this.lastFilledId = id;
        this.fillForm(ticket);
      }
    });
  }

  protected setSwimlane(val: string): void {
    if (val === 'assignee' && this.isMine()) {
      this.swimlaneMode.set('none');
      return;
    }
    if (val === 'none' || val === 'assignee' || val === 'track' || val === 'project') {
      this.swimlaneMode.set(val);
    }
  }

  protected openTicket360(id: string): void {
    if (!id) return;
    this.editDialog?.close();
    setTimeout(() => this.ticketDetail.open(id), 80);
  }

  protected onCardClick(args: { data?: Record<string, any> }): void {
    const id = args.data?.['id'];
    if (typeof id === 'string' && id) {
      if (!this.scorecard.tickets().some((ticket) => ticket.id === id)) {
        // An older closed ticket from the server list: read it in the drawer, nothing to edit here.
        this.ticketDetail.open(id);
        return;
      }
      this.selectedId.set(id);
      this.editDialogTab.set('general');
      this.editDialog?.open();
    }
  }

  protected closeEditDialog(): void {
    this.editDialog?.close();
  }

  protected onEditDialogClosed(): void {
    this.selectedId.set(null);
  }

  protected onDialogOpen(args: { cancel?: boolean }): void {
    args.cancel = true;
  }

  protected onDragStop(args: DragEventArgs): void {
    const dragged = args.data?.[0];
    const id = typeof dragged?.['id'] === 'string' ? dragged['id'] : '';
    const target = typeof dragged?.['status'] === 'string' ? dragged['status'] : '';
    const current = this.scorecard.tickets().find((ticket) => ticket.id === id);
    if (!current || !isWorkflowStatus(target)) {
      args.cancel = true;
      if (id && !current) this.notice.warning(`${id} ปิดแล้วและเป็นใบย้อนหลัง ย้ายจากบอร์ดไม่ได้ — เปิดใบงานเพื่อดูรายละเอียด`);
      this.boardRevision.update((value) => value + 1);
      return;
    }
    const from = workflowStatusOf(current);
    if (target === from) {
      return;
    }
    const roleCheck = canMoveWorkflowByRole(this.role(), from, target);
    if (!roleCheck.ok) {
      args.cancel = true;
      this.blockMessage.set(roleCheck.message);
      this.blockedTicketId.set(null);
      this.boardRevision.update((value) => value + 1);
      this.blockDialog?.open();
      return;
    }
    if (statusFollowsMyProject(current) && !openprojectWriteback()) {
      args.cancel = true;
      this.blockMessage.set(moveOnMyProjectMessage(current.id));
      this.blockedTicketId.set(null);
      this.boardRevision.update((value) => value + 1);
      this.blockDialog?.open();
      return;
    }
    const result = moveWorkflow(current, target, todayInBangkok());
    if (!result.ok) {
      args.cancel = true;
      this.blockMessage.set(result.message);
      this.blockedTicketId.set(current.id);
      this.boardRevision.update((value) => value + 1);
      this.blockDialog?.open();
      return;
    }
    if (statusFollowsMyProject(current)) {
      // A myProject ticket: the move also changes the real ticket on myProject, so ask first.
      // The card goes back until the user confirms (a wrong card picked up by mistake changes nothing).
      args.cancel = true;
      this.boardRevision.update((value) => value + 1);
      this.pendingMove.set({ ticketId: current.id, title: current.title?.trim() || current.module, from, target });
      this.moveConfirmDialog?.open();
      return;
    }
    void this.applyMove(current, result.ticket, target);
  }

  protected openBlockedTicket(): void {
    const id = this.blockedTicketId();
    if (id) this.ticketDetail.open(id);
  }

  /** Confirmed move of a myProject ticket: checks again against the latest ticket, then moves it. */
  protected confirmPendingMove(): void {
    const pending = this.pendingMove();
    this.pendingMove.set(null);
    if (!pending) return;
    const latest = this.scorecard.tickets().find((ticket) => ticket.id === pending.ticketId);
    if (!latest || workflowStatusOf(latest) !== pending.from) {
      this.notice.warning(`${pending.ticketId} เปลี่ยนไปแล้วระหว่างรอยืนยัน — ลองลากใหม่อีกครั้ง`);
      return;
    }
    const result = moveWorkflow(latest, pending.target, todayInBangkok());
    if (!result.ok) {
      this.blockMessage.set(result.message);
      this.blockedTicketId.set(latest.id);
      this.blockDialog?.open();
      return;
    }
    void this.applyMove(latest, result.ticket, pending.target);
  }

  protected cancelPendingMove(): void {
    const pending = this.pendingMove();
    this.pendingMove.set(null);
    if (pending) {
      this.notice.info(`ยกเลิกการย้าย ${pending.ticketId} — ไม่มีอะไรเปลี่ยน`);
    }
  }

  private async applyMove(current: Ticket, moved: Ticket, target: WorkflowStatus): Promise<void> {
    this.selectedId.set(moved.id);
    if (!(await this.scorecard.saveTicket(moved))) return;
    const bounced = moved.reopenCount > current.reopenCount;
    if (bounced) {
      this.notice.warning(`ตีกลับ ${moved.id} แล้ว Reopen Count เป็น ${moved.reopenCount}`);
    } else if (target === 'Done' && !(moved.actualMd > 0)) {
      // Closing without actual MD leaves the accuracy score empty for this ticket.
      this.notice.warning(
        `ปิด ${moved.id} แล้ว แต่ยังไม่มีเวลาใช้จริง — เปิดใบงานแล้วกด“ลงเวลา”ให้ครบ คะแนนความแม่นจึงจะคิดได้`,
      );
    } else if (target === 'In Progress' && !(moved.estimateMd > 0)) {
      this.notice.warning(`ย้าย ${moved.id} แล้ว แต่ยังไม่มี Estimate (MD) — เปิดใบงานแล้วเติม เพื่อให้คิดภาระงานและความแม่นได้`);
    } else {
      this.notice.success(`ย้าย ${moved.id} ไป「${this.stageLabel(target)}」แล้ว`);
    }

    // Active WIP Detection for MD-DIRECT ticket entering In Progress
    if (moved.isMdDirect && target === 'In Progress' && moved.assigneeId) {
      const activeWips = this.scorecard
        .tickets()
        .filter(
          (t) =>
            t.id !== moved.id &&
            t.assigneeId === moved.assigneeId &&
            !t.closed &&
            !t.isPaused &&
            (workflowStatusOf(t) === 'In Progress' || workflowStatusOf(t) === 'Reopened'),
        );

      if (activeWips.length > 0) {
        this.pendingMdTicket.set(moved);
        this.conflictingWipTickets.set(activeWips);
        const shiftDays = Math.max(1, Math.ceil(moved.estimateMd || 1));
        this.mdShiftDays.set(shiftDays);
        this.mdShiftDecided = false;
        this.mdShiftDialog?.open();
      }
    }
  }

  protected confirmMdShift(): void {
    if (this.mdShiftDecided) return;
    this.mdShiftDecided = true;
    const mdTicket = this.pendingMdTicket();
    const wips = this.conflictingWipTickets();
    const days = this.mdShiftDays();

    if (mdTicket && wips.length > 0) {
      const targetIds = wips.map((t) => t.id);
      void this.scorecard.applyMdMandateShift(mdTicket.id, targetIds, days).then((ok) => {
        if (ok) {
          this.notice.success(`พักงานเดิม ${wips.length} ใบ และเลื่อนวันส่งออกไป +${days} วันทำงานเรียบร้อยแล้ว`);
        }
      });
    }
    this.pendingMdTicket.set(null);
    this.conflictingWipTickets.set([]);
  }

  protected skipMdShift(): void {
    if (this.mdShiftDecided) return;
    this.mdShiftDecided = true;
    this.pendingMdTicket.set(null);
    this.conflictingWipTickets.set([]);
    this.notice.info('ดำเนินการต่อแบบทำคู่ขนาน (ไม่พักงานเดิม)');
  }

  protected resumePaused(ticketId: string): void {
    void this.scorecard.resumePausedTicket(ticketId).then((ok) => {
      if (ok) {
        this.notice.success(`ปลดพักงาน ${ticketId} และนำกลับเข้าสู่สถานะดำเนินงานเรียบร้อย`);
      }
    });
  }

  protected setDiscipline(val: string): void {
    this.discipline.set(val ?? '');
  }

  protected setCategory(val: string): void {
    const next = val ?? '';
    this.workCategory.set(next);
    if (next !== 'R&D-PoC') {
      this.pocResult.set('');
    }
    if (!isBugCategory(next)) {
      this.bugCause.set('');
    }
  }

  protected setStory(val: string): void {
    this.storyValue.set(val ?? '');
  }

  protected setDueIso(iso: string): void {
    if (!this.dueLocked()) {
      this.due.set(toDate(iso));
    }
  }

  protected setMr(val: string): void {
    this.mrLink.set(val ?? '');
  }

  protected setPoc(val: string): void {
    this.pocResult.set(val ?? '');
  }

  protected setCause(val: string): void {
    this.bugCause.set(val ?? '');
  }

  protected readonly savingFields = signal(false);

  protected async saveFields(): Promise<void> {
    const ticket = this.selected();
    if (!ticket || this.savingFields()) {
      return;
    }
    const allowPlanning = this.canEditPlanning();
    const parsed = this.storyValue() === '' ? null : Number(this.storyValue());
    const result = editWorkflow(ticket, {
      discipline: allowPlanning ? this.discipline() : (ticket.discipline ?? ''),
      workCategory: allowPlanning ? this.workCategory() : (ticket.workCategory ?? ''),
      storyPoints: allowPlanning ? (parsed as StoryPoint | null) : (ticket.storyPoints ?? null),
      firstDueOn:
        !allowPlanning || this.dueLocked() ? (ticket.firstDueOn ?? null) : toIsoDate(this.due()),
      mrLink: this.mrLink(),
      pocResult: this.pocResult(),
      bugCause: this.bugCause(),
    });
    if (!result.ok) {
      this.blockMessage.set(result.message);
      this.blockedTicketId.set(null);
      this.blockDialog?.open();
      return;
    }
    const finalTicket: Ticket = {
      ...result.ticket,
      isMdDirect: this.canEditPlanning() ? this.isMdDirect() : result.ticket.isMdDirect,
    };
    this.savingFields.set(true);
    const saved = await this.scorecard.saveTicket(finalTicket);
    this.savingFields.set(false);
    if (!saved) return;

    // If MD-DIRECT is checked and targets selected, execute auto-shift
    const shiftTargets = this.selectedShiftTargetIds();
    if (finalTicket.isMdDirect && shiftTargets.length > 0) {
      const shiftDays = Math.max(1, Math.ceil(finalTicket.estimateMd || 1));
      void this.scorecard.applyMdMandateShift(finalTicket.id, shiftTargets, shiftDays).then((ok) => {
        if (ok) {
          this.notice.success(`สั่ง Auto-Shift และพักงานเดิม ${shiftTargets.length} ใบ (+${shiftDays} วัน) เรียบร้อย`);
        }
      });
    }

    this.editDialog?.close();
    this.notice.success(`บันทึกฟิลด์ ${ticket.id} แล้ว`);
  }

  protected bugCategory(): boolean {
    return isBugCategory(this.workCategory());
  }

  protected readonly isMdDirect = signal<boolean>(false);
  protected readonly selectedShiftTargetIds = signal<string[]>([]);
  protected readonly assigneeWipOptions = computed(() => {
    const ticket = this.selected();
    if (!ticket || !ticket.assigneeId) return [];
    return this.scorecard
      .tickets()
      .filter(
        (t) =>
          t.id !== ticket.id &&
          t.assigneeId === ticket.assigneeId &&
          !t.closed &&
          !t.isPaused &&
          (workflowStatusOf(t) === 'In Progress' || workflowStatusOf(t) === 'Reopened'),
      )
      .map((t) => ({
        id: t.id,
        text: `${t.id} · ${t.title || t.module} (ส่งเดิม: ${t.firstDueOn || '—'})`,
      }));
  });

  protected onMdDirectToggle(checked: boolean): void {
    this.isMdDirect.set(checked);
    if (checked) {
      // Pre-select all WIPs for auto-shift convenience
      const allIds = this.assigneeWipOptions().map((o) => o.id);
      this.selectedShiftTargetIds.set(allIds);
    } else {
      this.selectedShiftTargetIds.set([]);
    }
  }

  private fillForm(ticket: ReturnType<WorkBoard['selected']>): void {
    this.discipline.set(ticket?.discipline ?? '');
    this.workCategory.set(ticket?.workCategory ?? '');
    this.storyValue.set(ticket?.storyPoints ? String(ticket.storyPoints) : '');
    this.dueLocked.set(Boolean(ticket?.firstDueOn));
    this.due.set(toDate(ticket?.firstDueOn));
    this.mrLink.set(ticket?.mrLink ?? '');
    this.pocResult.set(ticket?.pocResult ?? '');
    this.bugCause.set(ticket?.bugCause ?? '');
    this.isMdDirect.set(Boolean(ticket?.isMdDirect));
    this.selectedShiftTargetIds.set([]);
  }
}

function toDate(iso: string | null | undefined): Date | null {
  if (!iso) {
    return null;
  }
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) {
    return null;
  }
  return new Date(year, month - 1, day);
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
