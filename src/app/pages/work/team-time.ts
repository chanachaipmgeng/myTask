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
import { DataSourceNoticeComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, ScopeLinkComponent, SectionCardComponent, formatDateOnly } from '../../shared/ui';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { FormFieldComponent } from '../../shared/ui/form-field/form-field';
import { TicketTimeFormComponent } from '../../shared/ui/ticket-time-form/ticket-time-form';

@Component({
  selector: 'app-team-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataSourceNoticeComponent,
    FormFieldComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    ScopeLinkComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfDropdownComponent,
    SfMessageComponent,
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
  /** The chosen day as the table shows it now, so its hours change after logging more. */
  protected readonly selectedCell = computed(() => {
    const key = this.selectedKey();
    const row = key && this.data()?.rows.find((r) => r.personId === key.personId);
    const day = row && row.days.find((d) => d.date === key.date);
    return row && day ? { personId: row.personId, nickname: row.nickname, ...day } : null;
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
      ? 'กดวันในตาราง เลือกใบงาน แล้วลงชั่วโมงที่ใช้จริงได้จากหน้านี้ · เวลาไปอยู่ใน myProject'
      : 'ตารางชั่วโมงลงงานจันทร์–ศุกร์ของทีม เทียบเกณฑ์ 6 ชม./วัน',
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
    const from = this.weekMonday();
    const to = this.weekFriday();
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
      // On one's own page today is ready to fill in without looking for its cell first.
      if (this.scope() === 'mine' && !this.selectedKey()) this.selectedKey.set({ personId: this.selfId(), date: this.today });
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

  /** Hours expected that day: none on a holiday, less on (half-)leave. */
  protected targetFor(personId: string, date: string, target: number): number {
    if (this.holidayByDate().has(date)) return 0;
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
    this.selectedKey.set({ personId: row.personId, date: day.date });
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
    const monday = this.weekMonday();
    const days: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      days.push(shiftIsoDay(monday, i));
    }
    const from = days[0]!;
    const to = days[days.length - 1]!;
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
