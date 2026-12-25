import { ChangeDetectionStrategy, Component, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { canAssignWork, currentViewer, effectiveRole, weeklyQuotas } from '../../core/admin-settings';
import { ApiClient, AssigneeRecommendation } from '../../core/api-client';
import { planNewWork, QueuePlan } from '../../core/capacity';
import { normalizeTrack } from '../../core/models';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { browseAssigneeIds, browseTeamClashes, viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { workflowStatusOf } from '../../core/workflow';
import { takesProgrammer, waitsForProgrammer } from '../../../../shared/domain/ticket-owner';
import { sizeDisplayLabel } from '../../../../shared/domain/size-suggest';
import {
  ConfirmDialogComponent,
  FilterChipOption,
  FilterChipsComponent,
  PageHeadComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  WorkspaceAsidebarComponent,
} from '../../shared/ui';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-queue',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    FilterChipsComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    ConfirmDialogComponent,
    WorkspaceAsidebarComponent,
    SfGridComponent,
    SfMessageComponent,
  ],
  templateUrl: './queue.html',
  styleUrl: './queue.scss',
})
export class QueuePage {
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly api = inject(ApiClient, { optional: true });

  @ViewChild('writebackConfirm') private writebackConfirm?: ConfirmDialogComponent;

  protected readonly canAssign = canAssignWork;
  protected readonly sizeLabel = sizeDisplayLabel;
  protected readonly capacityColumns: SfGridColumn[] = [
    { field: 'personLabel', headerText: 'พนักงาน', width: 220, cellType: 'person', personIdField: 'id' },
    { field: 'trackLabel', headerText: 'สาย', width: 120, cellType: 'badge' },
    { field: 'level', headerText: 'ระดับ', width: 105, cellType: 'badge' },
    { field: 'quota', headerText: 'โควต้า', width: 95, textAlign: 'Right', format: 'N1', cellType: 'metric' },
    { field: 'openMd', headerText: 'MD ที่เปิดอยู่', width: 120, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'guessedCount', headerText: 'ใบไม่มี Est (คิดตามขนาด)', width: 150, textAlign: 'Right', cellType: 'metric' },
    { field: 'freeMd', headerText: 'ว่างหลังกัน 1 MD', width: 145, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'wipLabel', headerText: 'งานค้าง', width: 85, textAlign: 'Center' },
    { field: 'xlLabel', headerText: 'ขนาดใหญ่', width: 90, textAlign: 'Center' },
    { field: 'status', headerText: 'สถานะ', width: 110, cellType: 'badge' },
  ];
  protected readonly capacityGridOptions: SfGridOptions = listGridOptions({
    id: 'queue-capacity-grid-v2',
    height: '340',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    autoFreezeDesktop: 1,
    exportFileName: 'team-capacity',
  });
  protected readonly queueColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 125, cellType: 'ticket-link' },
    { field: 'type', headerText: 'ชนิด', width: 135, cellType: 'badge', badgeTone: 'secondary' },
    { field: 'module', headerText: 'โมดูล', width: 'auto', minWidth: 120 },
    { field: 'size', headerText: 'ขนาด', width: 80, cellType: 'badge', badgeTone: 'info' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 90, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'assignee', headerText: 'ผู้รับ', width: 170, cellType: 'person', personIdField: 'assigneeId' },
  ];
  protected readonly queueGridOptions: SfGridOptions = listGridOptions({
    id: 'queue-unassigned-grid-v3',
    height: '280',
    paging: true,
    pageSize: 15,
    pageSizes: [15, 30, 50],
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'work-queue',
  });
  protected readonly writebackEnabled = signal(false);
  protected readonly pendingAccept = signal<QueuePlan | null>(null);
  /** True when the pending writeback confirm came from «⚡ งานด่วน MD». */
  protected readonly pendingIsMdDirect = signal(false);
  protected readonly accepting = signal(false);
  protected readonly planLimit = signal(30);
  protected readonly loadingAiFor = signal<string | null>(null);
  protected readonly aiRecsByTicket = signal<Record<string, AssigneeRecommendation[]>>({});
  /** Set when «AI แนะนำคน» was pressed without a reachable API — shown as a page message, not a silent no-op. */
  protected readonly aiOffline = signal(false);

  protected async loadAiRecommendations(item: QueuePlan): Promise<void> {
    if (this.loadingAiFor() === item.ticket.id) return;
    if (!this.api || !this.scorecard.usingApi()) {
      this.aiOffline.set(true);
      this.notice.warning('เชื่อมต่อ API ไม่ได้ — AI แนะนำคนไม่ทำงานในโหมดออฟไลน์');
      return;
    }
    this.aiOffline.set(false);
    this.loadingAiFor.set(item.ticket.id);
    try {
      const res = await this.api.recommendAiAssignees({
        ticketId: item.ticket.id,
        title: item.ticket.title,
        module: item.ticket.module,
        track: item.ticket.track,
        estimateMd: item.ticket.estimateMd,
      });
      this.aiRecsByTicket.update((map) => ({
        ...map,
        [item.ticket.id]: res.recommendations ?? [],
      }));
    } catch (err) {
      const text = err instanceof Error ? err.message : 'ไม่สามารถวิเคราะห์ผู้รับผิดชอบได้';
      this.notice.error(text);
    } finally {
      this.loadingAiFor.set(null);
    }
  }

  protected closeAiRecommendations(ticketId: string): void {
    this.aiRecsByTicket.update((map) => {
      const next = { ...map };
      delete next[ticketId];
      return next;
    });
  }

  protected assignRecommended(item: QueuePlan, rec: AssigneeRecommendation): void {
    if (!this.canAssign()) return;
    const customPlan: QueuePlan = {
      ...item,
      personId: rec.personId,
      personLabel: rec.name,
    };
    this.closeAiRecommendations(item.ticket.id);
    if (this.writebackEnabled() && item.ticket.opId) {
      this.pendingIsMdDirect.set(false);
      this.pendingAccept.set(customPlan);
      this.writebackConfirm?.open();
      return;
    }
    void this.runAssign(customPlan);
  }

  protected readonly writebackMessage = computed(() => {
    const item = this.pendingAccept();
    if (!item) {
      return '';
    }
    const writeback = this.writebackEnabled() && typeof item.ticket.opId === 'number';
    if (this.pendingIsMdDirect()) {
      const wips = this.mdShiftTargets(item.ticket.id, item.personId ?? '');
      const days = this.mdShiftDays(item.ticket.estimateMd);
      const pause = wips.length
        ? `จะพักงานที่กำลังทำของคนนี้ ${wips.length} ใบ และเลื่อนวันส่ง +${days} วันทำการ (ข้ามวันหยุดและวันลาของคนนี้): ${this.scorecard.describeMdShift(wips, days)} งานเดิมไม่โดนหักคะแนนตรงเวลา`
        : 'คนนี้ไม่มีงานที่กำลังทำ จึงไม่ต้องพักหรือเลื่อนวันส่งงานใด';
      const wb = writeback ? ` · ระบบจะเขียน${ownerFields(item)}กลับ myProject ด้วย` : '';
      return `จ่าย ${item.ticket.id} ให้ ${item.personLabel} เป็นงานด่วน MD · ${pause}${wb}`;
    }
    return `รับ ${item.ticket.id} ให้ ${item.personLabel} และเขียน${ownerFields(item)}กลับ myProject เพราะเปิดการเขียนกลับ (OPENPROJECT_WRITEBACK) อยู่`;
  });

  protected readonly confirmHeader = computed(() =>
    this.pendingIsMdDirect() ? 'ยืนยันจ่ายงานด่วน MD' : 'ยืนยันเขียนกลับ myProject',
  );
  protected readonly confirmLabel = computed(() =>
    this.pendingIsMdDirect() ? 'จ่ายงานด่วน' : 'ยืนยันและเขียนกลับ',
  );

  /** Tickets the urgent assignment pauses: the person's other active (In Progress / Reopened) work. */
  private mdShiftTargets(mdTicketId: string, personId: string) {
    return this.scorecard
      .tickets()
      .filter(
        (t) =>
          t.id !== mdTicketId &&
          t.assigneeId === personId &&
          !t.closed &&
          !t.isPaused &&
          (t.workflowStatus === 'In Progress' || t.workflowStatus === 'Reopened'),
      );
  }

  private mdShiftDays(estimateMd: number | null | undefined): number {
    return Math.max(1, Math.ceil(estimateMd || 1));
  }

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  /** ชิปคนตัดกำลังคนที่รับงานได้ คิวใบที่ยังไม่มีผู้รับยังเป็นของหน้านี้ */
  private readonly scopedPeople = computed(() => {
    const query = this.browseQuery();
    if (browseTeamClashes(query, this.workspace.teamId())) {
      return [];
    }
    const allowed = browseAssigneeIds(this.scorecard.people(), query);
    if (allowed.size === 0) {
      return [];
    }
    return this.workspace.applyToPeople(this.scorecard.roster()).filter((person) => allowed.has(person.id));
  });

  /** The people chips sit in the backlog page's browse bar; changing them restarts the proposal pages. */
  private readonly resetPageOnBrowse = effect(() => {
    this.browse.peopleScope();
    this.browse.personIds();
    untracked(() => this.planPage.set(1));
  });

  protected readonly plan = computed(() => {
    const people = this.scopedPeople();
    if (people.length === 0) {
      return { rows: [], plans: [] };
    }
    return planNewWork(people, this.scorecard.tickets(), { ...weeklyQuotas() }, this.scorecard.leaves());
  });
  protected readonly freePeople = computed(() => this.plan().rows.filter((row) => row.available));
  protected readonly freeChips = computed(() =>
    this.freePeople().map((person) => `${person.personLabel} ว่าง ${person.freeMd} MD`),
  );
  /** Grid rows are capped for DOM size; counts and badges always use the full queue. */
  protected readonly queueGridCap = 150;
  private readonly implementQueueAll = computed(() => {
    const people = this.scopedPeople();
    if (people.length === 0) {
      return [];
    }
    const tracks = new Set(people.map((person) => normalizeTrack(person.track)));
    return this.scorecard.ticketRows().filter((row) => {
      const canonical = normalizeTrack(row.track);
      return row.unassigned && canonical !== 'RND' && tracks.has(canonical);
    });
  });
  private readonly researchQueueAll = computed(() => {
    const people = this.scopedPeople();
    if (people.length === 0) {
      return [];
    }
    const tracks = new Set(people.map((person) => normalizeTrack(person.track)));
    return this.scorecard
      .ticketRows()
      .filter((row) => row.unassigned && normalizeTrack(row.track) === 'RND' && tracks.has('RND'));
  });
  protected readonly implementQueue = computed(() => this.implementQueueAll().slice(0, this.queueGridCap));
  protected readonly researchQueue = computed(() => this.researchQueueAll().slice(0, this.queueGridCap));
  protected readonly implementQueueBadge = computed(() =>
    queueBadge(this.implementQueue().length, this.implementQueueAll().length),
  );
  protected readonly researchQueueBadge = computed(() =>
    queueBadge(this.researchQueue().length, this.researchQueueAll().length),
  );

  protected readonly activeQueueTab = signal<'proposals' | 'implement' | 'research' | 'capacity'>('proposals');
  protected readonly planPage = signal<number>(1);
  protected readonly planPageSize = 10;

  protected readonly queueTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'proposals', label: 'ข้อเสนอจ่ายงาน', count: this.allOrderedPlans().length },
    { id: 'implement', label: 'คิว Implement', count: this.implementQueueAll().length },
    { id: 'research', label: 'คิว R&D', count: this.researchQueueAll().length },
    { id: 'capacity', label: 'ตารางกำลังคน', count: this.plan().rows.length },
  ]);

  protected readonly actionablePlans = computed(() =>
    this.plan().plans.filter((p) => p.personId != null),
  );
  protected readonly backlogPlans = computed(() =>
    this.plan().plans.filter((p) => p.personId == null),
  );
  /** ใบ Backlog ที่มีผู้รับแล้ว (ไม่รวมใบที่รอใส่ Programmer) ในทีม/ขอบเขตปัจจุบัน — คิวว่างแต่ยังมีงานรอจัดให้ไล่ลำดับ */
  protected readonly assignedBacklogCount = computed(() => {
    const allowedIds = new Set(this.scopedPeople().map((p) => p.id));
    return this.scorecard
      .tickets()
      .filter(
        (ticket) =>
          workflowStatusOf(ticket) === 'Backlog' &&
          Boolean(ticket.assigneeId) &&
          !waitsForProgrammer(ticket) &&
          allowedIds.has(ticket.assigneeId),
      ).length;
  });
  protected readonly allOrderedPlans = computed(() => {
    const tracks = new Set(this.scopedPeople().map((person) => normalizeTrack(person.track)));
    return [...this.actionablePlans(), ...this.backlogPlans()].filter((plan) =>
      tracks.has(normalizeTrack(plan.ticket.track)),
    );
  });
  protected readonly planTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.allOrderedPlans().length / this.planPageSize)),
  );
  protected readonly pagedPlans = computed(() => {
    const page = Math.min(this.planPage(), this.planTotalPages());
    const start = (page - 1) * this.planPageSize;
    return this.allOrderedPlans().slice(start, start + this.planPageSize);
  });
  protected readonly displayPlans = computed(() => this.pagedPlans());
  protected readonly hasMoreBacklog = computed(
    () => this.planPage() < this.planTotalPages(),
  );

  protected setQueueTab(id: string): void {
    if (id === 'proposals' || id === 'implement' || id === 'research' || id === 'capacity') {
      this.activeQueueTab.set(id);
    }
  }

  protected setPlanPage(page: number): void {
    if (page >= 1 && page <= this.planTotalPages()) {
      this.planPage.set(page);
    }
  }

  protected loadMorePlans(): void {
    this.setPlanPage(this.planPage() + 1);
  }

  constructor() {
    void this.scorecard.whenReady().then(() => this.loadWritebackFlag());
  }

  protected openTicket(id: string): void {
    if (id) {
      this.ticketDetail.open(id);
    }
  }

  protected accept(item: QueuePlan): void {
    if (!this.canAssign()) {
      this.notice.error('เฉพาะหัวหน้าทีมหรือผู้ดูแลระบบเท่านั้นที่รับข้อเสนอได้');
      return;
    }
    const current = this.plan().plans.find((plan) => plan.ticket.id === item.ticket.id);
    if (!current?.personId || current.personId !== item.personId) {
      this.notice.warning('โควตาเปลี่ยนแล้ว ใบนี้ยังไม่ถูกย้าย');
      return;
    }

    const needsConfirm = this.writebackEnabled() && typeof item.ticket.opId === 'number';
    if (needsConfirm) {
      this.pendingIsMdDirect.set(false);
      this.pendingAccept.set(item);
      this.writebackConfirm?.open();
      return;
    }
    void this.runAssign(item);
  }

  protected acceptAsMdDirect(item: QueuePlan): void {
    if (!this.canAssign()) {
      this.notice.error('เฉพาะหัวหน้าทีมหรือผู้ดูแลระบบเท่านั้นที่สั่งจ่ายงานด่วน MD ได้');
      return;
    }
    if (!item.personId) return;
    const current = this.plan().plans.find((plan) => plan.ticket.id === item.ticket.id);
    if (!current?.personId || current.personId !== item.personId) {
      this.notice.warning('โควตาเปลี่ยนแล้ว ใบนี้ยังไม่ถูกย้าย');
      return;
    }
    // Always confirm: this path pauses the person's current work and moves its due dates
    // (and, with writeback on, PATCHes the assignee to myProject).
    this.pendingIsMdDirect.set(true);
    this.pendingAccept.set(item);
    this.writebackConfirm?.open();
  }

  private runMdDirect(item: QueuePlan): void {
    this.accepting.set(true);

    void (async () => {
      try {
        // 1. Assign ticket
        const assignRes = await this.scorecard.assignTicket(item.ticket.id, item.personId!);
        if (!assignRes.ok) {
          const text = assignRes.message ?? 'ยังไม่ย้ายใบ';
          this.notice.error(text);
          return;
        }

        // 2. Mark ticket as isMdDirect
        const currentTicket = this.scorecard.tickets().find((t) => t.id === item.ticket.id);
        if (currentTicket) {
          const mdTicket = { ...currentTicket, isMdDirect: true };
          if (!(await this.scorecard.saveTicket(mdTicket))) return;

          // 3. Detect and Auto-Shift WIP tickets of assignee
          const shiftDays = this.mdShiftDays(mdTicket.estimateMd);
          const wips = this.mdShiftTargets(mdTicket.id, item.personId!);

          if (wips.length > 0) {
            const targetIds = wips.map((w) => w.id);
            const shiftOk = await this.scorecard.applyMdMandateShift(mdTicket.id, targetIds, shiftDays);
            if (!shiftOk) {
              this.notice.error('จ่ายงานด่วนแล้ว แต่เลื่อนกำหนดส่งงานเดิมไม่สำเร็จ');
              return;
            }
            this.notice.success(
              `รับงานด่วน MD ${mdTicket.id} ให้ ${item.personLabel} และเลื่อนงานเดิม ${wips.length} ใบ (+${shiftDays} วัน) แล้ว`,
            );
          } else {
            this.notice.success(`รับงานด่วน MD ${mdTicket.id} ให้ ${item.personLabel} เรียบร้อย (ไม่มีงานค้างต้องเลื่อน)`);
          }
        }
      } catch (err) {
        this.notice.error(err instanceof Error ? err.message : String(err));
      } finally {
        this.accepting.set(false);
      }
    })();
  }

  protected confirmWriteback(): void {
    const item = this.pendingAccept();
    const mdDirect = this.pendingIsMdDirect();
    this.pendingAccept.set(null);
    this.pendingIsMdDirect.set(false);
    if (!item) return;
    if (mdDirect) {
      this.runMdDirect(item);
    } else {
      void this.runAssign(item);
    }
  }

  protected cancelWriteback(): void {
    this.pendingAccept.set(null);
    this.pendingIsMdDirect.set(false);
  }

  private async runAssign(item: QueuePlan): Promise<void> {
    this.accepting.set(true);
    try {
      const result = await this.scorecard.assignTicket(item.ticket.id, item.personId!);
      if (!result.ok) {
        const text = result.message ?? 'ยังไม่ย้ายใบ';
        this.notice.error(text);
        return;
      }
      let text = `รับ ${item.ticket.id} ให้ ${item.personLabel} แล้ว`;
      if (result.writebackError) {
        text += ` · เขียนกลับ myProject ไม่สำเร็จ: ${result.writebackError}`;
        this.notice.warning(text);
        return;
      }
      // With writeback on and a myProject ticket the assignee is already written back (after a
      // confirm), so there is nothing to undo from here.
      const writtenBack = this.writebackEnabled() && typeof item.ticket.opId === 'number';
      if (writtenBack) {
        this.notice.success(text);
        return;
      }
      this.notice.successWithAction(text, { label: 'เลิกทำ', run: () => void this.undoAssign(item) });
    } finally {
      this.accepting.set(false);
    }
  }

  private async undoAssign(item: QueuePlan): Promise<void> {
    if (!item.personId) return;
    const result = await this.scorecard.unassignTicket(item.ticket.id, item.personId);
    if (result.ok) {
      this.notice.info(`เลิกทำแล้ว · ${item.ticket.id} กลับเข้ารายการรอจ่าย`);
    } else {
      this.notice.error(result.message ?? 'เลิกทำไม่สำเร็จ');
    }
  }

  private async loadWritebackFlag(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi() || effectiveRole() === 'member') {
      this.writebackEnabled.set(false);
      return;
    }
    try {
      const info = await this.api.getOpenProject();
      this.writebackEnabled.set(!!info.writeback);
    } catch {
      this.writebackEnabled.set(false);
    }
  }
}

/** What handing the ticket out writes to myProject. */
function ownerFields(item: QueuePlan): string {
  return takesProgrammer(item.ticket) ? ' Programmer และผู้รับผิดชอบ ' : 'ผู้รับผิดชอบ';
}

/** «แสดง 150 จาก 312 ใบ» when the grid is capped, otherwise just the count. */
function queueBadge(shown: number, total: number): string {
  return shown < total ? `แสดง ${shown} จาก ${total} ใบ` : `${total} ใบ`;
}
