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
import { DataSourceNoticeComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent, formatDateOnly } from '../../shared/ui';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-team-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, SfMessageComponent, DataSourceNoticeComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent],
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
  private readonly scope = computed<'mine' | 'team'>(() =>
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
  protected readonly selectedCell = signal<{
    personId: string;
    nickname: string;
    date: string;
    hours: number;
    ticketIds: string[];
  } | null>(null);

  protected readonly title = computed(() =>
    pageName(this.scope() === 'mine' ? 'me-time' : 'gt-team-time'),
  );
  protected readonly description = computed(() =>
    this.scope() === 'mine'
      ? 'ดูชั่วโมงที่ลงใน myProject รายวัน และเปิดใบงานเพื่อ Log Time'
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
      this.selectedCell.set(null);
    });
  }

  protected shiftWeek(deltaWeeks: number): void {
    this.weekMonday.update((m) => shiftIsoDay(m, deltaWeeks * 7));
    this.selectedCell.set(null);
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
          this.selectedCell.set(null);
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
    this.selectedCell.set(null);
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
    this.selectedCell.set({
      personId: row.personId,
      nickname: row.nickname,
      date: day.date,
      hours: day.hours,
      ticketIds: day.ticketIds,
    });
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
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    return {
      ...res,
      rows: res.rows.filter((r) => r.personId === selfId),
    };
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
