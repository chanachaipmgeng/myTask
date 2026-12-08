import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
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
import { KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent } from '../../shared/ui';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-team-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, SfMessageComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent],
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
    this.scope() === 'mine' ? 'ลงเวลางานของฉัน' : 'ลงเวลาทีม',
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

  protected async reload(): Promise<void> {
    this.loading.set(true);
    try {
      if (this.scorecard.usingApi()) {
        const res = await this.api.getTeamTime(this.weekMonday(), this.weekFriday());
        this.rawData.set(res ?? this.offlineMatrix());
      } else {
        this.rawData.set(this.offlineMatrix());
      }
    } catch (err) {
      this.notice.warning(err instanceof Error ? err.message : String(err), 'โหลดเวลาทีมไม่สำเร็จ');
      this.rawData.set(this.offlineMatrix());
    } finally {
      this.loading.set(false);
    }
  }

  protected cellClass(hours: number, target: number): string {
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
    return d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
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
