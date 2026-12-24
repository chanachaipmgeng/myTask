import { computed, effect, inject, linkedSignal, untracked } from '@angular/core';
import { withoutOlderClosed } from '../../../../shared/domain/closed-window';
import type { HeldTicketsResponse } from '../../../../shared/domain/ticket-owner';
import { trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { buildCoachingInsights, buildDeliveryRisks } from '../../core/analytics';
import { ApiClient, ApiError } from '../../core/api-client';
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { weekLoadFor } from '../../core/capacity';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { Ticket, normalizeTrack } from '../../core/models';
import { personDashboard } from '../../core/person-dashboard';
import { ScorecardService } from '../../core/scorecard.service';
import { ThemeService } from '../../core/theme.service';
import { OVERDUE_RULE_HINT, overdueAgeOf, STALE_OVERDUE_DAYS } from '../../core/work-views';
import { isOnHold, todayInBangkok } from '../../core/workflow';
import { FilterChipOption, formatDateOnly } from '../../shared/ui';
import { workflowStageHexColor } from '../../shared/ui/palette';

/** null while loading, 'denied' when the reader may not see this person's list. */
export type HeldTicketsState = HeldTicketsResponse | 'failed' | 'denied' | null;

export interface PersonOverviewOptions {
  /** Whose work it is. */
  personId: () => string;
  /** The app's tickets with every ticket this person closed this year in them. */
  tickets: () => readonly Ticket[];
  /** True while closed tickets are still on their way, so a count would be too low. */
  closedPending?: () => boolean;
  /** The signed-in person reading their own work. A function is read again when the page changes person. */
  mine: boolean | (() => boolean);
}

/**
 * What one person has in hand: the numbers and lists behind their first page (/me) and behind the
 * overview of their page (/workspace/people/:id), so both always say the same.
 * Create in an injection context (a component field or constructor).
 */
export class PersonOverview {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly theme = inject(ThemeService);
  private readonly assigneeSaves = inject(AssigneeChangeService).saves;

  private readonly mineOf: () => boolean;
  readonly personId: () => string;
  private readonly allTickets: () => readonly Ticket[];
  readonly closedPending: () => boolean;

  constructor(options: PersonOverviewOptions) {
    this.mineOf = typeof options.mine === 'function' ? options.mine : () => options.mine as boolean;
    this.personId = options.personId;
    this.allTickets = options.tickets;
    this.closedPending = options.closedPending ?? (() => false);
    effect(() => {
      this.assigneeSaves();
      const id = this.personId();
      if (id) untracked(() => void this.loadHeld());
    });
  }

  /** The signed-in person reading their own work. */
  get mine(): boolean {
    return this.mineOf();
  }

  readonly person = computed(() => {
    const id = this.personId();
    const roster = this.scorecard.roster();
    return roster.find((p) => p.id === id) ?? (this.mine ? roster[0] : undefined);
  });

  /** «ฉัน» on the reader's own page, else the person's name. */
  readonly who = computed(() => (this.mine ? 'ฉัน' : (this.person()?.nickname ?? '')));

  /** Open work plus what was closed this year. */
  private readonly yearTickets = computed(() => withoutOlderClosed(this.allTickets(), todayInBangkok()));

  readonly tickets = computed(() => {
    const id = this.person()?.id ?? '';
    return this.yearTickets().filter((ticket) => ticket.assigneeId === id);
  });

  /** Tickets this person holds to check for somebody else. */
  readonly held = linkedSignal<string, HeldTicketsState>({ source: () => this.personId(), computation: () => null });
  readonly heldCount = computed(() => {
    const held = this.held();
    return held && typeof held === 'object' ? held.total : 0;
  });
  private heldRequest = 0;

  async loadHeld(): Promise<void> {
    const request = ++this.heldRequest;
    await this.scorecard.whenReady();
    if (request !== this.heldRequest) return;
    let next: HeldTicketsState;
    if (!this.scorecard.usingApi()) {
      next = { total: 0, rows: [] };
    } else {
      try {
        next = await this.api.getHeldTickets(this.mine ? undefined : this.personId());
      } catch (err) {
        next = err instanceof ApiError && err.status === 403 ? 'denied' : 'failed';
      }
    }
    // The page may show somebody else by now.
    if (request === this.heldRequest) this.held.set(next);
  }

  /** The index comes from the server's score for this year; offline it is the browser's own count over every loaded ticket. */
  readonly indexWindowNote = computed(() => {
    const person = this.person();
    return person && this.scorecard.serverPersonScoreFor(person.id) ? 'ใบที่ปิดในปีนี้' : 'ใบที่ปิดทั้งหมดที่โหลดได้';
  });

  readonly view = computed(() => {
    const person = this.person();
    return personDashboard(person, this.yearTickets(), {
      weights: trackWeights(),
      quota: person ? weeklyQuotas()[person.level] : undefined,
      serverScore: person ? this.scorecard.serverPersonScoreFor(person.id) : undefined,
      leaves: this.scorecard.leaves(),
    });
  });

  readonly coaching = computed(() => {
    const id = this.person()?.id ?? '';
    const me = this.scorecard.roster().filter((person) => person.id === id);
    return buildCoachingInsights(me, this.yearTickets(), { leaves: this.scorecard.leaves() })[0] ?? null;
  });

  /**
   * ใบที่ยังอยู่ในมือเจ้าของหน้า — ถ้าไม่ใช่สาย QA ใบที่ส่งเข้า Ready for QA / In QA แล้วถือว่าส่งมอบแล้ว
   * (Fair Cutoff วัดตรงเวลาที่จุดส่ง QA) ความช้าหลังจากนั้นเป็นคิว QA ดูที่ /work/handoff ไม่ใช่ความเสี่ยงของ Dev
   */
  private readonly isInMyHands = computed(() => {
    const isQa = normalizeTrack(this.person()?.track) === 'QA';
    return (ticket: Ticket): boolean => {
      if (isQa) return true;
      const status = ticket.workflowStatus ?? 'In Progress';
      return status !== 'Ready for QA' && status !== 'In QA';
    };
  });

  /** Open tickets in hand by overdue age — the same rule as the work hub (`overdueAgeOf`). */
  private readonly overdueByAge = computed(() => {
    const personId = this.person()?.id ?? '';
    const inMyHands = this.isInMyHands();
    const today = todayInBangkok();
    const recent = new Set<string>();
    const stale = new Set<string>();
    for (const ticket of this.allTickets()) {
      if (ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      const age = overdueAgeOf(ticket, today);
      if (age === 'recent') recent.add(ticket.id);
      else if (age === 'stale') stale.add(ticket.id);
    }
    return { recent, stale };
  });

  readonly overdueTicketIds = computed(() => this.overdueByAge().recent);

  readonly overdueCount = computed(() => this.overdueTicketIds().size);

  readonly overdueRuleHint = OVERDUE_RULE_HINT;
  readonly staleOverdueDays = STALE_OVERDUE_DAYS;

  /** Open tickets late for months: kept out of the risk count and listed to close or re-date. */
  readonly staleTickets = computed(() => {
    const ids = this.overdueByAge().stale;
    return this.tickets().filter((t) => ids.has(t.id));
  });

  /** Open tickets waiting on QA, with the longest wait in calendar days since they reached QA. */
  readonly qaWait = computed(() => {
    const today = todayInBangkok();
    const tickets = this.tickets().filter((t) => {
      if (t.closed) return false;
      const status = t.workflowStatus ?? 'In Progress';
      return status === 'Ready for QA' || status === 'In QA';
    });
    let oldestDays = 0;
    for (const t of tickets) {
      const since = (t.readyForQaAt ?? '').slice(0, 10);
      if (!since) continue;
      const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000);
      if (days > oldestDays) oldestDays = days;
    }
    return { tickets, oldestDays };
  });

  /** Closed in the last 30 days with no actual MD: the accuracy score has nothing to compare. */
  readonly closedNoActualTickets = computed(() => {
    const today = todayInBangkok();
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    return this.tickets().filter(
      (t) => t.closed && (t.closedOn ?? '').slice(0, 10) >= since && !((t.actualMd ?? 0) > 0),
    );
  });

  readonly hasActions = computed(
    () =>
      this.heldCount() > 0 ||
      this.qaWait().tickets.length > 0 ||
      this.closedNoActualTickets().length > 0 ||
      this.staleTickets().length > 0 ||
      this.openNoEstimateCount() > 0,
  );

  openQaWait(): void {
    const { tickets, oldestDays } = this.qaWait();
    this.chartDrill.openTickets('ใบที่รอ QA', tickets, {
      note: oldestDays > 0 ? `รอนานสุด ${oldestDays} วันนับจากวันเข้าพร้อมตรวจ` : undefined,
      emptyText: 'ไม่มีใบที่รอ QA',
    });
  }

  openClosedNoActual(): void {
    this.chartDrill.openTickets('ใบที่ปิดแล้วแต่ยังไม่ลงเวลาใช้จริง', this.closedNoActualTickets(), {
      note: 'ปิดใน 30 วันล่าสุด · ลงเวลาใช้จริงเพื่อให้คิดคะแนนความแม่นได้',
      emptyText: 'ลงเวลาครบแล้ว',
    });
  }

  openStale(): void {
    this.chartDrill.openTickets(`ใบค้างนาน (เลยกำหนดเกิน ${STALE_OVERDUE_DAYS} วัน)`, this.staleTickets(), {
      note: 'เปิดใบงานแล้วปิดใบที่จบแล้ว หรือให้หัวหน้าเลื่อนวันส่ง',
      emptyText: 'ไม่มีใบค้างนาน',
    });
  }

  readonly dueTodayCount = computed(() => {
    const personId = this.person()?.id ?? '';
    const inMyHands = this.isInMyHands();
    let count = 0;
    for (const ticket of this.allTickets()) {
      if (ticket.closed || ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      if (ticket.workingDaysLeft === 0 && ticket.weekOffset <= 0) count++;
    }
    return count;
  });

  readonly risks = computed(() => {
    const id = this.person()?.id ?? '';
    const inMyHands = this.isInMyHands();
    const byId = new Map(this.allTickets().map((ticket) => [ticket.id, ticket] as const));
    return buildDeliveryRisks(this.scorecard.roster(), this.yearTickets()).filter((item) => {
      if (item.assigneeId !== id) return false;
      const ticket = byId.get(item.ticketId);
      if (ticket && !inMyHands(ticket)) return false;
      if (this.overdueByAge().stale.has(item.ticketId)) return false;
      return item.riskLevel === 'สูงมาก' || (item.workingDaysLeft !== null && item.workingDaysLeft < 0);
    });
  });

  /** รหัสใบเปิดที่เลยกำหนด / ความเสี่ยงสูง / Blocked / Reopened — ใช้แหล่งเดียวร่วมกันทั้ง KPI และ Donut */
  readonly riskTicketIds = computed(() => {
    const personId = this.person()?.id ?? '';
    const riskSet = new Set(this.overdueTicketIds());
    for (const r of this.risks()) {
      riskSet.add(r.ticketId);
    }
    const inMyHands = this.isInMyHands();
    for (const ticket of this.allTickets()) {
      if (ticket.closed || ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      const status = ticket.workflowStatus ?? 'In Progress';
      if (String(status) === 'Blocked' || status === 'Reopened') {
        riskSet.add(ticket.id);
      }
    }
    return riskSet;
  });

  readonly isDevTrack = computed(() =>
    ['RD', 'RND', 'QA', 'INFRA'].includes(normalizeTrack(this.person()?.track)),
  );

  /** นับเฉพาะใบที่กำลังลงมือทำจริง (In Progress / Reopened) ไม่รวม Backlog, Code Review หรือ QA */
  readonly activeWipCount = computed(
    () =>
      this.view().openWork.filter(
        (item) => item.status === 'In Progress' || item.status === 'Reopened',
      ).length,
  );

  /** Active tickets still in hand this week: months-late and on-hold ones do not crowd the WIP limit. */
  readonly activeWipInHandCount = computed(() => {
    const stale = this.overdueByAge().stale;
    const ids = new Set(
      this.view()
        .openWork.filter((item) => item.status === 'In Progress' || item.status === 'Reopened')
        .map((item) => item.id),
    );
    return this.tickets().filter((t) => ids.has(t.id) && !stale.has(t.id) && !isOnHold(t)).length;
  });

  /** How the «กำลังทำ» count splits across the donut slices, so the two read the same. */
  readonly activeWipHint = computed(() => {
    const active = this.view().openWork.filter(
      (item) => item.status === 'In Progress' || item.status === 'Reopened',
    );
    const riskIds = this.riskTicketIds();
    const staleIds = this.overdueByAge().stale;
    let onPlan = 0;
    let risk = 0;
    let stale = 0;
    for (const item of active) {
      const seg = overviewSegmentOf(item, riskIds, staleIds);
      if (seg === 'risk') risk++;
      else if (seg === 'stale') stale++;
      else onPlan++;
    }
    const parts = [`ตามแผน ${onPlan}`];
    if (risk > 0) parts.push(`เสี่ยง/เลยกำหนด ${risk}`);
    if (stale > 0) parts.push(`ค้างนาน ${stale}`);
    return `กำลังทำ ${active.length} ใบ: ${parts.join(' · ')} · เปิดค้างทั้งหมด ${this.view().openCount} ใบ`;
  });

  /** Agenda งานเปิดเรียงตามกำหนดส่ง + checklist ส่งมอบถัดไป */
  readonly dueAgenda = computed(() => {
    const riskIds = this.riskTicketIds();
    return this.tickets()
      .filter((ticket) => !ticket.closed)
      .map((ticket) => {
        const dueKey = ticket.dueOn ?? ticket.firstDueOn ?? '';
        const status = ticket.workflowStatus ?? 'In Progress';
        const isHighRisk = riskIds.has(ticket.id);
        const isMedium = status === 'Code Review' || status === 'Ready for QA' || status === 'In QA';
        return {
          id: ticket.id,
          title: ticket.title?.trim() || ticket.module,
          status,
          estimateMd: ticket.estimateMd,
          dueKey,
          dueLabel: dueKey ? formatDateOnly(dueKey) : 'ยังไม่ระบุกำหนดส่ง',
          slipped: ticket.weekOffset > 0,
          weekOffset: ticket.weekOffset,
          priorityLevel: isHighRisk ? 'high' : isMedium ? 'medium' : 'normal',
          priorityText: isHighRisk ? 'ด่วน / เสี่ยง' : isMedium ? 'รอตรวจ / QA' : isOnHold(ticket) ? 'พักไว้' : 'กำลังทำ',
          nextAction: isOnHold(ticket) ? 'พักไว้ (On Hold) · เปลี่ยนสถานะเมื่อเริ่มทำต่อ' : nextDeliveryAction(status),
          checklist: deliveryChecklist(status, !!ticket.mrLink?.trim()),
        };
      })
      .sort((a, b) => {
        if (a.priorityLevel === 'high' && b.priorityLevel !== 'high') return -1;
        if (b.priorityLevel === 'high' && a.priorityLevel !== 'high') return 1;
        if (!a.dueKey && !b.dueKey) return a.id.localeCompare(b.id);
        if (!a.dueKey) return 1;
        if (!b.dueKey) return -1;
        return a.dueKey.localeCompare(b.dueKey) || a.id.localeCompare(b.id);
      });
  });

  private readonly todoFilterChoice = linkedSignal<string, 'focus' | 'all' | null>({
    source: () => this.personId(),
    computation: () => null,
  });

  readonly focusTodoItems = computed(() => {
    const today = todayInBangkok();
    const limitDate = new Date(`${today}T00:00:00+07:00`);
    limitDate.setDate(limitDate.getDate() + 7);
    const limitKey = limitDate.toISOString().slice(0, 10);
    return this.dueAgenda().filter((item) => {
      if (item.dueKey && item.dueKey >= today && item.dueKey <= limitKey) return true;
      return item.weekOffset === 0;
    });
  });

  readonly todoFilter = computed<'focus' | 'all'>(() => {
    const chosen = this.todoFilterChoice();
    if (chosen) return chosen;
    return this.focusTodoItems().length > 0 ? 'focus' : 'all';
  });

  readonly todoFilterOptions = computed<FilterChipOption[]>(() => [
    { id: 'focus', label: 'วันนี้ & สัปดาห์นี้', count: this.focusTodoItems().length },
    { id: 'all', label: 'ค้างทั้งหมด', count: this.dueAgenda().length },
  ]);

  setTodoFilter(id: string): void {
    if (id === 'focus' || id === 'all') {
      this.todoFilterChoice.set(id);
    }
  }

  readonly dataState = this.scorecard.ticketsDataState;
  /** The same for numbers that count closed tickets. */
  readonly closedState = computed(() => {
    const state = this.dataState();
    return state === 'ready' && this.closedPending() ? 'loading' : state;
  });

  readonly topTodoItems = computed(() => {
    const source = this.todoFilter() === 'focus' ? this.focusTodoItems() : this.dueAgenda();
    return source.slice(0, 5);
  });

  readonly totalTaskCount = computed(() => this.view().openCount + this.view().closedCount);

  /** ใบเปิดที่อยู่ในกลุ่มเลยกำหนด / เสี่ยง — แหล่งเดียวของทั้งตัวเลข KPI และรายการเมื่อกด */
  private readonly overdueOrRiskTickets = computed(() => {
    const openIds = new Set(this.dueAgenda().map((item) => item.id));
    const riskIds = this.riskTicketIds();
    return this.tickets().filter((t) => openIds.has(t.id) && riskIds.has(t.id));
  });

  readonly overdueOrRiskCount = computed(() => this.overdueOrRiskTickets().length);

  /**
   * This week's load and quota: the same rule as the sidebar card and the assignment queue
   * (tickets handed to QA, on hold or months overdue do not count; no estimate → size or 1 MD).
   */
  private readonly weekLoad = computed(() => {
    const person = this.person();
    if (!person) return null;
    return weekLoadFor(person, this.allTickets(), weeklyQuotas(), this.scorecard.leaves(), todayInBangkok());
  });

  /** ใบเปิดที่ยังไม่มี Estimate — หักออกจากโควตาไม่ได้ จึงต้องบอกจำนวนให้เห็น ไม่ใช่เงียบ */
  readonly openNoEstimateCount = computed(
    () => this.view().openWork.filter((item) => !(item.estimateMd > 0)).length,
  );

  readonly quotaHint = computed(() => {
    const w = this.weekLoad();
    if (!w) return '';
    const quotaPart = w.offDays > 0 ? `ฐาน ${w.base} MD หักลา/วันหยุด ${w.offDays} วัน = ${w.net} MD` : `ฐาน ${w.base} MD`;
    const base =
      `${quotaPart} − งานในมือ ${w.count} ใบ ${w.md.toFixed(1)} MD − สำรอง 1 MD` +
      ' · ไม่นับใบที่ส่ง QA แล้ว ใบที่พักไว้ และใบค้างเกิน 90 วัน';
    return w.guessed > 0 ? `${base} · ${w.guessed} ใบไม่มี Est คิดตามขนาด (ไม่มีขนาดคิด 1 MD)` : base;
  });

  /** Quota left this week; negative when the load already exceeds it. */
  readonly freeMd = computed(() => this.weekLoad()?.freeMd ?? 0);

  readonly freeMdLabel = computed(() => {
    const free = this.freeMd();
    return free < 0 ? `เกิน ${Math.abs(free).toFixed(1)} MD` : `${free.toFixed(1)} MD`;
  });

  readonly closedProgressPct = computed(() => {
    const closed = this.view().closedCount;
    const total = this.totalTaskCount();
    return total > 0 ? Math.min(100, Math.round((closed / total) * 100)) : 100;
  });

  /** Breakdown สำหรับ Donut Chart (แยกตามสถานะงานจริงและงานเสี่ยง/เลยกำหนด) */
  readonly overviewSegments = computed(() => {
    const closed = this.view().closedCount;
    const agenda = this.dueAgenda();
    const riskIds = this.riskTicketIds();
    const staleIds = this.overdueByAge().stale;
    let inProgress = 0;
    let reviewQa = 0;
    let riskOverdue = 0;
    let stale = 0;
    let backlog = 0;

    for (const item of agenda) {
      const segment = overviewSegmentOf(item, riskIds, staleIds);
      if (segment === 'risk') {
        riskOverdue++;
      } else if (segment === 'stale') {
        stale++;
      } else if (segment === 'review') {
        reviewQa++;
      } else if (segment === 'progress') {
        inProgress++;
      } else {
        backlog++;
      }
    }

    const total = Math.max(1, closed + inProgress + reviewQa + riskOverdue + stale + backlog);
    const dark = this.theme.isDark();
    const rows = [
      { label: 'ปิดสมบูรณ์', count: closed, pct: Math.round((closed / total) * 100), color: workflowStageHexColor('Done', dark) },
      { label: 'กำลังพัฒนา (ตามแผน)', count: inProgress, pct: Math.round((inProgress / total) * 100), color: workflowStageHexColor('In Progress', dark) },
      { label: 'รอตรวจ / QA', count: reviewQa, pct: Math.round((reviewQa / total) * 100), color: workflowStageHexColor('In QA', dark) },
      { label: 'เสี่ยง / เลยกำหนด', count: riskOverdue, pct: Math.round((riskOverdue / total) * 100), color: workflowStageHexColor('Blocked', dark) },
    ];
    if (stale > 0) {
      rows.push({
        label: STALE_SLICE_LABEL,
        count: stale,
        pct: Math.round((stale / total) * 100),
        color: dark ? '#94a3b8' : '#475569',
      });
    }
    if (backlog > 0) {
      rows.push({
        label: 'รอเริ่ม',
        count: backlog,
        pct: Math.round((backlog / total) * 100),
        color: workflowStageHexColor('Backlog', dark),
      });
    }
    return rows;
  });

  /** Only real slices — with no tickets the template shows an empty state instead of a fake full ring. */
  readonly donutData = computed(() => this.overviewSegments().filter((s) => s.count > 0));


  // Chart drill-down: click a slice / point → the tickets behind it
  /** Sorted yyyy-mm keys of the closed months — the same buckets as view().trend. */
  private readonly closedMonthKeys = computed(() =>
    [
      ...new Set(
        this.tickets()
          .filter((t) => t.closed && t.closedOn)
          .map((t) => t.closedOn!.slice(0, 7)),
      ),
    ].sort(),
  );

  private closedInTrendMonth(index: number): Ticket[] {
    const key = this.closedMonthKeys()[index];
    return key ? this.tickets().filter((t) => t.closed && t.closedOn?.startsWith(key)) : [];
  }

  onOverviewPointClick(args: ChartPointArgs): void {
    const seg = this.donutData()[chartPointIndex(args)];
    if (!seg) return;
    const segment = OVERVIEW_SEGMENT_BY_LABEL[seg.label];
    if (!segment) return;
    let tickets: Ticket[];
    if (segment === 'closed') {
      tickets = this.tickets().filter((t) => t.closed);
    } else {
      const riskIds = this.riskTicketIds();
      const staleIds = this.overdueByAge().stale;
      const ids = new Set(
        this.dueAgenda()
          .filter((item) => overviewSegmentOf(item, riskIds, staleIds) === segment)
          .map((item) => item.id),
      );
      tickets = this.tickets().filter((t) => ids.has(t.id));
    }
    this.chartDrill.openTickets(`งานของ${this.who()} · ${seg.label}`, tickets);
  }

  /** The «กำลังทำ» KPI → the In Progress / Reopened tickets it counts. */
  openActiveWip(): void {
    const ids = new Set(
      this.view()
        .openWork.filter((item) => item.status === 'In Progress' || item.status === 'Reopened')
        .map((item) => item.id),
    );
    this.chartDrill.openTickets(
      'ใบที่กำลังทำ (In Progress / Reopened)',
      this.tickets().filter((t) => ids.has(t.id)),
      { emptyText: 'ตอนนี้ไม่มีใบที่กำลังทำ' },
    );
  }

  /** The «ปิดสมบูรณ์แล้ว» KPI → the closed tickets (same set as view().closedCount). */
  openClosedTickets(): void {
    this.chartDrill.openTickets(
      'ใบที่ปิดสมบูรณ์แล้ว',
      this.tickets().filter((t) => t.closed),
      { emptyText: 'ยังไม่มีใบที่ปิด' },
    );
  }

  /** The «เลยกำหนด / เสี่ยง» KPI → the open tickets it counts. */
  openOverdueOrRisk(): void {
    this.chartDrill.openTickets('ใบที่เลยกำหนด / เสี่ยง', this.overdueOrRiskTickets(), {
      emptyText: 'ไม่มีใบที่เลยกำหนดหรือเสี่ยง',
    });
  }

  onTrendPointClick(args: ChartPointArgs): void {
    const idx = chartPointIndex(args);
    const point = this.view().trend[idx];
    if (!point) return;
    this.chartDrill.openTickets(`ใบงานที่ปิดเดือน ${point.month}`, this.closedInTrendMonth(idx), {
      note: `ดัชนีเดือนนี้ ${point.index}`,
    });
  }

  /** Sparkline = trend months + «ปัจจุบัน» (score over all closed tickets). */
  onSparkPointClick(args: ChartPointArgs): void {
    const idx = chartPointIndex(args);
    if (idx < 0) return;
    if (idx < this.view().trend.length) {
      this.onTrendPointClick(args);
      return;
    }
    this.chartDrill.openTickets(
      `ใบงานที่ปิดทั้งหมดของ${this.who()}`,
      this.tickets().filter((t) => t.closed),
      { note: `ดัชนีปัจจุบัน ${this.view().indexLabel}` },
    );
  }

  /** Newest first: the loaded list comes in no particular order. */
  readonly recentClosedWork = computed(() => {
    const closedOn = new Map(this.tickets().map((t) => [t.id, t.closedOn ?? ''] as const));
    return [...this.view().closedWork].sort(
      (a, b) => (closedOn.get(b.id) ?? '').localeCompare(closedOn.get(a.id) ?? '') || a.id.localeCompare(b.id),
    );
  });

  /** Open tickets without an estimate: they cannot be taken off the quota. */
  openNoEstimate(): void {
    const ids = new Set(this.view().openWork.filter((item) => !(item.estimateMd > 0)).map((item) => item.id));
    this.chartDrill.openTickets('ใบเปิดที่ยังไม่มีประมาณการ', this.tickets().filter((t) => ids.has(t.id)), {
      emptyText: 'ใบเปิดมีประมาณการครบแล้ว',
    });
  }
}

export interface DeliveryCheckItem {
  id: string;
  label: string;
  done: boolean;
}

function nextDeliveryAction(status: string): string {
  switch (status) {
    case 'In Progress':
    case 'Reopened':
      return 'อัปเดตความคืบหน้า / แนบ MR';
    case 'Code Review':
      return 'เร่งรีวิวหรือตอบคอมเมนต์ MR';
    case 'Ready for QA':
      return 'รอเข้าคิว QA · ตรวจหลักฐานส่งมอบ';
    case 'In QA':
      return 'ติดตามผลทดสอบ / แก้บั๊กที่ตีกลับ';
    case 'Blocked':
      return 'ระบุบล็อกเกอร์และแจ้งทีมที่เกี่ยวข้อง';
    default:
      return 'อัปเดตสถานะบนบอร์ด';
  }
}

function deliveryChecklist(status: string, hasMr: boolean): DeliveryCheckItem[] {
  const inReviewOrLater = ['Code Review', 'Ready for QA', 'In QA', 'Done'].includes(status);
  const readyForQaOrLater = ['Ready for QA', 'In QA', 'Done'].includes(status);
  return [
    { id: 'progress', label: 'งานอยู่ในมือ / อัปเดตสถานะแล้ว', done: status !== 'To Do' && status !== 'Backlog' },
    { id: 'mr', label: 'มีลิงก์ MR', done: hasMr || inReviewOrLater },
    { id: 'review', label: 'ผ่าน / อยู่ขั้น Code Review ขึ้นไป', done: inReviewOrLater },
    { id: 'qa', label: 'พร้อมหรืออยู่ขั้น QA', done: readyForQaOrLater },
  ];
}

const STALE_SLICE_LABEL = `ค้างนานเกิน ${STALE_OVERDUE_DAYS} วัน`;

type OverviewSegment = 'closed' | 'progress' | 'review' | 'risk' | 'stale' | 'backlog';

/** Labels of the overview donut slices → the bucket that slice counts. */
const OVERVIEW_SEGMENT_BY_LABEL: Record<string, OverviewSegment> = {
  'ปิดสมบูรณ์': 'closed',
  'กำลังพัฒนา (ตามแผน)': 'progress',
  'กำลังพัฒนา': 'progress',
  'รอตรวจ / QA': 'review',
  'เสี่ยง / เลยกำหนด': 'risk',
  [STALE_SLICE_LABEL]: 'stale',
  'รอเริ่ม': 'backlog',
  'รอเริ่ม (Backlog)': 'backlog',
};

/**
 * Which overview donut slice an open agenda item falls in (risk first). Months-late tickets get
 * their own slice: they are neither on plan nor waiting to start.
 */
function overviewSegmentOf(
  item: { id: string; status: string },
  riskIds: ReadonlySet<string>,
  staleIds: ReadonlySet<string>,
): Exclude<OverviewSegment, 'closed'> {
  if (riskIds.has(item.id)) return 'risk';
  if (staleIds.has(item.id)) return 'stale';
  if (item.status === 'Code Review' || item.status === 'Ready for QA' || item.status === 'In QA') return 'review';
  if (item.status === 'In Progress' || item.status === 'Reopened') return 'progress';
  return 'backlog';
}
