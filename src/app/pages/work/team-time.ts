import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { dayOffBook } from '../../../../shared/domain/person-calendar';
import { dailyTimeLogFrom, mustLogTime } from '../../../../shared/domain/time-log';
import { ApiClient, TeamTimeResponse } from '../../core/api-client';
import { pageName } from '../../core/page-name';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { mondayOfWeek, shiftIsoDay } from '../../core/work-views';
import { todayInBangkok } from '../../core/workflow';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import {
  EmptyStateComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  ScopeLinkComponent,
  SectionCardComponent,
  formatDateOnly,
  lookupTeamName,
} from '../../shared/ui';
import { dayOffNote, weekdayLabel } from '../person-calendar/calendar-labels';
import { DayDrawerComponent, DrawerDay } from '../person-calendar/day-drawer';

/** Hours logged by the team, week by week. A person's own month is their calendar (/me/time). */
@Component({
  selector: 'app-team-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DayDrawerComponent,
    EmptyStateComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    ScopeLinkComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfMessageComponent,
  ],
  templateUrl: './team-time.html',
  styleUrl: './team-time.scss',
})
export class TeamTimePage {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly workspace = inject(WorkspaceFilter);

  protected readonly weekMonday = signal<string>(mondayOfWeek(todayInBangkok()));
  protected readonly weekFriday = computed(() => shiftIsoDay(this.weekMonday(), 4));
  protected readonly isCurrentWeek = computed(
    () => this.weekMonday() === mondayOfWeek(todayInBangkok()),
  );

  private readonly periodRange = computed(() => ({ from: this.weekMonday(), to: this.weekFriday() }));

  protected readonly loading = signal(false);
  private readonly rawData = signal<TeamTimeResponse | null>(null);
  protected readonly data = computed<TeamTimeResponse | null>(() => {
    const res = this.rawData();
    if (!res) return null;
    const allowedIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    if (this.workspace.hasActiveFilter()) {
      return { ...res, rows: res.rows.filter((r) => allowedIds.has(r.personId)) };
    }
    return res;
  });
  private readonly selectedKey = signal<{ personId: string; date: string } | null>(null);
  protected readonly drawerOpen = signal(false);
  /** The chosen day as the table shows it now, so its hours change after logging more. */
  protected readonly drawerDay = computed<DrawerDay | null>(() => {
    const key = this.selectedKey();
    const matrix = this.data();
    const row = matrix?.rows.find((r) => r.personId === key?.personId);
    const day = row?.days.find((d) => d.date === key?.date);
    if (!matrix || !row || !day) return null;
    return {
      personId: row.personId,
      nickname: row.nickname,
      date: day.date,
      hours: day.hours,
      target: this.targetFor(row.personId, day.date, matrix.hoursPerDayTarget),
      ticketIds: day.ticketIds,
      hasGit: day.hasGitlabActivity,
      offNote: this.dayOffTitle(row.personId, day.date),
      due: [],
    };
  });

  protected readonly pageName = pageName;
  protected readonly weekdayLabel = weekdayLabel;
  /** Names the team on screen, and mentions the R&D daily-log rule only when someone here is on that track. */
  protected readonly pageDescription = computed(() => {
    const teamId = this.workspace.teamId() || this.workspace.selfTeamId();
    const teamName = teamId ? lookupTeamName(teamId, this.scorecard.teams()) : '';
    const people = this.workspace.applyToPeople(this.scorecard.people());
    const hasDailyLog = people.some((person) => dailyTimeLogFrom(person.track) !== null);
    const teamBit = teamName ? `ทีม ${teamName}` : 'ทีมที่เลือก';
    const rule = hasDailyLog
      ? ' · คนสาย R&D ในหน้านี้ลงรายวันเทียบเกณฑ์ 6 ชม./วัน ตั้งแต่ 1 ม.ค. 2027'
      : '';
    return `ตารางชั่วโมงลงงานจันทร์–ศุกร์ของ${teamBit}${rule} · กดช่องเพื่อดูรายละเอียดของวัน`;
  });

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

  /** Weekends, company holidays and leave: what is still expected of each person each day. */
  private readonly dayOff = computed(() => dayOffBook(this.scorecard.holidays(), this.scorecard.leaves()));

  private readonly tracks = computed(() => new Map(this.scorecard.roster().map((p) => [p.id, p.track] as const)));

  protected holidayName(date: string): string | null {
    return this.dayOff().holidayName(date);
  }

  protected targetFor(personId: string, date: string, target: number): number {
    const track = this.tracks().get(personId);
    return mustLogTime(track, date) ? this.dayOff().targetHours(personId, date, target) : 0;
  }

  /** "หยุด" / "ลา" / "ลาครึ่งวัน" for a day with no hours expected (or fewer), else ''. */
  protected dayOffLabel(personId: string, date: string): string {
    if (this.holidayName(date)) return 'หยุด';
    const leave = this.dayOff().leaveOn(personId, date);
    if (!leave) return '';
    return leave.fraction >= 1 ? 'ลา' : 'ลาครึ่งวัน';
  }

  protected dayOffTitle(personId: string, date: string): string {
    return dayOffNote({ holiday: this.holidayName(date), leave: this.dayOff().leaveOn(personId, date) });
  }

  protected cellClass(hours: number, target: number): string {
    if (target <= 0) return hours > 0 ? 'cell cell--ok' : 'cell cell--off';
    if (hours <= 0) return 'cell cell--empty';
    if (hours + 0.01 < target) return 'cell cell--warn';
    return 'cell cell--ok';
  }

  protected openCell(row: TeamTimeResponse['rows'][number], day: TeamTimeResponse['rows'][number]['days'][number]): void {
    this.selectedKey.set({ personId: row.personId, date: day.date });
    this.drawerOpen.set(true);
  }

  protected displayDate(raw: string): string {
    return formatDateOnly(raw);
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
