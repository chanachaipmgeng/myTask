import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { GitBranchItem, PersonGitSummary } from '../../../../shared/domain/git-branch';
import {
  ContributionDay,
  GitActivityKind,
  GitActivityRow,
  buildContributionDays,
  buildContributionHeatmap,
  gitActivityKindLabel,
  isGitContribution,
} from '../../../../shared/domain/gitlab-activity';
import { filterPeopleByWorkspace, resolveWorkspaceDateRange } from '../../../../shared/domain/workspace-scope';
import { periodDelivery } from '../../../../shared/domain/period-delivery';
import { shiftIsoDay } from '../../../../shared/domain/work-views';
import type { ClosedTicketsSource } from '../../core/closed-tickets-source';
import { ApiClient } from '../../core/api-client';
import { ChartDrillService } from '../../core/chart-drill.service';
import { canOpen } from '../../core/route-access';
import { effectiveRole } from '../../core/admin-settings';
import { projectDetailCommands } from '../../core/project-link';
import { ScorecardService } from '../../core/scorecard.service';
import { GITLAB_LINK_LABEL, GitLabLinkStatusService } from '../../core/gitlab-link-status.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, ticketMatchesBrowseStatus } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { Ticket } from '../../core/models';
import { todayInBangkok } from '../../core/workflow';
import { displayDate } from '../../../../shared/domain/date-display';
import { formatDateTime } from '../../shared/ui/date-format';
import { pageName } from '../../core/page-name';
import { AiAssistantService } from '../../core/ai-assistant.service';
import {
  HeroBandMetric,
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
  ClosedDataNoticeComponent,
  ScopeLinkComponent,
} from '../../shared/ui';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../shared/sf/sf-grid/sf-grid';
import { SfHeatmapComponent, SfHeatmapOptions } from '../../shared/sf/sf-heatmap/sf-heatmap';
import type { ICellClickEventArgs } from '@syncfusion/ej2-angular-heatmap';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { HeldTicketsComponent } from '../my-workspace/held-tickets/held-tickets';
import { PersonCalendarComponent } from '../person-calendar/person-calendar';
import { PersonDashboard } from '../person-dashboard/person-dashboard';
import { PersonOverviewComponent } from '../person-overview/person-overview';
import { PersonOverviewCardsComponent } from '../person-overview/person-overview-cards';
import { PersonOverview } from '../person-overview/person-overview.state';

type PersonWsTab = 'overview' | 'work' | 'tickets' | 'schedule' | 'analysis' | 'git';

/** Old ?tab= values that still open a tab (bookmarks from before the rename). */
const TAB_ALIASES: Record<string, PersonWsTab> = { analytics: 'analysis' };

const TABS: { id: PersonWsTab; text: string; icon: string }[] = [
  { id: 'overview', text: 'ภาพรวม', icon: 'e-icons e-home' },
  { id: 'work', text: 'งาน', icon: 'e-icons e-timeline-work-week' },
  { id: 'tickets', text: 'คะแนน', icon: 'e-icons e-table' },
  { id: 'schedule', text: 'ปฏิทิน & เวลา', icon: 'e-icons e-timeline-today' },
  { id: 'analysis', text: 'วิเคราะห์', icon: 'e-icons e-chart' },
  { id: 'git', text: 'Git & โค้ด', icon: 'e-icons e-refresh' },
];

interface SmartCoachReply {
  query: string;
  headline: string;
  detail: string;
  ticketId?: string;
  route?: string;
  queryParams?: Record<string, string>;
  routeLabel?: string;
}

/**
 * One person's workspace: the same cards, tabs and lists on their own first page (/me)
 * and on the page others open about them (/workspace/people/:id).
 * The route still decides the title, the person switcher, and whether the reader is the owner.
 */
@Component({
  selector: 'app-person-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    TabScrollerDirective,
    SfButtonComponent,
    SfTooltipComponent,
    SfDropdownComponent,
    SfHeatmapComponent,
    SfProgressComponent,
    HeldTicketsComponent,
    PersonCalendarComponent,
    PersonDashboard,
    PersonOverviewCardsComponent,
    PersonOverviewComponent,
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
    ScopeLinkComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './person-view.html',
  styleUrl: './person-view.scss',
})
export class PersonViewComponent {
  @ViewChild('createTicketDialog') createTicketDialog?: TicketCreateDialogComponent;

  /** Whose workspace this is. */
  readonly personId = input.required<string>();
  /** The signed-in person is reading their own work. */
  readonly mine = input(false);
  /** Rendered as the signed-in person's first page, not as a person page opened from the directory. */
  readonly home = input(false);
  /** Members have no team hub, so the first page links to the team overview they can open. */
  protected readonly memberHome = computed(() => this.home() && effectiveRole() === 'member');
  /** Open work plus the closed tickets this page's numbers must count. */
  readonly tickets = input.required<readonly Ticket[]>();
  readonly closedPending = input(false);
  /** Present when the route loaded a closed-ticket list that can still be incomplete. */
  readonly closedSource = input<ClosedTicketsSource | null>(null);

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly api = inject(ApiClient, { optional: true });
  private readonly aiAssistant = inject(AiAssistantService);
  protected readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  protected readonly overview = new PersonOverview({
    personId: () => this.personId(),
    tickets: () => this.tickets(),
    closedPending: () => this.closedPending(),
    mine: () => this.mine(),
  });
  private readonly heldCard = viewChild('heldCard', { read: ElementRef });

  protected readonly pageName = pageName;
  protected readonly personBranches = signal<GitBranchItem[]>([]);
  protected readonly loadingPersonBranches = signal(false);
  protected readonly gitSummary = signal<PersonGitSummary | null>(null);
  protected readonly gitEvents = signal<GitActivityRow[]>([]);
  protected readonly loadingGitActivity = signal(false);
  protected readonly gitActivityMessage = signal('');
  protected readonly gitHighlightFrom = signal('');
  protected readonly gitActivityDays = signal(90);
  protected readonly tabs = TABS;
  protected readonly activeTab = signal<PersonWsTab>('overview');
  protected readonly coachQuery = signal('');
  protected readonly coachReply = signal<SmartCoachReply | null>(null);
  protected readonly quickPrompts = ['งานไหนเสี่ยงสุด', 'สรุปคะแนนฉัน', 'โควตาคงเหลือ', 'เปิดบอร์ด'] as const;

  private readonly gitlabLinks = inject(GitLabLinkStatusService);
  protected readonly gitlabBadge = computed(() => {
    const item = this.gitlabLinks.statusOf(this.personId());
    if (!item) return null;
    const meta = GITLAB_LINK_LABEL[item.status];
    return { ...meta, title: item.username ? `${meta.hint} · ${item.username}` : meta.hint };
  });

  constructor() {
    void this.gitlabLinks.load();
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const raw = params.get('tab') ?? '';
      const tab = TAB_ALIASES[raw] ?? raw;
      if (tab && TABS.some((t) => t.id === tab)) {
        this.activeTab.set(tab as PersonWsTab);
      } else if (!raw) {
        this.activeTab.set('overview');
      }
    });
    this.browse.status.set('all');
    effect(() => {
      const pid = this.personId();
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

  protected readonly gitContributions = computed(() => this.gitEvents().filter(isGitContribution));

  protected readonly contributionDays = computed<ContributionDay[]>(() =>
    buildContributionDays(this.gitContributions(), this.gitActivityDays()),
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
    const events = this.gitContributions().filter((ev) => (ev.createdAt ?? '').slice(0, 10) === day.date);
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

  protected readonly scopedPeople = computed(() => {
    const scope = { ...this.workspace.scope(), personId: '', personIds: [] };
    return filterPeopleByWorkspace(this.scorecard.people(), scope, this.workspace.activeCycle())
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
  });

  protected readonly personSwitcherOptions = computed(() => {
    const people = this.scopedPeople();
    const current = this.selectedPerson();
    const list = current && !people.some((p) => p.id === current.id) ? [current, ...people] : people;
    return list.map((p) => ({
      value: p.id,
      text: `${p.nickname} · ${p.jobTitle || p.role}`,
    }));
  });

  protected readonly selectedPerson = computed(() => {
    const id = this.personId();
    if (!id) return null;
    return this.scopedPeople().find((p) => p.id === id) ?? this.scorecard.people().find((p) => p.id === id) ?? null;
  });

  protected readonly personRow = computed(() => {
    const id = this.personId();
    return this.scorecard.personRows().find((row) => row.id === id) ?? null;
  });

  protected readonly planDelivery = computed(() => {
    const person = this.selectedPerson();
    if (!person) return null;
    const today = todayInBangkok();
    const range =
      resolveWorkspaceDateRange(this.workspace.scope(), this.workspace.activeCycle() ?? this.workspace.systemCycle()) ??
      { fromDate: shiftIsoDay(today, -27), toDate: today };
    const fromDate = range.fromDate || shiftIsoDay(today, -27);
    return periodDelivery(person.id, person.plannedMd, this.tickets(), { fromDate, toDate: range.toDate || today }, today);
  });

  protected readonly planDeliveryHint = computed(() => {
    const d = this.planDelivery();
    if (!d) return '';
    const md = (n: number) => (Math.round(n * 10) / 10).toLocaleString('th-TH');
    return `${md(d.closedMd)} / ${md(d.quotaMd)} MD · ${displayDate(d.fromDate)}–${displayDate(d.toDate)}`;
  });

  protected readonly personTickets = computed(() => {
    const id = this.personId();
    if (!id) return [];
    return this.tickets().filter((t) => t.assigneeId === id);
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

  protected readonly headMetrics = computed<HeroBandMetric[]>(() => {
    const row = this.personRow();
    const target = row?.target ?? 75;
    const index = row && this.closedTickets().length > 0 ? row.index : null;
    const pct = this.planDelivery()?.pct ?? null;
    return [
      {
        label: 'ดัชนีพัฒนาการ',
        value: index === null ? '—' : index.toFixed(1),
        hint: `เป้า ${target}`,
        tone: index === null ? 'neutral' : index >= target ? 'good' : 'bad',
        accent: 'violet',
      },
      {
        label: 'แผนส่งมอบ',
        value: this.closedPending() ? '…' : pct === null ? '—' : `${pct.toFixed(0)}%`,
        hint: this.planDeliveryHint() || 'ยังไม่มีโควตาในช่วงนี้',
        tone: pct === null ? 'neutral' : pct >= 80 ? 'good' : 'bad',
        accent: 'teal',
      },
    ];
  });

  protected readonly greetingLine = computed(() => {
    const hour = new Date().getHours();
    const salutation = hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
    return `${salutation} ${this.overview.view().name}`;
  });

  /** The list sits at the end of the overview; other tabs do not show it. */
  protected showHeld(): void {
    this.setTab('overview');
    setTimeout(() => (this.heldCard()?.nativeElement as HTMLElement | undefined)?.scrollIntoView({ block: 'center' }));
  }

  protected readonly showHeldCard = computed(() => {
    const held = this.overview.held();
    return held === 'failed' || held === 'denied' || this.overview.heldCount() > 0;
  });

  protected readonly openWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 120 },
    { field: 'title', headerText: 'เรื่อง', width: 220 },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 90, textAlign: 'Right', format: 'N2' },
    { field: 'workflowStatus', headerText: 'สถานะ', width: 130, cellType: 'badge', toneMap: workflowStatusToneMap, filterLabels: WORKFLOW_STATUS_LABEL_TH },
  ];
  protected readonly openWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'person-view-open-work-grid',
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
    { field: 'score', headerText: 'คะแนน', width: 168, textAlign: 'Right', cellType: 'score', incompleteField: 'dataIncomplete' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 90, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 100, textAlign: 'Right', format: 'N2' },
    { field: 'closedOnLabel', headerText: 'วันที่ปิด', width: 110 },
    { field: 'title', headerText: 'เรื่อง', width: 220 },
    { field: 'workflowStatus', headerText: 'สถานะ', width: 120, visible: false, cellType: 'badge', toneMap: workflowStatusToneMap, filterLabels: WORKFLOW_STATUS_LABEL_TH },
  ];
  protected readonly closedWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'person-view-closed-work-grid-v2',
    height: '280px',
    pageSize: 12,
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'person-closed-work',
  });
  protected readonly closedWorkRows = computed(() => {
    const scored = new Map(this.scorecard.mapTicketsToRows(this.closedTickets()).map((row) => [row.id, row]));
    return this.closedTickets()
      .slice()
      .sort((a, b) => (b.closedOn || '').localeCompare(a.closedOn || ''))
      .map((ticket) => {
        const row = scored.get(ticket.id);
        return {
          id: ticket.id,
          title: ticket.title || ticket.module,
          closedOnLabel: displayDate(ticket.closedOn),
          estimateMd: ticket.estimateMd,
          actualMd: ticket.actualMd,
          score: row?.score ?? null,
          dataIncomplete: row?.dataIncomplete ?? (ticket.closed && !(ticket.estimateMd > 0 && ticket.actualMd > 0)),
          workflowStatus: ticket.workflowStatus || 'Done',
        };
      });
  });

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
    if (!person || !row?.quota) return 0;
    return Math.min(100, (person.plannedMd / Math.max(1, row.quota)) * 100);
  });

  protected readonly canOpenDirectory = computed(() => canOpen('/workspace/people'));

  protected clearSelectedPerson(): void {
    this.workspace.setPerson('');
    if (!this.canOpenDirectory()) {
      void this.router.navigate(['/me']);
      return;
    }
    void this.workspace.navigateWithFilter(['/workspace/people']);
  }

  protected selectPerson(personId: string): void {
    if (!personId) {
      this.clearSelectedPerson();
      return;
    }
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }

  protected setTab(tab: PersonWsTab): void {
    this.activeTab.set(tab);
    if (tab !== 'git') this.gitHighlightFrom.set('');
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'overview' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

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
    const id = this.personId();
    if (!id) return;
    if (this.mine()) {
      void this.router.navigate(['/work/list'], { queryParams: { people: 'mine' }, queryParamsHandling: 'merge' });
      return;
    }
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

  protected openAnalysis(): void {
    this.setTab('analysis');
  }

  protected openAiCopilot(): void {
    this.aiAssistant.open.set(true);
  }

  protected onCoachInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.coachQuery.set(target?.value ?? '');
  }

  protected runQuickPrompt(prompt: string): void {
    this.coachQuery.set(prompt);
    this.submitCoachPrompt();
  }

  protected clearCoachReply(): void {
    this.coachReply.set(null);
  }

  protected submitCoachPrompt(event?: Event): void {
    event?.preventDefault();
    const raw = this.coachQuery().trim();
    if (!raw) return;
    const q = raw.toLowerCase();

    if (q.includes('บอร์ด') || q.includes('kanban') || q.includes('board')) {
      void this.router.navigate(['/work/board']);
      return;
    }
    if (q.includes('ไทม์ไลน์') || q.includes('gantt')) {
      void this.router.navigate(['/work/timeline']);
      return;
    }
    if (q.includes('ols') || q.includes('วิเคราะห์')) {
      void this.router.navigate(['/insights/ols']);
      return;
    }

    if (q.includes('เสี่ยง') || q.includes('เลยกำหนด') || q.includes('overdue') || q.includes('ด่วน')) {
      const topRisk = this.overview.risks()[0];
      if (topRisk) {
        this.coachReply.set({
          query: raw,
          headline: `พบงานเสี่ยงสูงสุด: ${topRisk.ticketId} (${topRisk.riskLevel} · ${topRisk.riskScore})`,
          detail: `${topRisk.title} — ${topRisk.reasons.join(' · ')}`,
          ticketId: topRisk.ticketId,
        });
      } else {
        this.coachReply.set({
          query: raw,
          headline: 'ยอดเยี่ยม! ตอนนี้ไม่มีใบงานเสี่ยงหรือเลยกำหนด',
          detail: `คุณถืองานค้าง ${this.overview.view().openCount} ใบ และทุกใบยังอยู่ในกรอบเวลาปกติ`,
          route: '/work/board',
          routeLabel: 'เปิดบอร์ดงาน',
        });
      }
      this.coachQuery.set('');
      return;
    }

    if (q.includes('คะแนน') || q.includes('ดัชนี') || q.includes('score')) {
      const c = this.overview.coaching();
      this.coachReply.set({
        query: raw,
        headline: `ดัชนีปัจจุบัน ${this.overview.view().indexLabel} / เป้า ${this.overview.view().target}`,
        detail: c
          ? `ตรงเวลา ${c.onTimePct}% · แม่นยำ ${c.estimationAccuracyPct}% · รีวิวรอบแรก ${c.firstPassPct}% (Slope ${c.trendSlope})`
          : `ปิดงานไปแล้ว ${this.overview.view().closedCount} ใบในปีนี้`,
        route: '/insights/ols',
        routeLabel: 'ดูกราฟวิเคราะห์เต็ม',
      });
      this.coachQuery.set('');
      return;
    }

    if (q.includes('โควตา') || q.includes('quota') || q.includes('md') || q.includes('ว่าง')) {
      this.coachReply.set({
        query: raw,
        headline:
          this.overview.freeMd() < 0
            ? `งานในมือเกินโควตาสัปดาห์นี้ ${Math.abs(this.overview.freeMd()).toFixed(1)} MD`
            : `โควตาสัปดาห์นี้เหลือประมาณ ${this.overview.freeMd().toFixed(1)} MD`,
        detail: `ระดับ ${this.overview.view().level} · ${this.overview.quotaHint()}`,
        route: '/me',
        queryParams: { tab: 'schedule' },
        routeLabel: 'เช็กปฏิทิน & วันลา',
      });
      this.coachQuery.set('');
      return;
    }

    const matchedOpen = this.overview.dueAgenda().find(
      (item) => item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
    );
    if (matchedOpen) {
      this.coachReply.set({
        query: raw,
        headline: `พบใบงานเปิด ${matchedOpen.id}`,
        detail: `${matchedOpen.title} · สถานะ ${matchedOpen.status} · กำหนดส่ง ${matchedOpen.dueLabel}`,
        ticketId: matchedOpen.id,
      });
      this.coachQuery.set('');
      return;
    }

    const matchedClosed = this.overview.view().closedWork.find(
      (item) => item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
    );
    if (matchedClosed) {
      this.coachReply.set({
        query: raw,
        headline: `พบใบงานปิดแล้ว ${matchedClosed.id}`,
        detail: `${matchedClosed.title} · ได้คะแนน ${matchedClosed.score != null ? Math.round(matchedClosed.score) : '-'} · ใช้จริง ${matchedClosed.actualMd} MD`,
        ticketId: matchedClosed.id,
      });
      this.coachQuery.set('');
      return;
    }

    this.coachReply.set({
      query: raw,
      headline: `ไม่พบใบงานที่ตรงกับ "${raw}"`,
      detail: 'ลองพิมพ์รหัสใบงาน หรือกดคำสั่งด่วน เช่น "งานไหนเสี่ยงสุด", "สรุปคะแนนฉัน", "โควตาคงเหลือ"',
      route: '/work/board',
      routeLabel: 'ไปที่บอร์ดงาน',
    });
    this.coachQuery.set('');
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
      else if (res.historyFrom) {
        this.gitActivityMessage.set(`GitLab ส่งกิจกรรมได้ถึงวันที่ ${displayDate(res.historyFrom)} ก่อนหน้านั้นอาจขาดหาย`);
      }
    } catch {
      this.gitSummary.set(null);
      this.gitEvents.set([]);
      this.gitActivityMessage.set('โหลดกิจกรรม Git ไม่สำเร็จ');
    } finally {
      this.loadingGitActivity.set(false);
    }
  }

  protected async loadFullYearGitActivity(): Promise<void> {
    const pid = this.personId();
    if (pid) await this.loadPersonGitActivity(pid, 365);
  }

  protected onCreateTicketFromBranch(branch: GitBranchItem): void {
    this.createTicketDialog?.open(branch);
  }

  protected async onTicketCreated(): Promise<void> {
    const pid = this.personId();
    if (pid) {
      await this.loadPersonBranches(pid);
      await this.loadPersonGitActivity(pid);
    }
  }
}
