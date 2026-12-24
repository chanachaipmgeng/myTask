import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ApiClient, TeamTimeResponse } from '../../core/api-client';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { currentSession } from '../../core/session';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { mondayOfWeek, shiftIsoDay } from '../../core/work-views';
import { todayInBangkok } from '../../core/workflow';
import { leaveDayFraction, leaveTypeLabel } from '../../../../shared/domain/leaves';
import { ticketsToLogTimeOn } from '../../../../shared/domain/time-log';
import { DataSourceNoticeComponent, FilterChipsComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, ScopeLinkComponent, SectionCardComponent, StatusBadgeComponent, formatDateOnly } from '../../shared/ui';
import { SfDialogComponent, SfDialogOptions } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfScheduleComponent, SfScheduleOptions } from '../../shared/sf/sf-schedule/sf-schedule';
import { CellClickEventArgs, EventClickArgs, EventRenderedArgs, EventSettingsModel, NavigatingEventArgs, PopupOpenEventArgs } from '@syncfusion/ej2-angular-schedule';
import { FormFieldComponent } from '../../shared/ui/form-field/form-field';
import { TicketTimeFormComponent } from '../../shared/ui/ticket-time-form/ticket-time-form';

@Component({
  selector: 'app-team-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataSourceNoticeComponent,
    FilterChipsComponent,
    FormFieldComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    ScopeLinkComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfMessageComponent,
    SfScheduleComponent,
    StatusBadgeComponent,
    TicketTimeFormComponent,
  ],
  templateUrl: './team-time.html',
  styleUrl: './team-time.scss',
})
export class TeamTimePage {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly route = inject(ActivatedRoute);
  private readonly workspace = inject(WorkspaceFilter);

  private readonly routeScope = toSignal(
    this.route.data.pipe(map((d) => (d['scope'] === 'mine' ? 'mine' : 'team'))),
    { initialValue: 'team' as 'mine' | 'team' },
  );
  protected readonly scope = computed<'mine' | 'team'>(() =>
    this.routeScope() === 'mine' || effectiveRole() === 'member' ? 'mine' : 'team',
  );

  protected readonly weekMonday = signal<string>(mondayOfWeek(todayInBangkok()));
  protected readonly weekFriday = computed(() => shiftIsoDay(this.weekMonday(), 4));
  protected readonly isCurrentWeek = computed(
    () => this.weekMonday() === mondayOfWeek(todayInBangkok()),
  );

  /** Active date for Syncfusion Schedule in personal (/me/time) mode. */
  protected readonly scheduleDate = signal<Date>(new Date(`${todayInBangkok()}T12:00:00`));
  protected readonly isCurrentMonth = computed(() => {
    const d = this.scheduleDate();
    const now = todayInBangkok();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === now.slice(0, 7);
  });
  protected readonly periodRange = computed(() => {
    if (this.scope() === 'mine') {
      const d = this.scheduleDate();
      const y = d.getFullYear();
      const m = d.getMonth();
      return {
        from: this.toIsoDate(new Date(y, m, 1)),
        to: this.toIsoDate(new Date(y, m + 1, 0)),
      };
    }
    return { from: this.weekMonday(), to: this.weekFriday() };
  });

  protected readonly loading = signal(false);
  private readonly rawData = signal<TeamTimeResponse | null>(null);
  protected readonly data = computed<TeamTimeResponse | null>(() => {
    const res = this.rawData();
    if (!res) return null;
    if (this.scope() === 'mine') {
      return this.filterSelf(res);
    }
    const allowedIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    if (this.workspace.hasActiveFilter()) {
      return { ...res, rows: res.rows.filter((r) => allowedIds.has(r.personId)) };
    }
    return res;
  });
  private readonly selectedKey = signal<{ personId: string; date: string } | null>(null);
  protected readonly drawerOpen = signal(false);
  protected readonly asideTab = signal<'short' | 'logged' | 'off'>('short');

  protected readonly drawerOptions: SfDialogOptions = {
    width: '480px',
    isModal: true,
    showCloseIcon: true,
    allowDragging: false,
    closeOnEscape: true,
    cssClass: 'app-right-drawer',
    fullscreenOnMobile: true,
  };

  protected readonly drawerTitle = computed(() => {
    const sel = this.selectedCell();
    if (!sel) return 'รายละเอียดการลงเวลา';
    return `${this.weekdayLabel(sel.date)} (${formatDateOnly(sel.date)}) · ${sel.nickname}`;
  });

  protected readonly selectedCellTarget = computed(() => {
    const sel = this.selectedCell();
    const matrix = this.data();
    if (!sel || !matrix) return 6;
    return this.targetFor(sel.personId, sel.date, matrix.hoursPerDayTarget);
  });

  protected readonly selectedCellStatus = computed(() => {
    const sel = this.selectedCell();
    const matrix = this.data();
    if (!sel || !matrix) return { label: '', tone: 'secondary' as const };
    return this.myDayStatus(sel.personId, sel, matrix.hoursPerDayTarget);
  });

  protected openDayDrawer(personId: string, date: string): void {
    this.selectedKey.set({ personId, date });
    this.drawerOpen.set(true);
  }

  protected closeDayDrawer(): void {
    this.drawerOpen.set(false);
  }

  protected setAsideTab(tab: string): void {
    if (tab === 'short' || tab === 'logged' || tab === 'off') {
      this.asideTab.set(tab);
    }
  }
  /** The chosen day as the table/calendar shows it now, so its hours change after logging more. */
  protected readonly selectedCell = computed(() => {
    const key = this.selectedKey();
    if (!key) return null;
    const row = this.data()?.rows.find((r) => r.personId === key.personId);
    const day = row?.days.find((d) => d.date === key.date);
    if (row && day) return { personId: row.personId, nickname: row.nickname, ...day };
    if (this.scope() === 'mine' && row) {
      return {
        personId: row.personId,
        nickname: row.nickname,
        date: key.date,
        hours: 0,
        ticketIds: [] as string[],
        hasGitlabActivity: false,
      };
    }
    return null;
  });

  private readonly selfId = computed(() => currentSession()?.person.id ?? currentViewer().id);
  private readonly today = todayInBangkok();
  /** Hours go in under the name of the person signed in, so only on their own row and not ahead of time. */
  protected readonly canLogHere = computed(() => {
    const cell = this.selectedCell();
    return (
      !!cell &&
      cell.personId === this.selfId() &&
      cell.date <= this.today &&
      ['admin', 'lead', 'member'].includes(effectiveRole())
    );
  });
  protected readonly writeback = computed(() => this.data()?.writeback === true);
  private readonly loggableTickets = computed(() => {
    const cell = this.selectedCell();
    return cell && this.canLogHere() ? ticketsToLogTimeOn(this.scorecard.tickets(), cell.personId, cell.date) : [];
  });
  protected readonly loggableItems = computed(() =>
    this.loggableTickets().map((t) => ({ value: t.id, text: `${t.id} · ${t.title || t.module}${t.closed ? ' (ปิดแล้ว)' : ''}` })),
  );
  private readonly pickedTicketId = signal('');
  protected readonly logTicketId = computed(() => {
    const items = this.loggableItems();
    return items.find((i) => i.value === this.pickedTicketId())?.value ?? items[0]?.value ?? '';
  });

  protected pickTicket(id: string | null): void {
    this.pickedTicketId.set(id ?? '');
  }

  protected readonly title = computed(() =>
    pageName(this.scope() === 'mine' ? 'me-time' : 'gt-team-time'),
  );
  protected readonly description = computed(() =>
    this.scope() === 'mine'
      ? 'กดวันบนปฏิทินหรือรายการด้านขวา เพื่อเปิด Drawer ดูใบงานและลงชั่วโมงลง myProject'
      : 'ตารางชั่วโมงลงงานจันทร์–ศุกร์ของทีม เทียบเกณฑ์ 6 ชม./วัน · กดช่องเพื่อเปิด Drawer ดูรายละเอียด',
  );

  protected readonly summaryStats = computed(() => {
    const matrix = this.data();
    const rows = matrix?.rows ?? [];
    const memberCount = rows.length;
    const totalHours = Math.round(rows.reduce((s, r) => s + r.totalHours, 0) * 100) / 100;
    const loggedPeopleCount = rows.filter((r) => r.totalHours > 0).length;
    const gitActiveDays = rows.reduce(
      (sum, row) => sum + row.days.filter((d) => d.hasGitlabActivity).length,
      0,
    );
    return { memberCount, totalHours, loggedPeopleCount, gitActiveDays };
  });

  /** The person's own week: hours expected so far, days that have them and days still short. */
  protected readonly myWeek = computed(() => {
    const matrix = this.data();
    const row = matrix?.rows[0];
    if (!matrix || !row) return { expected: 0, fullDays: 0, shortDays: 0 };
    const due = row.days
      .filter((d) => d.date <= this.today)
      .map((d) => ({ hours: d.hours, target: this.targetFor(row.personId, d.date, matrix.hoursPerDayTarget) }))
      .filter((d) => d.target > 0);
    const fullDays = due.filter((d) => d.hours + 0.01 >= d.target).length;
    return {
      expected: Math.round(due.reduce((sum, d) => sum + d.target, 0) * 100) / 100,
      fullDays,
      shortDays: due.length - fullDays,
    };
  });

  private readonly ticketTitles = computed(
    () => new Map(this.scorecard.tickets().map((t) => [t.id, t.title?.trim() || t.module || t.id] as const)),
  );

  protected ticketTitle(id: string): string {
    return this.ticketTitles().get(id) ?? '';
  }

  protected readonly myScheduleOptions: SfScheduleOptions = {
    id: 'my-time-schedule-v1',
    cssClass: 'my-time-schedule',
    height: '620px',
    currentView: 'Month',
    views: ['Month', 'Agenda'],
    firstDayOfWeek: 1,
    rowAutoHeight: true,
    readonly: false,
    allowDragAndDrop: false,
    allowResizing: false,
    showQuickInfo: false,
  };

  protected readonly myScheduleEventSettings = computed<EventSettingsModel>(() => {
    const matrix = this.data();
    const me = matrix?.rows[0];
    if (!matrix || !me || this.scope() !== 'mine') {
      return { dataSource: [] };
    }
    const events: Record<string, unknown>[] = [];
    for (const cell of me.days) {
      const start = new Date(`${cell.date}T00:00:00`);
      const end = new Date(`${shiftIsoDay(cell.date, 1)}T00:00:00`);
      const holiday = this.holidayName(cell.date);
      const offTitle = this.dayOffTitle(me.personId, cell.date);
      const target = this.targetFor(me.personId, cell.date, matrix.hoursPerDayTarget);

      if (holiday) {
        events.push({
          Id: `hol-${cell.date}`,
          Subject: `วันหยุด · ${holiday}`,
          StartTime: start,
          EndTime: end,
          IsAllDay: true,
          DateKey: cell.date,
          Kind: 'holiday',
          Color: '#e11d48',
          HasGit: cell.hasGitlabActivity,
        });
      } else if (offTitle) {
        events.push({
          Id: `leave-${cell.date}`,
          Subject: offTitle,
          StartTime: start,
          EndTime: end,
          IsAllDay: true,
          DateKey: cell.date,
          Kind: 'leave',
          Color: '#7c3aed',
          HasGit: cell.hasGitlabActivity,
        });
      }

      if (cell.hours > 0) {
        const isOk = target <= 0 || cell.hours + 0.01 >= target;
        const ticketSummary = cell.ticketIds.length
          ? ` · ${cell.ticketIds.slice(0, 2).join(', ')}${cell.ticketIds.length > 2 ? ` +${cell.ticketIds.length - 2}` : ''}`
          : '';
        events.push({
          Id: `log-${cell.date}`,
          Subject: `${cell.hours}${target > 0 ? `/${target}` : ''} ชม.${ticketSummary}`,
          StartTime: start,
          EndTime: end,
          IsAllDay: true,
          DateKey: cell.date,
          Kind: isOk ? 'ok' : 'warn',
          Color: isOk ? '#10b981' : '#d97706',
          HasGit: cell.hasGitlabActivity,
          TicketIds: cell.ticketIds,
        });
      } else if (target > 0 && cell.date <= this.today) {
        events.push({
          Id: `miss-${cell.date}`,
          Subject: `ยังไม่ลง (0/${target} ชม.)`,
          StartTime: start,
          EndTime: end,
          IsAllDay: true,
          DateKey: cell.date,
          Kind: 'missing',
          Color: '#64748b',
          HasGit: cell.hasGitlabActivity,
        });
      }
    }
    return { dataSource: events };
  });

  protected onScheduleNavigating(args: NavigatingEventArgs): void {
    if (args.action === 'date' && args.currentDate) {
      const next = new Date(args.currentDate);
      const prevYm = `${this.scheduleDate().getFullYear()}-${this.scheduleDate().getMonth()}`;
      const nextYm = `${next.getFullYear()}-${next.getMonth()}`;
      this.scheduleDate.set(next);
      if (prevYm !== nextYm) {
        this.selectedKey.set(null);
        void this.reload();
      }
    }
  }

  protected onSchedulePopupOpen(args: PopupOpenEventArgs): void {
    args.cancel = true;
  }

  protected onScheduleCellClick(args: CellClickEventArgs): void {
    args.cancel = true;
    if (args.startTime) {
      this.openDayDrawer(this.selfId(), this.toIsoDate(args.startTime));
    }
  }

  protected onScheduleEventClick(args: EventClickArgs): void {
    args.cancel = true;
    const raw = Array.isArray(args.event) ? args.event[0] : args.event;
    const dateKey = (raw as Record<string, unknown> | undefined)?.['DateKey'];
    if (typeof dateKey === 'string' && dateKey) {
      this.openDayDrawer(this.selfId(), dateKey);
    }
  }

  protected onScheduleEventRendered(args: EventRenderedArgs): void {
    const color = String((args.data as Record<string, unknown>)?.['Color'] ?? '');
    if (color && args.element) {
      args.element.style.backgroundColor = color;
      args.element.style.borderColor = color;
    }
  }

  private toIsoDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  protected isWeekend(date: string): boolean {
    const dow = new Date(`${date}T12:00:00`).getDay();
    return dow === 0 || dow === 6;
  }

  protected myDayStatus(
    personId: string,
    cell: { date: string; hours: number },
    baseTarget: number,
  ): { label: string; tone: 'success' | 'warning' | 'violet' | 'coral' | 'secondary' } {
    const off = this.dayOffLabel(personId, cell.date);
    if (this.holidayName(cell.date)) return { label: off || 'วันหยุด', tone: 'coral' };
    if (off) return { label: off, tone: 'violet' };
    const target = this.targetFor(personId, cell.date, baseTarget);
    if (cell.hours + 0.01 >= target && target > 0) return { label: 'ครบเป้า', tone: 'success' };
    if (cell.date > this.today) return { label: cell.hours > 0 ? 'ลงล่วงหน้า' : 'ยังไม่ถึง', tone: 'secondary' };
    if (cell.hours > 0) return { label: `ขาด ${(Math.round((target - cell.hours) * 10) / 10)} ชม.`, tone: 'warning' };
    return { label: 'ยังไม่ลง', tone: 'warning' };
  }

  protected readonly myAsideLists = computed(() => {
    const matrix = this.data();
    const me = matrix?.rows[0];
    if (!matrix || !me || this.scope() !== 'mine') {
      return { short: [], logged: [], off: [] };
    }
    type AsideItem = {
      personId: string;
      date: string;
      dayLabel: string;
      hours: number;
      target: number;
      ticketCount: number;
      hasGit: boolean;
      statusLabel: string;
      statusTone: 'success' | 'warning' | 'violet' | 'coral' | 'secondary';
      subtitle: string;
    };
    const short: AsideItem[] = [];
    const logged: AsideItem[] = [];
    const off: AsideItem[] = [];

    for (const cell of me.days) {
      const target = this.targetFor(me.personId, cell.date, matrix.hoursPerDayTarget);
      const status = this.myDayStatus(me.personId, cell, matrix.hoursPerDayTarget);
      const offTitle = this.dayOffTitle(me.personId, cell.date);
      const base: AsideItem = {
        personId: me.personId,
        date: cell.date,
        dayLabel: this.weekdayLabel(cell.date),
        hours: cell.hours,
        target,
        ticketCount: cell.ticketIds.length,
        hasGit: cell.hasGitlabActivity,
        statusLabel: status.label,
        statusTone: status.tone,
        subtitle: offTitle || (cell.ticketIds.length ? cell.ticketIds.join(', ') : `${cell.hours} / ${target} ชม.`),
      };
      if (offTitle) off.push(base);
      if (cell.hours > 0) logged.push(base);
      if (target > 0 && cell.date <= this.today && cell.hours + 0.01 < target) {
        short.push(base);
      }
    }
    short.reverse();
    logged.reverse();
    return { short, logged, off };
  });

  protected readonly asideTabs = computed(() => {
    const lists = this.myAsideLists();
    return [
      { id: 'short', label: 'ยังไม่ครบ', count: lists.short.length },
      { id: 'logged', label: 'ลงแล้ว', count: lists.logged.length },
      { id: 'off', label: 'ลา/หยุด', count: lists.off.length },
    ];
  });

  protected readonly dayTotals = computed<number[]>(() => {
    const matrix = this.data();
    if (!matrix) return [];
    return matrix.days.map((_, idx) => {
      const sum = matrix.rows.reduce((acc, row) => acc + (row.days[idx]?.hours ?? 0), 0);
      return Math.round(sum * 100) / 100;
    });
  });

  /** สัปดาห์นี้ยังไม่มีชั่วโมงลงเลย (ว่างจริง ไม่ใช่โหลดค้าง) */
  protected readonly isEmptyWeek = computed(() => {
    const matrix = this.data();
    if (!matrix || this.loading()) return false;
    if (!matrix.rows.length) return true;
    return matrix.rows.every((row) => row.totalHours <= 0);
  });

  constructor() {
    void this.scorecard.whenReady().then(() => this.reload());
    effect(() => {
      this.scope();
      this.selectedKey.set(null);
    });
  }

  protected shiftWeek(deltaWeeks: number): void {
    this.weekMonday.update((m) => shiftIsoDay(m, deltaWeeks * 7));
    this.selectedKey.set(null);
    void this.reload();
  }

  protected readonly searchingRecent = signal(false);

  protected async jumpToLatestLoggedWeek(): Promise<void> {
    if (!this.scorecard.usingApi() || this.searchingRecent()) return;
    this.searchingRecent.set(true);
    try {
      let probeMonday = shiftIsoDay(this.weekMonday(), -7);
      for (let i = 0; i < 8; i++) {
        const probeFriday = shiftIsoDay(probeMonday, 4);
        const res = await this.api.getTeamTime(probeMonday, probeFriday, false);
        const hasHours = (res?.rows ?? []).some((r) => r.totalHours > 0);
        if (hasHours) {
          this.weekMonday.set(probeMonday);
          this.selectedKey.set(null);
          this.rawData.set(res);
          this.notice.info(`ข้ามไปยังสัปดาห์ ${formatDateOnly(probeMonday)} → ${formatDateOnly(probeFriday)} ที่มีข้อมูลลงเวลา`);
          return;
        }
        probeMonday = shiftIsoDay(probeMonday, -7);
      }
      this.notice.info('ไม่พบชั่วโมงลงเวลาย้อนหลังใน 8 สัปดาห์ที่ผ่านมา');
    } catch (err) {
      this.notice.warning(err instanceof Error ? err.message : String(err), 'ค้นหาสัปดาห์ล่าสุดไม่สำเร็จ');
    } finally {
      this.searchingRecent.set(false);
    }
  }

  protected goToCurrentWeek(): void {
    const current = mondayOfWeek(todayInBangkok());
    if (this.weekMonday() === current) {
      void this.reload();
      return;
    }
    this.weekMonday.set(current);
    this.selectedKey.set(null);
    void this.reload();
  }

  /** Bumped per reload so a slow answer for an older week never overwrites a newer one. */
  private reloadSeq = 0;

  /**
   * Two calls: hours first without GitLab dots (myProject only, fast), then the same week with the
   * dots (one GitLab call per person, slow when cold) swapped in when it arrives.
   */
  protected async reload(): Promise<void> {
    const seq = ++this.reloadSeq;
    const { from, to } = this.periodRange();
    this.loading.set(true);
    if (!this.scorecard.usingApi()) {
      this.rawData.set(this.offlineMatrix());
      this.loading.set(false);
      return;
    }
    // The GitLab dots are optional: a failure keeps the hours already shown.
    const withDots = this.api.getTeamTime(from, to, true).catch(() => null);
    try {
      const res = await this.api.getTeamTime(from, to, false);
      if (seq !== this.reloadSeq) return;
      this.rawData.set(res ?? this.offlineMatrix());
    } catch (err) {
      if (seq !== this.reloadSeq) return;
      this.notice.warning(err instanceof Error ? err.message : String(err), 'โหลดเวลาทีมไม่สำเร็จ');
      this.rawData.set(this.offlineMatrix());
    } finally {
      if (seq === this.reloadSeq) this.loading.set(false);
    }
    const full = await withDots;
    if (seq === this.reloadSeq && full) this.rawData.set(full);
  }

  /** Company holiday name by date. */
  private readonly holidayByDate = computed(
    () => new Map(this.scorecard.holidays().map((h) => [h.date, h.name] as const)),
  );

  /** Leave per person and date: share of the day off (0–1) and its label. */
  private readonly leaveByKey = computed(() => {
    const map = new Map<string, { fraction: number; label: string }>();
    for (const leave of this.scorecard.leaves()) {
      const key = `${leave.userId}|${String(leave.leaveDate).slice(0, 10)}`;
      const fraction = Math.min(1, (map.get(key)?.fraction ?? 0) + leaveDayFraction(leave.deductMd));
      map.set(key, { fraction, label: leaveTypeLabel(leave.leaveType) });
    }
    return map;
  });

  protected holidayName(date: string): string | null {
    return this.holidayByDate().get(date) ?? null;
  }

  /** Hours expected that day: none on weekends/holidays, less on (half-)leave. */
  protected targetFor(personId: string, date: string, target: number): number {
    if (this.isWeekend(date) || this.holidayByDate().has(date)) return 0;
    const leave = this.leaveByKey().get(`${personId}|${date}`);
    return leave ? Math.max(0, target * (1 - leave.fraction)) : target;
  }

  /** "หยุด" / "ลา" / "ลาครึ่งวัน" for a day with no hours expected (or fewer), else ''. */
  protected dayOffLabel(personId: string, date: string): string {
    if (this.holidayByDate().has(date)) return 'หยุด';
    const leave = this.leaveByKey().get(`${personId}|${date}`);
    if (!leave) return '';
    return leave.fraction >= 1 ? 'ลา' : 'ลาครึ่งวัน';
  }

  protected dayOffTitle(personId: string, date: string): string {
    const holiday = this.holidayByDate().get(date);
    if (holiday) return `วันหยุดบริษัท: ${holiday}`;
    const leave = this.leaveByKey().get(`${personId}|${date}`);
    return leave ? `${leave.label}${leave.fraction < 1 ? ' (ครึ่งวัน)' : ''}` : '';
  }

  protected cellClass(hours: number, target: number): string {
    if (target <= 0) return hours > 0 ? 'cell cell--ok' : 'cell cell--off';
    if (hours <= 0) return 'cell cell--empty';
    if (hours + 0.01 < target) return 'cell cell--warn';
    return 'cell cell--ok';
  }

  protected openCell(row: TeamTimeResponse['rows'][number], day: TeamTimeResponse['rows'][number]['days'][number]): void {
    this.openDayDrawer(row.personId, day.date);
  }

  protected openTicket(id: string): void {
    this.ticketDetail.open(id);
  }

  protected weekdayLabel(date: string): string {
    const d = new Date(`${date}T12:00:00`);
    const names = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${names[d.getDay()]} ${day}/${month}`;
  }

  protected displayDate(raw: string): string {
    return formatDateOnly(raw);
  }

  private filterSelf(res: TeamTimeResponse): TeamTimeResponse {
    return { ...res, rows: res.rows.filter((r) => r.personId === this.selfId()) };
  }

  private offlineMatrix(): TeamTimeResponse {
    const { from, to } = this.periodRange();
    const days: string[] = [];
    let cursor = from;
    for (let i = 0; i < 62 && cursor <= to; i += 1) {
      days.push(cursor);
      cursor = shiftIsoDay(cursor, 1);
    }
    const people = this.scorecard.roster();
    const tickets = this.scorecard.tickets();
    const rows = people.map((person) => {
      const dayCells = days.map((date) => {
        const related = tickets.filter(
          (t) =>
            t.assigneeId === person.id &&
            String(t.closedOn || t.dueOn || '').slice(0, 10) === date &&
            t.actualMd > 0,
        );
        const hours = Math.round(related.reduce((sum, t) => sum + t.actualMd * 6, 0) * 100) / 100;
        return {
          date,
          hours,
          ticketIds: related.map((t) => t.id),
          hasGitlabActivity: false,
        };
      });
      return {
        personId: person.id,
        nickname: person.nickname,
        openprojectUserId: person.openprojectUserId ?? null,
        gitlabUsername: person.gitlabUsername ?? null,
        days: dayCells,
        totalHours: Math.round(dayCells.reduce((s, c) => s + c.hours, 0) * 100) / 100,
      };
    });
    return {
      source: 'offline',
      from,
      to,
      days,
      hoursPerDayTarget: 6,
      writeback: false,
      rows,
      errors: [],
    };
  }
}
