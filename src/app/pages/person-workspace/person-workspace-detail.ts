import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import { ChangeDetectionStrategy, Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import { GitBranchItem, PersonGitSummary } from '../../../../shared/domain/git-branch';
import {
  ContributionDay,
  GitActivityKind,
  GitActivityRow,
  buildContributionDays,
  buildContributionHeatmap,
  gitActivityKindLabel,
} from '../../../../shared/domain/gitlab-activity';
import { filterPeopleByWorkspace } from '../../../../shared/domain/workspace-scope';
import { ApiClient } from '../../core/api-client';
import { trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { ChartDrillService } from '../../core/chart-drill.service';
import { personDashboard } from '../../core/person-dashboard';
import { canOpen } from '../../core/route-access';
import { projectDetailCommands } from '../../core/project-link';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, ticketMatchesBrowseStatus } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { trackDisplayLabel } from '../../core/models';
import { todayInBangkok } from '../../core/workflow';
import { displayDate, displayWeekdayDate } from '../../../../shared/domain/date-display';
import { leaveTypeLabel } from '../../../../shared/domain/leaves';
import { formatDateTime } from '../../shared/ui/date-format';
import {
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StaggerDirective,
  StatusBadgeComponent,
  TicketBrowseBarComponent,
  TicketCreateDialogComponent,
  workflowStatusToneMap,
} from '../../shared/ui';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfHeatmapComponent, SfHeatmapOptions } from '../../shared/sf/sf-heatmap/sf-heatmap';
import type { ICellClickEventArgs } from '@syncfusion/ej2-angular-heatmap';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';

type PersonWsTab = 'overview' | 'work' | 'tickets' | 'schedule' | 'analytics' | 'git';

const TABS: { id: PersonWsTab; text: string; icon: string }[] = [
  { id: 'overview', text: 'ภาพรวม', icon: 'e-icons e-home' },
  { id: 'work', text: 'งาน', icon: 'e-icons e-timeline-work-week' },
  { id: 'tickets', text: 'คะแนน', icon: 'e-icons e-table' },
  { id: 'schedule', text: 'ปฏิทิน', icon: 'e-icons e-timeline-today' },
  { id: 'analytics', text: 'วิเคราะห์', icon: 'e-icons e-chart' },
  { id: 'git', text: 'Git & โค้ด', icon: 'e-icons e-refresh' },
];

@Component({
  selector: 'app-person-workspace-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TabScrollerDirective,
    SfButtonComponent,
    SfDropdownComponent,
    SfHeatmapComponent,
    SfProgressComponent,
    SfGridComponent,
    RouterLink,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    KpiStatCardComponent,
    StaggerDirective,
    StatusBadgeComponent,
    TicketBrowseBarComponent,
    TicketCreateDialogComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './person-workspace-detail.html',
  styleUrl: './person-workspace.scss',
})
export class PersonWorkspaceDetailPage {
  @ViewChild('createTicketDialog') createTicketDialog?: TicketCreateDialogComponent;

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly api = inject(ApiClient, { optional: true });
  protected readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);

  protected readonly personBranches = signal<GitBranchItem[]>([]);
  protected readonly loadingPersonBranches = signal(false);
  protected readonly gitSummary = signal<PersonGitSummary | null>(null);
  protected readonly gitEvents = signal<GitActivityRow[]>([]);
  protected readonly loadingGitActivity = signal(false);
  protected readonly gitActivityMessage = signal('');
  protected readonly gitHighlightFrom = signal('');
  protected readonly gitActivityDays = signal(90);
  protected readonly tabs = TABS;
  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly activeTab = signal<PersonWsTab>('overview');

  private readonly routePersonId = toSignal(
    this.route.paramMap.pipe(map((params) => (params.get('personId') ?? '').trim())),
    { initialValue: (this.route.snapshot.paramMap.get('personId') ?? '').trim() },
  );

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const tab = params.get('tab');
      if (tab && TABS.some((t) => t.id === tab)) {
        this.activeTab.set(tab as PersonWsTab);
      }
    });
    this.browse.status.set('all');
    effect(() => {
      const pid = this.selectedPersonId();
      if (pid && this.api && this.scorecard.usingApi()) {
        void this.loadPersonBranches(pid);
        void this.loadPersonGitActivity(pid);
      } else {
        this.personBranches.set([]);
        this.gitSummary.set(null);
        this.gitEvents.set([]);
        this.gitActivityMessage.set('');
      }
    });
  }

  protected readonly contributionDays = computed<ContributionDay[]>(() =>
    buildContributionDays(this.gitEvents(), this.gitActivityDays()),
  );

  protected readonly contributionHeat = computed(() => buildContributionHeatmap(this.contributionDays()));

  protected readonly contributionHeatOptions = computed<SfHeatmapOptions>(() => {
    const weeks = this.contributionHeat().xLabels.length;
    return {
      height: '320px',
      variant: 'activity',
      showLabel: false,
      yTitle: 'วัน',
      minWidth: `${Math.max(weeks * 22, 420)}px`,
    };
  });

  /** Heatmap cell (week × weekday) → the Git events of that day — the same events the cell counts. */
  protected onContributionCellClick(args: ICellClickEventArgs): void {
    const yLabels = this.contributionHeat().yLabels;
    const day = this.contributionDays().find((d) => {
      const date = new Date(`${d.date}T12:00:00Z`);
      if (Number.isNaN(date.getTime())) return false;
      const mondayOffset = (date.getUTCDay() + 6) % 7;
      const weekStart = new Date(date);
      weekStart.setUTCDate(weekStart.getUTCDate() - mondayOffset);
      const key = weekStart.toISOString().slice(0, 10);
      return `${key.slice(8, 10)}/${key.slice(5, 7)}` === String(args.xLabel) && yLabels[mondayOffset] === String(args.yLabel);
    });
    if (!day) return;
    const events = this.gitEvents().filter((ev) => (ev.createdAt ?? '').slice(0, 10) === day.date);
    this.chartDrill.open({
      title: `กิจกรรม Git วันที่ ${displayDate(day.date)}`,
      subtitle: `${events.length.toLocaleString('th-TH')} กิจกรรม · กดรายการที่มีใบงานเพื่อเปิดรายละเอียด`,
      emptyText: 'ไม่มีกิจกรรม Git ในวันนี้',
      rows: events.map((ev) => ({
        key: ev.id,
        title: ev.detail || ev.targetLabel || this.activityKindLabel(ev.kind),
        meta: [this.activityKindLabel(ev.kind), ev.projectName, ev.targetLabel].filter(Boolean).join(' · '),
        value: ev.ticketId || undefined,
        ticketId: ev.ticketId || undefined,
      })),
    });
  }

  protected readonly recentGitEvents = computed(() => this.gitEvents().slice(0, 40));

  /** คนในขอบเขต workspace (team/track) — ใช้กับตัวสลับคน ไม่รั่วทั้งองค์กร */
  protected readonly scopedPeople = computed(() => {
    const scope = { ...this.workspace.scope(), personId: '', personIds: [] };
    return filterPeopleByWorkspace(this.scorecard.people(), scope, this.workspace.activeCycle())
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
  });

  protected readonly personSwitcherOptions = computed(() =>
    this.scopedPeople().map((p) => ({
      value: p.id,
      text: `${p.nickname} · ${p.jobTitle || p.role} (${trackDisplayLabel(p.track)})`,
    })),
  );

  protected readonly selectedPersonId = computed(() => this.routePersonId() || '');

  protected readonly selectedPerson = computed(() => {
    const id = this.selectedPersonId();
    if (!id) return null;
    return (
      this.scopedPeople().find((p) => p.id === id) ??
      this.scorecard.people().find((p) => p.id === id) ??
      null
    );
  });

  protected readonly personRow = computed(() => {
    const id = this.selectedPersonId();
    return this.scorecard.personRows().find((row) => row.id === id) ?? null;
  });

  protected readonly personTickets = computed(() => {
    const id = this.selectedPersonId();
    if (!id) return [];
    return this.scorecard.tickets().filter((t) => t.assigneeId === id);
  });

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.personTickets()));

  protected readonly browsedTickets = computed(() =>
    this.personTickets().filter((ticket) => ticketMatchesBrowseStatus(ticket, this.browse.status())),
  );

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  protected readonly openTickets = computed(() => this.personTickets().filter((t) => !t.closed));
  protected readonly closedTickets = computed(() => this.personTickets().filter((t) => t.closed));

  protected readonly recentOpen = computed(() =>
    this.openTickets()
      .slice()
      .sort((a, b) => (b.firstDueOn || b.dueOn || '').localeCompare(a.firstDueOn || a.dueOn || ''))
      .slice(0, 8),
  );

  protected readonly openWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 120 },
    { field: 'title', headerText: 'เรื่อง', width: 220 },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 90, textAlign: 'Right', format: 'N2' },
    { field: 'workflowStatus', headerText: 'สถานะ', width: 130 },
  ];
  protected readonly openWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'person-open-work-grid-v2',
    height: '280px',
    pageSize: 12,
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'person-open-work',
  });

  protected readonly closedWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'ใบงาน', width: 120 },
    { field: 'title', headerText: 'เรื่อง', width: 220 },
    { field: 'closedOnLabel', headerText: 'วันที่ปิด', width: 110 },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 100, textAlign: 'Right', format: 'N2' },
    { field: 'workflowStatus', headerText: 'สถานะ', width: 120 },
  ];
  protected readonly closedWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'person-closed-work-grid-v1',
    height: '280px',
    pageSize: 12,
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'person-closed-work',
  });
  protected readonly closedWorkRows = computed(() =>
    this.closedTickets()
      .slice()
      .sort((a, b) => (b.closedOn || '').localeCompare(a.closedOn || ''))
      .map((ticket) => ({
        id: ticket.id,
        title: ticket.title || ticket.module,
        closedOnLabel: displayDate(ticket.closedOn),
        estimateMd: ticket.estimateMd,
        workflowStatus: ticket.workflowStatus || 'Done',
      })),
  );

  protected readonly openWorkRows = computed(() =>
    this.browsedTickets().map((ticket) => ({
      id: ticket.id,
      title: ticket.title || ticket.module,
      estimateMd: ticket.estimateMd,
      workflowStatus: ticket.workflowStatus || (ticket.closed ? 'Done' : 'In Progress'),
    })),
  );

  protected readonly quotaProgress = computed(() => {
    const person = this.selectedPerson();
    const row = this.personRow();
    if (!person || !row?.quota) {
      return 0;
    }
    return Math.min(100, (person.plannedMd / Math.max(1, row.quota)) * 100);
  });

  /** Member cannot open the directory (/workspace/people) — they go back to their own page instead. */
  protected readonly canOpenDirectory = computed(() => canOpen('/workspace/people'));
  protected readonly canOpenTeamSchedule = computed(() => canOpen('/team/schedule'));

  protected clearSelectedPerson(): void {
    this.workspace.setPerson('');
    if (!this.canOpenDirectory()) {
      void this.router.navigate(['/me']);
      return;
    }
    void this.workspace.navigateWithFilter(['/workspace/people']);
  }

  // ---- แท็บปฏิทิน: วันลา/วันหยุด + ใบที่ครบกำหนด 14 วันข้างหน้า ----
  private readonly calendarWindow = computed(() => {
    const today = todayInBangkok();
    const end = new Date(`${today}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 14);
    return { from: today, to: end.toISOString().slice(0, 10) };
  });

  protected readonly calendarLeaves = computed(() => {
    const id = this.selectedPersonId();
    const { from, to } = this.calendarWindow();
    return this.scorecard
      .leaves()
      .filter((leave) => leave.userId === id && leave.leaveDate >= from && leave.leaveDate <= to)
      .slice()
      .sort((a, b) => a.leaveDate.localeCompare(b.leaveDate))
      .map((leave) => ({
        id: leave.id,
        dateLabel: displayWeekdayDate(leave.leaveDate),
        typeLabel: leaveTypeLabel(leave.leaveType),
        dayLabel: leave.deductMd > 0 && leave.deductMd < 1 ? 'ครึ่งวัน' : 'เต็มวัน',
      }));
  });

  protected readonly calendarHolidays = computed(() => {
    const { from, to } = this.calendarWindow();
    return this.scorecard
      .holidays()
      .filter((h) => h.date >= from && h.date <= to)
      .map((h) => ({ ...h, dateLabel: displayWeekdayDate(h.date) }));
  });

  protected readonly calendarDue = computed(() => {
    const { from, to } = this.calendarWindow();
    return this.openTickets()
      .map((ticket) => ({ ticket, due: ticket.dueOn || ticket.firstDueOn || '' }))
      .filter((row) => row.due && row.due >= from && row.due <= to)
      .sort((a, b) => a.due.localeCompare(b.due))
      .map((row) => ({
        id: row.ticket.id,
        title: row.ticket.title || row.ticket.module,
        dueLabel: displayWeekdayDate(row.due),
        status: row.ticket.workflowStatus || 'In Progress',
      }));
  });

  // ---- แท็บวิเคราะห์: ใช้ personDashboard ชุดเดียวกับ /people/:id ----
  protected readonly analyticsView = computed(() => {
    const person = this.scorecard.roster().find((item) => item.id === this.selectedPersonId());
    return personDashboard(person, this.scorecard.tickets(), {
      weights: trackWeights(),
      quota: person ? weeklyQuotas()[person.level] : undefined,
      serverScore: person ? this.scorecard.serverPersonScoreFor(person.id) : undefined,
    });
  });

  protected readonly analyticsTrend = computed(() => this.analyticsView().trend.slice(-6));

  protected selectPerson(personId: string): void {
    if (!personId) {
      this.clearSelectedPerson();
      return;
    }
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }

  protected setTab(tab: PersonWsTab): void {
    this.activeTab.set(tab);
    if (tab !== 'git') {
      this.gitHighlightFrom.set('');
    }
    // Keep ?tab in the URL so reload / share / back returns to the same tab.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'overview' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** จากแท็บคะแนน → แท็บ Git พร้อมไฮไลต์ช่วง ~30 วัน */
  protected jumpToGitForScore(): void {
    const from = new Date();
    from.setUTCDate(from.getUTCDate() - 30);
    this.gitHighlightFrom.set(from.toISOString().slice(0, 10));
    this.setTab('git');
  }

  protected activityKindLabel(kind: GitActivityKind): string {
    return gitActivityKindLabel(kind);
  }

  protected activityIcon(kind: GitActivityKind): string {
    switch (kind) {
      case 'pushed':
        return 'e-icons e-upload-1';
      case 'pushed_tag':
        return 'e-icons e-bookmark';
      case 'deleted_branch':
        return 'e-icons e-delete-1';
      case 'opened_mr':
        return 'e-icons e-plus';
      case 'accepted_mr':
        return 'e-icons e-check';
      case 'closed_mr':
        return 'e-icons e-close';
      case 'commented':
        return 'e-icons e-comment-show';
      default:
        return 'e-icons e-circle-info';
    }
  }

  protected formatActivityTime(raw: string): string {
    if (!raw) return '';
    const formatted = formatDateTime(raw);
    return formatted === '—' ? raw : formatted;
  }

  protected isHighlightedEvent(row: GitActivityRow): boolean {
    const from = this.gitHighlightFrom();
    if (!from) return false;
    return (row.createdAt ?? '').slice(0, 10) >= from;
  }

  protected openWorkList(): void {
    const id = this.selectedPersonId();
    if (!id) return;
    void this.workspace.navigateWithFilter(['/work/list'], { queryParams: { focus: id } });
  }

  protected projectCommands(key: string | null | undefined): string[] | null {
    return projectDetailCommands(key);
  }

  protected openTicket(id: string, event?: Event): void {
    event?.stopPropagation();
    if (id) this.ticketDetail.open(id);
  }

  protected onOpenWorkRowSelected(event: { data?: unknown }): void {
    const id = (event.data as { id?: string } | undefined)?.id;
    if (id) this.openTicket(id);
  }

  protected trackLabel(person: { track: string }): string {
    return trackDisplayLabel(person.track);
  }

  protected openFullProfile(): void {
    const id = this.selectedPersonId();
    if (id) {
      void this.workspace.navigateWithFilter(['/people', id]);
    }
  }

  protected async loadPersonBranches(personId: string): Promise<void> {
    if (!this.api) return;
    this.loadingPersonBranches.set(true);
    try {
      const res = await this.api.getGitBranches({ personId });
      this.personBranches.set(res.branches ?? []);
    } catch {
      this.personBranches.set([]);
    } finally {
      this.loadingPersonBranches.set(false);
    }
  }

  protected async loadPersonGitActivity(personId: string, days = this.gitActivityDays()): Promise<void> {
    if (!this.api) return;
    this.loadingGitActivity.set(true);
    this.gitActivityMessage.set('');
    this.gitActivityDays.set(days);
    try {
      const res = await this.api.getPersonGitSummary(personId, { days });
      this.gitSummary.set(res.summary ?? null);
      this.gitEvents.set(res.events ?? []);
      if (res.message) this.gitActivityMessage.set(res.message);
    } catch {
      this.gitSummary.set(null);
      this.gitEvents.set([]);
      this.gitActivityMessage.set('โหลดกิจกรรม Git ไม่สำเร็จ');
    } finally {
      this.loadingGitActivity.set(false);
    }
  }

  protected async loadFullYearGitActivity(): Promise<void> {
    const pid = this.selectedPersonId();
    if (pid) await this.loadPersonGitActivity(pid, 365);
  }

  protected onCreateTicketFromBranch(branch: GitBranchItem): void {
    this.createTicketDialog?.open(branch);
  }

  protected async onTicketCreated(): Promise<void> {
    const pid = this.selectedPersonId();
    if (pid) {
      await this.loadPersonBranches(pid);
      await this.loadPersonGitActivity(pid);
    }
  }
}
