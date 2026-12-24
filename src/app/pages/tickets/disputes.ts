import { pageCrumb, pageName } from '../../core/page-name';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SpeechToTextModule, TranscriptChangedEventArgs } from '@syncfusion/ej2-angular-inputs';
import { canAssignWork, currentViewer, effectiveRole } from '../../core/admin-settings';
import { ApiClient, AiDisputeCopilotResponse } from '../../core/api-client';
import { TicketDispute, VarianceCode } from '../../core/models';
import { interruptedByLabel } from '../../../../shared/domain/interrupts';
import { disputeScoreDisplay, formatDisputeScore } from '../../../../shared/domain/multi-team';
import {
  DISPUTE_NO_SCORE_MESSAGE,
  DISPUTE_SELF_REVIEW_MESSAGE,
  canReviewDispute,
  disputeCandidates,
} from '../../../../shared/domain/dispute-rules';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { scoreTicket } from '../../core/scoring';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { KpiStatCardComponent } from '../../shared/kpi-stat-card/kpi-stat-card';
import {
  defaultThaiSpeechButtonSettings,
  mergeSpeechTranscript,
  speechErrorMessageTh,
} from '../../shared/speech-to-text';
import {
  BadgeTone,
  ClosedDataNoticeComponent,
  ConfirmDialogComponent,
  EmptyStateComponent,
  FilterChipOption,
  FilterChipsComponent,
  FormFieldComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfRatingComponent } from '../../shared/sf/sf-rating/sf-rating';
import { SfSplitterComponent, SfSplitterOptions, SfSplitterPane } from '../../shared/sf/sf-splitter/sf-splitter';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';

type DisputeStatusFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED';

@Component({
  selector: 'app-disputes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    SfButtonComponent,
    SpeechToTextModule,
    PageHeadComponent,
    SectionCardComponent,
    ClosedDataNoticeComponent,
    FilterChipsComponent,
    FormFieldComponent,
    StatusBadgeComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    ConfirmDialogComponent,
    EmptyStateComponent,
    PersonAvatarComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfMessageComponent,
    SfRatingComponent,
    SfSplitterComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './disputes.html',
  styleUrl: './disputes.scss',
})
export class DisputesPage implements OnInit {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(ApiClient, { optional: true });

  protected readonly aiDrafting = signal(false);
  protected readonly aiDraftSummary = signal<string | null>(null);
  protected readonly aiReviewing = signal(false);
  protected readonly aiReviewResult = signal<{ ticketId: string; res: AiDisputeCopilotResponse } | null>(null);

  protected async polishReasonWithAi(): Promise<void> {
    if (!this.api || this.aiDrafting() || !this.newTicketId()) return;
    this.aiDrafting.set(true);
    try {
      const res = await this.api.disputeCopilotAi({
        mode: 'draft',
        ticketId: this.newTicketId(),
        rawText: this.reasonDraft(),
        requestedFlag: this.newRequestedFlag(),
      });
      if (res.ok) {
        this.newRequestedFlag.set(res.suggestedFlag);
        if (res.polishedReason) {
          this.setReason(res.polishedReason);
        }
        this.aiDraftSummary.set(res.summary);
        this.notice.success(`AI เรียบเรียงเหตุผลและแนะนำรหัส ${res.suggestedFlag} แล้ว`);
      }
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ไม่สามารถเรียบเรียงเหตุผลด้วย AI ได้');
    } finally {
      this.aiDrafting.set(false);
    }
  }

  protected async analyzeDisputeWithAi(sel: TicketDispute): Promise<void> {
    if (!this.api || this.aiReviewing()) return;
    this.aiReviewing.set(true);
    try {
      const res = await this.api.disputeCopilotAi({
        mode: 'review',
        ticketId: sel.ticketId,
        requestedFlag: sel.requestedFlag,
        disputeReason: sel.reason,
      });
      if (res.ok) {
        this.aiReviewResult.set({ ticketId: sel.ticketId, res });
      } else {
        this.notice.warning(res.summary || 'ไม่สามารถสรุปหลักฐานได้');
      }
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ไม่สามารถสรุปหลักฐานด้วย AI ได้');
    } finally {
      this.aiReviewing.set(false);
    }
  }

  protected openTicket(id: string): void {
    if (id) {
      this.ticketDetail.open(id);
    }
  }

  protected readonly isMine = computed(
    () => this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member',
  );

  /** กว้าง: ซ้าย–ขวา · แคบ: บน–ล่าง */
  protected readonly splitterOrientation = signal<'Horizontal' | 'Vertical'>('Horizontal');
  protected readonly splitterHeight = signal('560px');
  protected readonly splitterPanes: SfSplitterPane[] = [
    { id: 'list', size: '58%', min: '280px', collapsible: true },
    { id: 'detail', size: '42%', min: '260px', collapsible: true },
  ];
  protected readonly splitterOptions = computed<SfSplitterOptions>(() => ({
    cssClass: 'disputes-splitter',
    height: this.splitterHeight(),
    orientation: this.splitterOrientation(),
    separatorSize: 5,
  }));
  protected readonly disputeColumns: SfGridColumn[] = [
    { field: 'disputeCode', headerText: 'รหัสคำขอ', width: 95, cellType: 'code' },
    { field: 'ticketId', headerText: 'ใบงาน', width: 88, cellType: 'ticket-link' },
    { field: 'requesterName', headerText: 'ผู้ยื่น', width: 120, cellType: 'person', personIdField: 'requesterId' },
    { field: 'requestedFlag', headerText: 'ประเภท', width: 88, cellType: 'badge' },
    { field: 'scoreDiff', headerText: 'คะแนนเดิม > ใหม่', width: 100, textAlign: 'Right' },
    { field: 'opinionStars', headerText: 'ความรู้สึกต่อคะแนน', width: 160, visible: false },
    { field: 'status', headerText: 'สถานะ', width: 92, cellType: 'badge' },
  ];
  protected readonly disputeGridOptions: SfGridOptions = listGridOptions({
    id: 'disputes-list-grid-v5',
    height: 'auto',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'score-disputes',
  });

  protected readonly role = effectiveRole;
  /** admin · manager · lead — same rule as the server's @Roles('admin', 'lead') via roleSatisfies. */
  protected readonly canResolve = canAssignWork;
  /** null = not chosen yet: open on รอพิจารณา when something waits, otherwise on ทั้งหมด. */
  private readonly statusChoice = signal<DisputeStatusFilter | null>(null);
  protected readonly statusFilter = computed<DisputeStatusFilter>(
    () => this.statusChoice() ?? (this.disputeStats().pending > 0 ? 'PENDING' : 'ALL'),
  );
  protected readonly disputes = this.scorecard.disputes;

  private readonly activePersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  /** Member sees only their own requests; lead/admin see team/org queue filtered by WorkspaceFilter. */
  private readonly scopedDisputes = computed(() => {
    const all = this.disputes();
    if (this.isMine()) {
      const personId = this.activePersonId();
      return all.filter((d) => d.requesterId === personId);
    }
    const ticketIds = new Set(this.workspace.applyToTickets(this.scorecard.tickets()).map((t) => t.id));
    const peopleIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    if (!this.workspace.hasActiveFilter()) {
      return all;
    }
    return all.filter(
      (d) => ticketIds.has(d.ticketId) || peopleIds.has(d.requesterId),
    );
  });

  protected readonly filteredDisputes = computed(() => {
    const status = this.statusFilter();
    const list = this.scopedDisputes();
    return status === 'ALL' ? list : list.filter((d) => d.status === status);
  });

  /** Grid rows: the request plus the requester's display name and whether the ticket is still open. */
  protected readonly disputeRows = computed(() => {
    const people = this.scorecard.peopleById();
    const open = this.openTicketIds();
    return this.filteredDisputes().map((d) => ({
      ...d,
      requesterName: this.personName(d.requesterId, people),
      ticketOpen: open.has(d.ticketId),
    }));
  });

  /** Tickets that are not closed yet: they have no score, so "before → after" would read 0 → 100. */
  private readonly openTicketIds = computed(
    () => new Set(this.scorecard.tickets().filter((t) => !t.closed).map((t) => t.id)),
  );

  protected requesterName(dispute: TicketDispute): string {
    return this.personName(dispute.requesterId);
  }

  private personName(id: string, people = this.scorecard.peopleById()): string {
    const person = people.get(id);
    return person?.nickname || person?.fullName || id;
  }

  protected readonly disputeStats = computed(() => {
    const list = this.scopedDisputes();
    return {
      total: list.length,
      pending: list.filter((d) => d.status === 'PENDING').length,
      approved: list.filter((d) => d.status === 'APPROVED').length,
      rejected: list.filter((d) => d.status === 'REJECTED').length,
    };
  });

  /**
   * Score column of the table, from the same source as the detail pane (disputeScoreDisplay):
   * a pending request shows the score recomputed now, a decided one the numbers stored when filed.
   */
  private readonly scoreCells = computed(() => {
    const cells = new Map<string, { before: string; after: string; note: string }>();
    for (const dispute of this.filteredDisputes()) {
      const projection = dispute.status === 'PENDING' ? this.scorecard.disputeApprovalProjection(dispute) : null;
      const shown = disputeScoreDisplay(dispute, projection);
      cells.set(dispute.id, {
        before: formatDisputeScore(shown.before),
        after: formatDisputeScore(shown.after),
        note: shown.source === 'live' ? 'คำนวณด้วยสูตรคะแนนปัจจุบัน' : 'ค่าที่บันทึกตอนยื่นคำขอ',
      });
    }
    return cells;
  });

  protected scoreCell(dispute: TicketDispute): { before: string; after: string; note: string } {
    return (
      this.scoreCells().get(dispute.id) ?? {
        before: formatDisputeScore(dispute.scoreBefore),
        after: formatDisputeScore(dispute.scoreProjected),
        note: 'ค่าที่บันทึกตอนยื่นคำขอ',
      }
    );
  }

  protected readonly selectedDispute = signal<TicketDispute | null>(null);
  /** Own request: someone else has to decide it (the server refuses too). */
  protected readonly selectedIsOwn = computed(() => {
    const sel = this.selectedDispute();
    return !!sel && !canReviewDispute(sel, this.activePersonId());
  });
  protected readonly selfReviewMessage = DISPUTE_SELF_REVIEW_MESSAGE;
  protected readonly noScoreMessage = DISPUTE_NO_SCORE_MESSAGE;

  /**
   * Score card for the selected request. Pending: recomputed now with the real formula
   * (projectDisputeApproval). Otherwise: the before/after stored when the request was filed.
   */
  protected readonly selectedImpact = computed(() => {
    const sel = this.selectedDispute();
    if (!sel) return null;
    const fmt = formatDisputeScore;
    const signed = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(1);
    const projection = sel.status === 'PENDING' ? this.scorecard.disputeApprovalProjection(sel) : null;
    if (!projection && this.openTicketIds().has(sel.ticketId)) {
      return {
        title: 'คะแนนใบนี้',
        value: 'ยังไม่มีคะแนน',
        hint: 'ใบยังไม่ปิด จึงยังไม่มีคะแนนให้เทียบก่อน–หลัง · ป้ายยกเว้นมีผลเมื่อปิดใบและคิดคะแนน',
      };
    }
    const shown = disputeScoreDisplay(sel, projection);
    if (!projection) {
      return {
        title: sel.status === 'PENDING' ? 'คะแนนใบนี้หากอนุมัติ' : 'คะแนนใบนี้ (บันทึกตอนยื่นคำขอ)',
        value: `${fmt(shown.before)} → ${fmt(shown.after)}`,
        hint:
          `ใบนี้ ${signed(sel.scoreProjected - sel.scoreBefore)} · ค่าที่บันทึกตอนยื่นคำขอ` +
          (sel.status === 'PENDING' ? ' (ไม่พบใบงานหรือผู้ยื่นในข้อมูลที่โหลด จึงคำนวณใหม่ไม่ได้)' : ''),
      };
    }
    const ticketPart =
      projection.ticketScoreDiff === null
        ? 'ใบยังไม่ปิด จึงยังไม่มีคะแนนใบ'
        : `ใบนี้ ${signed(projection.ticketScoreDiff)}`;
    return {
      title: 'คะแนนใบนี้หากอนุมัติ',
      value: `${fmt(shown.before)} → ${fmt(shown.after)}`,
      hint:
        `${ticketPart} · ดัชนีรายคนของผู้ยื่น ${projection.personIndexBefore.toFixed(1)} → ` +
        `${projection.personIndexAfter.toFixed(1)} (${signed(projection.personIndexDiff)}) · ` +
        'คำนวณด้วยสูตรคะแนนจริงจากใบงานที่โหลดอยู่',
    };
  });

  // Form states for new dispute
  protected showCreateDialog = signal(false);
  protected newTicketId = signal('');
  protected newRequestedFlag = signal<VarianceCode>('BLK');
  /** Committed reason (blur, speech, AI). The textbox shows this value. */
  protected newReason = signal('');
  /** What is in the reason box right now, updated on every keystroke. */
  protected reasonDraft = signal('');
  protected newEvidenceUrl = signal('');
  protected newOpinionStars = signal<number | null>(null);

  /** Required fields still empty, in form order. The send button stays off until this is empty. */
  protected readonly missingFields = computed(() => {
    const missing: string[] = [];
    if (!this.newTicketId()) missing.push('ใบงาน');
    else if (this.selectedTicketIsOpen()) missing.push('ใบที่ปิดแล้ว');
    if (this.newOpinionStars() == null) missing.push('ดาวความรู้สึกต่อคะแนน');
    if (!this.reasonDraft().trim()) missing.push('เหตุผล');
    return missing;
  });

  protected readonly selectedTicketIsOpen = computed(() => this.openTicketIds().has(this.newTicketId()));

  /** Approve / reject waits for a confirm: a resolved request cannot be reopened. */
  protected readonly pendingResolve = signal<'APPROVED' | 'REJECTED' | null>(null);
  @ViewChild('resolveDialog') private resolveDialog?: ConfirmDialogComponent;

  protected readonly resolveConfirm = computed(() => {
    const sel = this.selectedDispute();
    const approve = this.pendingResolve() !== 'REJECTED';
    if (!sel) return { header: '', message: '', confirmLabel: '', css: 'e-primary' };
    const who = this.personName(sel.requesterId);
    const impact = this.selectedImpact();
    return approve
      ? {
          header: `อนุมัติคำขอ ${sel.disputeCode}?`,
          message:
            `ใบ ${sel.ticketId} ของ ${who} จะได้ป้ายยกเว้น ${sel.requestedFlag} และคะแนนจะคำนวณใหม่ทันที` +
            (impact ? ` (${impact.value})` : '') +
            ' · อนุมัติแล้วแก้กลับไม่ได้ และ' +
            `${who}จะได้รับแจ้งเตือน`,
          confirmLabel: 'อนุมัติและคำนวณใหม่',
          css: 'e-primary',
        }
      : {
          header: `ปฏิเสธคำขอ ${sel.disputeCode}?`,
          message:
            `คะแนนใบ ${sel.ticketId} ของ ${who} จะคงเดิม · ปฏิเสธแล้วแก้กลับไม่ได้ และ${who}จะได้รับแจ้งเตือน` +
            (this.reviewerComment().trim() ? '' : ' · ยังไม่ได้ใส่หมายเหตุผู้อนุมัติ ผู้ยื่นจะไม่เห็นเหตุผล'),
          confirmLabel: 'ปฏิเสธคำขอ',
          css: 'e-danger',
        };
  });

  protected reviewerComment = signal('');
  private reasonSpeechBase = '';

  protected readonly speechButtonSettings = defaultThaiSpeechButtonSettings;
  protected readonly speechTooltipSettings = {
    content: 'พูดเหตุผลเป็นภาษาไทย (ต้องอนุญาตไมโครโฟน)',
    stopContent: 'หยุดฟัง',
  };

  protected readonly varianceOptions = [
    { text: 'ขอติดป้าย BLK (ติดระบบอื่นภายนอก)', value: 'BLK' },
    { text: 'ขอติดป้าย ENV (เซิร์ฟเวอร์/Environment ล่ม)', value: 'ENV' },
    { text: 'ขอติดป้าย REQ (Requirement ไม่เคลียร์/มีการแก้สเปก)', value: 'REQ' },
  ];

  /** Every ticket closed this year, not only the closed ones the app happened to load. */
  protected readonly closedSource = createClosedTicketsSource(() =>
    this.isMine() ? [this.activePersonId()] : this.workspace.teamPeopleIds(),
  );

  protected readonly ticketOptions = computed(() => {
    if (!this.showCreateDialog()) return [];
    const personId = this.activePersonId();
    const all = this.closedSource.tickets();
    const tickets = this.isMine() ? all.filter((t) => t.assigneeId === personId) : this.workspace.applyToTickets(all);
    return disputeCandidates(tickets, personId).map((t) => ({
      text: `${t.id} - ${t.title || t.module} (${scoreTicket(t).total} คะแนน)`,
      value: t.id,
    }));
  });

  /** Starts the reason with the urgent tickets myProject names, unless the person wrote something already. */
  private suggestedReason = '';
  private readonly suggestInterruptReason = effect(() => {
    const ticket = this.closedSource.tickets().find((t) => t.id === this.newTicketId());
    const label = ticket ? interruptedByLabel(ticket) : '';
    untracked(() => {
      if (this.reasonDraft().trim() !== this.suggestedReason) return;
      this.suggestedReason = label ? `ถูกงานด่วนแทรก: ${label}` : '';
      this.setReason(this.suggestedReason);
    });
  });

  protected readonly statusToneMap: Record<string, BadgeTone> = {
    PENDING: 'warning',
    APPROVED: 'success',
    REJECTED: 'danger',
  };

  protected readonly statusChipOptions = computed<FilterChipOption[]>(() => {
    const all = this.scopedDisputes();
    return [
      { id: 'ALL', label: 'ทั้งหมด', count: all.length || undefined },
      { id: 'PENDING', label: 'รอพิจารณา', count: all.filter((d) => d.status === 'PENDING').length || undefined },
      { id: 'APPROVED', label: 'อนุมัติแล้ว', count: all.filter((d) => d.status === 'APPROVED').length || undefined },
      { id: 'REJECTED', label: 'ปฏิเสธ', count: all.filter((d) => d.status === 'REJECTED').length || undefined },
    ];
  });

  ngOnInit(): void {
    const presetTicketId = this.route.snapshot.queryParamMap.get('ticketId');
    if (presetTicketId) {
      this.newTicketId.set(presetTicketId);
      this.newOpinionStars.set(null);
      this.showCreateDialog.set(true);
    }

    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(max-width: 800px)');
    const phone = window.matchMedia('(max-width: 640px)');
    const apply = (): void => {
      const narrow = mq.matches;
      this.splitterOrientation.set(narrow ? 'Vertical' : 'Horizontal');
      this.splitterHeight.set(phone.matches ? 'auto' : narrow ? '920px' : '560px');
    };
    apply();
    mq.addEventListener('change', apply);
    phone.addEventListener('change', apply);
    this.destroyRef.onDestroy(() => {
      mq.removeEventListener('change', apply);
      phone.removeEventListener('change', apply);
    });
  }

  protected setStatus(status: string): void {
    const next: DisputeStatusFilter =
      status === 'ALL' || status === 'APPROVED' || status === 'REJECTED' ? status : 'PENDING';
    this.statusChoice.set(next);
    this.selectedDispute.set(null);
  }

  protected onRowSelected(args: { data?: unknown }): void {
    const row = args.data as TicketDispute | undefined;
    if (!row) return;
    // The grid row carries display-only fields; keep the stored request.
    const dispute = this.disputes().find((d) => d.id === row.id) ?? row;
    this.selectedDispute.set(dispute);
    this.reviewerComment.set(dispute.reviewerComment ?? '');
  }

  protected setNewRequestedFlag(val: string): void {
    if (val === 'BLK' || val === 'ENV' || val === 'REQ') {
      this.newRequestedFlag.set(val);
    }
  }

  protected openCreateDialog(): void {
    this.newTicketId.set('');
    this.newRequestedFlag.set('BLK');
    this.suggestedReason = '';
    this.setReason('');
    this.newEvidenceUrl.set('');
    this.newOpinionStars.set(null);
    this.aiDraftSummary.set(null);
    this.reasonSpeechBase = '';
    this.showCreateDialog.set(true);
  }

  protected closeCreateDialog(): void {
    this.showCreateDialog.set(false);
  }

  /** Sets the reason from code (blur commit, speech, AI): the textbox and the draft follow. */
  protected setReason(value: string): void {
    this.newReason.set(value);
    this.reasonDraft.set(value);
  }

  protected onReasonSpeechStart(): void {
    this.reasonSpeechBase = this.reasonDraft().trim();
  }

  protected onReasonSpeechTranscript(args: TranscriptChangedEventArgs): void {
    this.setReason(mergeSpeechTranscript(this.reasonSpeechBase, String(args.transcript ?? '')));
  }

  protected onReasonSpeechError(args: { error?: string }): void {
    this.notice.warning(speechErrorMessageTh(args.error));
  }

  protected async submitNewDispute(): Promise<void> {
    const missing = this.missingFields();
    if (missing.length > 0) {
      this.notice.warning(`กรุณากรอกให้ครบ: ${missing.join(' · ')}`);
      return;
    }
    const created = await this.scorecard.submitDispute(
      this.newTicketId(),
      this.newRequestedFlag(),
      this.reasonDraft().trim(),
      this.newEvidenceUrl(),
      this.newOpinionStars(),
    );
    if (!created) {
      return;
    }
    this.showCreateDialog.set(false);
    this.selectedDispute.set(created);
    this.notice.success(`ส่งคำขอทบทวนคะแนน ${created.disputeCode} สำเร็จ`);
  }

  protected askResolve(status: 'APPROVED' | 'REJECTED'): void {
    if (!this.selectedDispute()) return;
    this.pendingResolve.set(status);
    this.resolveDialog?.open();
  }

  protected confirmResolve(): void {
    const status = this.pendingResolve();
    this.pendingResolve.set(null);
    if (status) void this.resolve(status);
  }

  private async resolve(status: 'APPROVED' | 'REJECTED'): Promise<void> {
    const sel = this.selectedDispute();
    if (!sel) return;

    const ok = await this.scorecard.resolveDispute(sel.id, status, this.reviewerComment());
    if (!ok) {
      return;
    }
    if (status === 'APPROVED') {
      this.notice.success(
        this.openTicketIds().has(sel.ticketId)
          ? `อนุมัติคำขอ ${sel.disputeCode} แล้ว · ใบยังไม่ปิด ป้ายยกเว้นจะมีผลเมื่อปิดใบ`
          : `อนุมัติคำขอ ${sel.disputeCode} และคำนวณคะแนนใหม่เรียบร้อยแล้ว`,
      );
    } else {
      this.notice.warning(`ปฏิเสธคำขอ ${sel.disputeCode}`);
    }

    const updated = this.scorecard.disputes().find((d) => d.id === sel.id);
    this.selectedDispute.set(updated ?? null);
  }
}
