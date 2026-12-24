import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { SlicePipe } from '@angular/common';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import {
  ChangeDetectionStrategy,
  Component,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { GitBranchItem } from '../../../../shared/domain/git-branch';
import { extractTicketIdFromText } from '../../../../shared/domain/gitlab-mr';
import {
  EffectivePersonPermissionsSnapshot,
  ProjectMembership,
  ProjectMembershipPrincipalType,
  hasModulePermission,
} from '../../../../shared/domain/master-registry';
import {
  ProjectDetail,
  ProjectGitReleaseItem,
  ProjectGitSummary,
} from '../../../../shared/domain/project-detail';
import {
  PROJECT_STAGE_COLUMNS,
  WORKFLOW_STATUS_LABEL_TH,
  buildProjectRollups,
  nextDuePhrase,
  projectClosedWeekSeries,
  projectStageColumns,
} from '../../../../shared/domain/project-work';
import { Ticket } from '../../../../shared/domain/models';
import { resolveProjectKey } from '../../../../shared/domain/work-views';
import { todayInBangkok, workflowStatusOf } from '../../../../shared/domain/workflow';
import { formatDateOnly, formatDateTime } from '../../shared/ui/date-format';
import { pulseBuckets } from '../../../../shared/domain/overview-glance';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { canModuleAction, effectiveRole, masterGroups, masterRoles } from '../../core/admin-settings';
import { navLabel } from '../../core/navigation';
import { canOpen } from '../../core/route-access';
import { projectDetailCommands } from '../../core/project-link';
import { ApiClient } from '../../core/api-client';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { TicketDetailService } from '../../core/ticket-detail.service';
import {
  BadgeTone,
  ConfirmDialogComponent,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  TicketCreateDialogComponent,
  trackHexColor,
  workflowStageHexColor,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import { SfKanbanComponent } from '../../shared/sf/sf-kanban/sf-kanban';
import type { ColumnsModel } from '@syncfusion/ej2-angular-kanban';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  GIT_REPO_ROLE_LABELS,
  GIT_REPO_ROLES,
  GitRepoRole,
  isGitRepoRole,
  normalizeGitRepoRoles,
} from '../../../../shared/domain/git-repo-mapping';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMultiSelectComponent } from '../../shared/sf/sf-multiselect/sf-multiselect';
import { ThemeService } from '../../core/theme.service';
import { TicketTypeChartComponent } from '../../shared/ui/ticket-type-chart/ticket-type-chart';
import { ProjectOpOverviewComponent } from './project-op-overview/project-op-overview';

type ProjectDetailTab = 'overview' | 'tickets' | 'git' | 'teams';

interface TabItem {
  id: ProjectDetailTab;
  text: string;
  icon: string;
}

interface UnmatchedActivityRow {
  key: string;
  kind: 'branch' | 'mr';
  title: string;
  detail: string;
  webUrl: string;
  branch: GitBranchItem | null;
}

const TABS: TabItem[] = [
  { id: 'overview', text: 'ภาพรวม & สุขภาพ', icon: 'e-icons e-chart' },
  { id: 'tickets', text: 'ใบงานในโปรเจกต์', icon: 'e-icons e-table' },
  { id: 'git', text: 'Git & กิ่งโค้ด', icon: 'e-icons e-refresh' },
  { id: 'teams', text: 'ทีม & บุคลากร', icon: 'e-icons e-people' },
];

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-project-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TicketAssigneeComponent,
    ProjectOpOverviewComponent,
    TicketTypeChartComponent,
    TabScrollerDirective,
    SlicePipe,
    RouterLink,
    SfButtonComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    KpiStatCardComponent,
    SectionCardComponent,
    SfGridComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfKanbanComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfMultiSelectComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    PersonAvatarComponent,
    StatusBadgeComponent,
    TicketCreateDialogComponent,
    SfProgressComponent,
  ],
  templateUrl: './project-detail.html',
  styleUrl: './project-detail.scss',
})
export class ProjectDetailPage {
  @ViewChild('createTicketDialog') createTicketDialog?: TicketCreateDialogComponent;
  @ViewChild('deleteMembershipConfirm') private deleteMembershipConfirm?: ConfirmDialogComponent;

  readonly TABS = TABS;
  readonly activeTab = signal<ProjectDetailTab>('overview');
  readonly loading = signal<boolean>(true);
  readonly saving = signal<boolean>(false);
  readonly errorMsg = signal<string>('');

  readonly project = signal<ProjectDetail | null>(null);
  readonly gitSummary = signal<ProjectGitSummary | null>(null);
  readonly gitLoaded = signal(false);
  readonly availableGitRepos = signal<{ id: string; name: string }[]>([]);
  readonly selectedRepoIds = signal<string[]>([]);
  readonly repoRoles = signal<Record<string, GitRepoRole>>({});
  readonly repoRoleOptions = GIT_REPO_ROLES.map((role) => ({ text: GIT_REPO_ROLE_LABELS[role], value: role }));

  // Phase 2: Project Memberships state
  readonly memberships = signal<ProjectMembership[]>([]);
  readonly membershipLimit = signal<number>(20);
  readonly visibleMemberships = computed(() => this.memberships().slice(0, this.membershipLimit()));
  protected showMoreMemberships(): void {
    this.membershipLimit.update((n) => n + 20);
  }
  readonly membershipsLoading = signal<boolean>(false);
  readonly syncingMemberships = signal<boolean>(false);
  readonly membershipModalOpen = signal<boolean>(false);
  readonly editingMembershipId = signal<string | undefined>(undefined);
  readonly membershipPrincipalType = signal<ProjectMembershipPrincipalType>('user');
  readonly membershipPersonId = signal<string>('');
  readonly membershipGroupId = signal<string>('');
  readonly membershipRoleIds = signal<string[]>([]);
  readonly pendingDeleteMembership = signal<ProjectMembership | null>(null);

  readonly principalTypeOptions: FilterChipOption[] = [
    { id: 'user', label: 'บุคคล (User)' },
    { id: 'group', label: 'กรุ๊ป (Group)' },
  ];

  readonly membershipPersonOptions = computed(() =>
    this.scorecard
      .people()
      .filter((p) => p.active !== false)
      .map((p) => ({
        text: `${p.nickname || p.fullName} (${p.department || p.track})`,
        value: p.id,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );

  readonly membershipGroupOptions = computed(() =>
    masterGroups()
      .filter((g) => g.active !== false)
      .map((g) => ({
        text: `${g.name} (${g.memberCount} คน)`,
        value: g.id,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );

  readonly membershipRoleOptions = computed(() =>
    masterRoles()
      .filter((r) => r.active !== false)
      .map((r) => ({
        text: `${r.name} [${r.baseAccess}]`,
        value: r.id,
      })),
  );

  readonly deleteMembershipMessage = computed(() => {
    const m = this.pendingDeleteMembership();
    return m ? `ต้องการลบ "${m.principalName}" ออกจากโปรเจกต์นี้ใช่หรือไม่?` : '';
  });

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly notice = inject(ShellNotice);
  protected readonly theme = inject(ThemeService);
  private readonly chartDrill = inject(ChartDrillService);

  protected stageColor(status: string): string {
    return workflowStageHexColor(status, this.theme.isDark());
  }

  protected trackColor(track: string): string {
    return trackHexColor(track, this.theme.isDark());
  }

  /** Lead / member cannot open the catalog (/admin/projects) — hide links that would bounce. */
  protected readonly canOpenCatalog = computed(() => canOpen('/admin/projects'));

  /** Name of the catalog page, as the menu and its tab show it. */
  protected readonly catalogName = computed(() => navLabel('org-projects', effectiveRole()));

  /** Error state "back": catalog when allowed, else the page the viewer came from. */
  protected goBackFromError(): void {
    if (this.canOpenCatalog()) {
      void this.router.navigate(['/admin/projects'], { queryParamsHandling: 'merge' });
    } else {
      this.goBack();
    }
  }

  /**
   * Back for roles without the catalog: they reach a project from a ticket, the timeline or search,
   * so "back" is the previous page — or the work hub when the project was opened from a link.
   */
  protected goBack(): void {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
    } else {
      void this.router.navigate(['/work']);
    }
  }

  readonly canEdit = computed(() => {
    const role = effectiveRole();
    return role === 'admin' || role === 'lead' || role === 'manager';
  });

  readonly myProjectAccess = signal<EffectivePersonPermissionsSnapshot | null>(null);

  readonly canManageMemberships = computed(() => {
    if (this.canEdit() || canModuleAction('org_projects', 'canEdit')) {
      return true;
    }
    const access = this.myProjectAccess();
    return access ? hasModulePermission(access.modules, 'org_projects', 'canEdit') : false;
  });

  private readonly paramMap = toSignal(this.route.paramMap);
  private readonly routeProjectId = computed(() => this.paramMap()?.get('id') ?? '');
  private loadSeq = 0;

  /**
   * The project's tickets straight from the server (all statuses, newest first). The browser's
   * own ticket slice only holds recent work, so without this the tab badge (server total) and the
   * grid (browser slice) disagreed — e.g. «5» on the tab but 2 rows. null = not loaded / failed.
   */
  readonly serverTickets = signal<Ticket[] | null>(null);
  private static readonly SERVER_TICKET_PAGE = 100;
  private static readonly SERVER_TICKET_MAX_PAGES = 10;

  // Project Work Items: server list when available, else the browser slice
  readonly matchedTickets = computed(() => {
    const fromServer = this.serverTickets();
    if (fromServer) return fromServer;
    const proj = this.project();
    if (!proj) return [];
    const idStr = String(proj.id);
    const ident = proj.identifier.toLowerCase();
    const name = proj.name.toLowerCase();
    return this.scorecard.tickets().filter((t) => {
      const opProj = String(t.opProject ?? '').trim().toLowerCase();
      const key = resolveProjectKey(t).toLowerCase();
      return (
        opProj === idStr ||
        opProj === ident ||
        opProj === name ||
        key === idStr ||
        key === ident ||
        key === name
      );
    });
  });

  readonly recentOpenTickets = computed(() => {
    const rows = this.matchedTickets()
      .filter((ticket) => !ticket.closed && workflowStatusOf(ticket) !== 'Done')
      .map((ticket) => {
        const stamp = (ticket.opUpdatedAt || ticket.actualStartOn || '').trim();
        return {
          id: ticket.id,
          title: ticket.title || ticket.note || ticket.module || ticket.id,
          status: workflowStatusOf(ticket),
          assigneeId: ticket.assigneeId ?? '',
          stamp,
          when: this.formatActivityWhen(stamp),
        };
      })
      .sort((left, right) => {
        if (left.stamp && right.stamp && left.stamp !== right.stamp) {
          return left.stamp < right.stamp ? 1 : -1;
        }
        if (left.stamp !== right.stamp) return left.stamp ? -1 : 1;
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
      });
    return { items: rows.slice(0, 6), more: Math.max(0, rows.length - 6) };
  });

  readonly projectPipelines = computed(() => this.gitSummary()?.latestPipelines ?? []);

  readonly unmatchedActivity = computed(() => {
    const git = this.gitSummary();
    if (!git) return { items: [] as UnmatchedActivityRow[], more: 0 };
    const rows: UnmatchedActivityRow[] = [];
    for (const mr of git.openMrs) {
      const linked =
        extractTicketIdFromText(mr.title) || extractTicketIdFromText(mr.sourceBranch ?? '');
      if (linked) continue;
      const author = mr.author?.trim();
      rows.push({
        key: `mr-${mr.projectId}-${mr.iid}`,
        kind: 'mr',
        title: mr.title?.trim() || `!${mr.iid}`,
        detail: [mr.repoName, author ? `โดย ${author}` : ''].filter(Boolean).join(' · '),
        webUrl: (mr.webUrl ?? '').trim(),
        branch: null,
      });
    }
    for (const branch of git.activeBranches) {
      if (branch.ticketId) continue;
      rows.push({
        key: `br-${branch.id}`,
        kind: 'branch',
        title: branch.branchName,
        detail: [branch.projectName, branch.lastCommitTitle ?? ''].filter(Boolean).join(' · '),
        webUrl: (branch.webUrl ?? '').trim(),
        branch,
      });
    }
    return { items: rows.slice(0, 8), more: Math.max(0, rows.length - 8) };
  });

  private readonly rollups = computed(() => buildProjectRollups(this.matchedTickets()));
  readonly overdueCount = computed(() => this.rollups().reduce((sum, row) => sum + row.overdue, 0));

  readonly projectDuePhrase = computed(() => {
    const dues = this.rollups()
      .map((row) => row.nextDueOn)
      .filter((due): due is string => Boolean(due))
      .sort();
    return nextDuePhrase(dues[0] ?? null, todayInBangkok());
  });

  /** Aside: next due split into a date and a toned badge. */
  readonly projectDueParts = computed<{ date: string; note: string; tone: 'warning' | 'secondary' }>(() => {
    const phrase = this.projectDuePhrase();
    if (!phrase.startsWith('กำหนดส่งถัดไป')) return { date: phrase, note: '', tone: 'secondary' };
    const [date, note = ''] = phrase.replace(/^กำหนดส่งถัดไป\s*/, '').split(' · ');
    const tone = note === 'วันนี้' ? 'warning' : 'secondary';
    return { date, note, tone };
  });

  /** Kanban cap: at most 50 cards per column (DOM invariant). */
  private static readonly BOARD_COLUMN_CAP = 50;

  readonly stageColumns = computed(() =>
    projectStageColumns(this.matchedTickets(), ProjectDetailPage.BOARD_COLUMN_CAP),
  );

  readonly boardColumns = computed<ColumnsModel[]>(() =>
    this.stageColumns().map((column) => ({
      keyField: column.status,
      headerText: column.more > 0 ? `${column.label} (แสดง ${column.items.length}/${column.total})` : column.label,
      showItemCount: true,
    })),
  );

  readonly boardCards = computed(() =>
    this.stageColumns().flatMap((column) =>
      column.items.map((item) => ({
        id: item.id,
        status: column.status,
        title: item.title,
        assignee: this.assigneeName(item.assigneeId),
        assigneeId: item.assigneeId ?? '',
      })),
    ),
  );

  protected readonly boardCardSettings = { headerField: 'id', contentField: 'title' };

  protected onBoardCardClick(args: { data?: Record<string, unknown> }): void {
    const id = args.data?.['id'];
    if (typeof id === 'string' && id) this.ticketDetail.open(id);
  }

  readonly stageDonutData = computed(() =>
    (this.project()?.stats.stageDistribution ?? [])
      .filter((st) => st.count > 0)
      .map((st) => ({ x: st.label, y: st.count, status: st.status || st.label })),
  );

  readonly stageDonutOptions = computed<SfDonutChartOptions>(() => {
    const rows = this.stageDonutData();
    const total = rows.reduce((sum, row) => sum + row.y, 0);
    return {
      height: '260px',
      innerRadius: '62%',
      radius: '82%',
      centerLabel: `${total}<br>ใบ`,
      palettes: rows.map((row) => this.stageColor(row.status)),
      legend: { visible: true, position: 'Bottom', alignment: 'Center' },
      tooltip: { enable: true, format: '${point.x}: <b>${point.y}</b> ใบ' },
    };
  });

  /* ---------- Chart drill-down (shared ChartDrillService) ---------- */

  protected onStagePointClick(args: ChartPointArgs): void {
    const row = this.stageDonutData()[chartPointIndex(args)];
    if (!row) return;
    const tickets = this.matchedTickets().filter((t) => workflowStatusOf(t) === row.status);
    this.chartDrill.openTickets(`ใบงานขั้น“${row.x}”`, tickets);
  }

  /**
   * KPI drill lists. They mirror the server's stats predicates (org.controller project detail:
   * open = !closed, blocker = data.isBlocked, defect = bugCause || exceptionTag BUG). Cards only
   * become clickable — and then show the list length — once the server ticket list has loaded
   * (the list API can differ from the stats by a ticket or two), so the number on the card always
   * equals the drawer rows.
   */
  private static isServerBlocked(t: Ticket): boolean {
    const flag = (t as { isBlocked?: unknown }).isBlocked;
    return flag === true || flag === 'true';
  }
  private static isServerDefect(t: Ticket): boolean {
    return Boolean(t.bugCause) || t.exceptionTag === 'BUG';
  }
  readonly kpiListsReady = computed(() => this.serverTickets() !== null);
  readonly openWipTickets = computed(() => this.matchedTickets().filter((t) => !t.closed));
  readonly blockerDefectTickets = computed(() =>
    this.matchedTickets().filter(
      (t) => ProjectDetailPage.isServerBlocked(t) || ProjectDetailPage.isServerDefect(t),
    ),
  );
  /** Same unique count on the KPI card and the side panel: blocked or defect, counted once. */
  readonly blockerDefectCount = computed(() => {
    if (this.kpiListsReady()) return this.blockerDefectTickets().length;
    const stats = this.project()?.stats;
    if (!stats) return 0;
    return stats.blockerDefectCount ?? stats.blockerCount + stats.defectCount;
  });
  readonly blockerDefectHint = computed(() => {
    const stats = this.project()?.stats;
    const unique = this.blockerDefectCount();
    return `นับใบงานไม่ซ้ำ ${unique} ใบ · ติดขัด ${stats?.blockerCount ?? 0} · บั๊ก ${stats?.defectCount ?? 0}`;
  });

  protected openWipKpi(): void {
    this.chartDrill.openTickets('ใบงานคงค้าง', this.openWipTickets(), {
      emptyText: 'ไม่มีใบงานคงค้างในโปรเจกต์นี้',
    });
  }

  protected openBlockerDefectKpi(): void {
    this.chartDrill.openTickets('งานติดขัด / บั๊ก', this.blockerDefectTickets(), {
      note: 'งานติดขัดหรือมีสาเหตุบั๊ก (ใบเดียวนับครั้งเดียว)',
      emptyText: 'ไม่มีงานติดขัดหรือบั๊ก',
    });
  }

  protected onTrackPointClick(args: ChartPointArgs): void {
    const trk = this.project()?.stats.trackBreakdown[chartPointIndex(args)];
    if (!trk) return;
    const tickets = this.matchedTickets().filter((t) => (t.track || 'Implement') === trk.track);
    this.chartDrill.openTickets(`ใบงานสายงาน ${trk.label}`, tickets);
  }

  protected onWeekPointClick(args: ChartPointArgs): void {
    const bucket = pulseBuckets('8w', todayInBangkok())[chartPointIndex(args)];
    if (!bucket) return;
    const tickets = this.matchedTickets().filter((t) => {
      const day = String(t.closedOn ?? '').slice(0, 10);
      return t.closed && day >= bucket.from && day <= bucket.to;
    });
    this.chartDrill.openTickets(`ใบงานที่ปิดสัปดาห์ ${bucket.label}`, tickets, { note: 'MD ในกราฟนับจาก MD ใช้จริง' });
  }


  protected stageDelayed<T extends { delayedCount: number }>(rows: readonly T[]): T[] {
    return rows.filter((row) => row.delayedCount > 0);
  }

  readonly trackChartSeries = computed<SfChartSeriesConfig[]>(() => {
    const rows = (this.project()?.stats.trackBreakdown ?? []).map((trk) => ({
      label: trk.label,
      count: trk.count,
      estimateMd: trk.estimateMd,
      barColor: this.trackColor(trk.track),
    }));
    return [
      {
        type: 'Bar',
        dataSource: rows,
        xName: 'label',
        yName: 'count',
        name: 'ใบงาน',
        pointColorMapping: 'barColor',
        columnWidth: 0.7,
        cornerRadius: { topRight: 6, bottomRight: 6 },
      },
      {
        type: 'Bar',
        dataSource: rows,
        xName: 'label',
        yName: 'estimateMd',
        name: 'MD ประมาณการ',
        fill: this.theme.isDark() ? '#64748b' : '#cbd5e1',
        columnWidth: 0.7,
        cornerRadius: { topRight: 6, bottomRight: 6 },
      },
    ];
  });

  readonly trackXAxis = { valueType: 'Category' as const, majorGridLines: { width: 0 } };
  readonly trackYAxis = {
    majorGridLines: { width: 1, dashArray: '4,4' },
    lineStyle: { width: 0 },
  };
  readonly trackChartOptions: SfChartOptions = {
    height: '220px',
    legend: { visible: true, position: 'Bottom' },
    tooltip: { enable: true, format: '${point.x} · ${series.name}: <b>${point.y}</b>' },
  };

  readonly weekSeries = computed(() => projectClosedWeekSeries(this.matchedTickets(), todayInBangkok()));

  readonly weekChartSeries = computed<SfChartSeriesConfig[]>(() => [
    {
      type: 'Column',
      dataSource: this.weekSeries().bars.map((bar) => ({
        ...bar,
        barColor: bar.partial ? '#2746b3' : '#8aa0e8',
      })),
      xName: 'label',
      yName: 'effortMd',
      name: 'MD ที่ปิด',
      pointColorMapping: 'barColor',
      columnWidth: 0.5,
      cornerRadius: { topLeft: 8, topRight: 8 },
    },
  ]);

  readonly weekXAxis = { valueType: 'Category' as const, majorGridLines: { width: 0 } };
  readonly weekYAxis = {
    title: 'MD',
    majorGridLines: { width: 1, dashArray: '4,4' },
    lineStyle: { width: 0 },
  };
  readonly weekChartOptions: SfChartOptions = {
    height: '220px',
    legend: { visible: false },
    exportable: true,
    exportFileName: 'project-closed-md',
  };

  /** Two-letter mark for the aside header, e.g. "10 10 Art Gallery" gives "AG". */
  protected projectInitials(name: string): string {
    const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const letters = words.filter((w) => /\p{L}/u.test(w[0] ?? '')).map((w) => w[0] ?? '');
    const pick = letters.length >= 2 ? letters.slice(0, 2) : words.slice(0, 2).map((w) => w[0] ?? '');
    return pick.join('').toUpperCase() || 'P';
  }

  /** Share of the estimate already spent, capped at 100 for the bar. */
  protected mdBurnPercent(actualMd: number, estimateMd: number): number {
    if (!estimateMd || estimateMd <= 0) return 0;
    return Math.min(100, Math.round((actualMd / estimateMd) * 100));
  }

  protected headDescription(identifier: string, active: boolean): string {
    void active; // status is shown by the badge next to the title
    return `รหัส: ${identifier} · ${this.projectDuePhrase()}`;
  }

  protected stageLabel(status: string): string {
    return PROJECT_STAGE_COLUMNS.find((column) => column.status === status)?.label ?? status;
  }

  protected pipelineLabel(status: string): string {
    switch (status) {
      case 'success':
        return 'ผ่าน';
      case 'failed':
        return 'ไม่ผ่าน';
      case 'running':
        return 'กำลังรัน';
      default:
        return 'ไม่ทราบสถานะ';
    }
  }

  protected pipelineTone(status: string): 'success' | 'danger' | 'info' | 'secondary' {
    switch (status) {
      case 'success':
        return 'success';
      case 'failed':
        return 'danger';
      case 'running':
        return 'info';
      default:
        return 'secondary';
    }
  }

  protected formatActivityWhen(raw: string): string {
    const day = raw.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'ไม่ระบุวันที่';
    return formatDateOnly(day);
  }

  protected assigneeName(id: string): string {
    if (!id) return 'ยังไม่กำหนด';
    return this.scorecard.peopleById().get(id)?.nickname || id;
  }

  readonly projectTickets = computed<any[]>(() => {
    const peopleMap = this.scorecard.peopleById();
    return this.matchedTickets()
      .map((t) => ({
        ...t,
        title: t.title || t.note || t.module || t.id,
        status: workflowStatusOf(t),
        assigneeName: peopleMap.get(t.assigneeId)?.nickname || t.assigneeId || 'ยังไม่กำหนด',
        dueDate: t.dueOn || t.closedOn || '',
      }));
  });

  /** Grid subtitle: says plainly when the grid holds fewer rows than the project total on the tab. */
  readonly ticketsSubtitle = computed(() => {
    const total = this.project()?.stats.totalTickets ?? 0;
    const shown = this.projectTickets().length;
    if (shown >= total) {
      return `ทั้งหมด ${shown.toLocaleString('th-TH')} ใบงาน`;
    }
    const why = this.serverTickets()
      ? `ตารางโหลดสูงสุด ${(ProjectDetailPage.SERVER_TICKET_PAGE * ProjectDetailPage.SERVER_TICKET_MAX_PAGES).toLocaleString('th-TH')} ใบที่อัปเดตล่าสุด`
      : 'ยังโหลดจากเซิร์ฟเวอร์ไม่ได้ จึงแสดงเฉพาะใบที่หน้าเว็บโหลดไว้ (ปิดในปีนี้)';
    return `แสดง ${shown.toLocaleString('th-TH')} จาก ${total.toLocaleString('th-TH')} ใบงาน · ${why}`;
  });

  /**
   * The server weights progress by estimate MD when the project has any, otherwise by ticket count.
   * Say which, so «80%» next to «0 MD» is not read as a contradiction.
   */
  readonly progressBasisHint = computed(() => {
    const stats = this.project()?.stats;
    if (!stats) return '';
    const closed = `ปิดแล้ว ${stats.closedTicketsCount} จาก ${stats.totalTickets} ใบ`;
    return stats.totalEstimateMd > 0
      ? `คิดจาก MD ประมาณการของใบที่ปิด · ${closed}`
      : `คิดจากจำนวนใบที่ปิด (ใบงานยังไม่มี MD ประมาณการ) · ${closed}`;
  });

  // Tickets DataGrid Options & Columns
  readonly ticketGridOptions: SfGridOptions = listGridOptions({
    id: 'project-detail-tickets-grid-v4',
    paging: true,
    pageSize: 15,
    pageSizes: [10, 15, 25, 50],
    search: false,
    height: 'auto',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'project-tickets',
  });

  readonly ticketGridColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 100, cellType: 'ticket-link' },
    { field: 'title', headerText: 'หัวข้อใบงาน', minWidth: 200 },
    { field: 'track', headerText: 'สายงาน', width: 115, cellType: 'badge' },
    { field: 'status', headerText: 'สถานะ', width: 130, cellType: 'badge', filterLabels: WORKFLOW_STATUS_LABEL_TH },
    { field: 'assigneeName', headerText: 'ผู้รับผิดชอบ', width: 140, cellType: 'person', personIdField: 'assigneeId' },
    { field: 'estimateMd', headerText: 'ประมาณ MD', width: 95, textAlign: 'Right', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง MD', width: 100, textAlign: 'Right', format: 'N2', visible: false },
    { field: 'dueDate', headerText: 'กำหนดส่ง', width: 105, cellType: 'date' },
  ];

  // Unmatched branches in this project
  readonly unmatchedBranches = computed<GitBranchItem[]>(() => {
    const summary = this.gitSummary();
    if (!summary) return [];
    return summary.activeBranches.filter((b) => !b.ticketId);
  });

  /** Release/Tag จัดกลุ่มตาม repo (รองรับหลาย git เช่น R&D) */
  readonly releasesByRepo = computed<
    { repoId: string; repoName: string; items: ProjectGitReleaseItem[] }[]
  >(() => {
    const summary = this.gitSummary();
    if (!summary?.releases?.length) return [];
    const order: string[] = [];
    const map = new Map<string, { repoId: string; repoName: string; items: ProjectGitReleaseItem[] }>();
    for (const rel of summary.releases) {
      const key = rel.repoId || rel.repoName;
      let bucket = map.get(key);
      if (!bucket) {
        bucket = { repoId: rel.repoId, repoName: rel.repoName, items: [] };
        map.set(key, bucket);
        order.push(key);
      }
      bucket.items.push(rel);
    }
    return order.map((k) => map.get(k)!);
  });

  protected formatReleaseAt(raw: string): string {
    if (!raw) return '—';
    return formatDateTime(raw);
  }

  // Unique Members working on this project
  /** Team id → name, for the Teams tab badges (falls back to the id). */
  protected readonly teamNames = computed(() => new Map(this.scorecard.teams().map((team) => [team.id, team.name])));

  readonly projectMembers = computed<{ personId: string; name: string; ticketCount: number; totalMd: number }[]>(() => {
    const tickets = this.projectTickets();
    const peopleMap = this.scorecard.peopleById();
    const map = new Map<string, { personId: string; name: string; ticketCount: number; totalMd: number }>();

    for (const t of tickets) {
      const pid = t.assigneeId || 'unassigned';
      const person = peopleMap.get(pid);
      const name = person ? person.nickname || person.fullName : pid === 'unassigned' ? 'ยังไม่มอบหมาย' : pid;
      const existing = map.get(pid) ?? { personId: pid, name, ticketCount: 0, totalMd: 0 };
      existing.ticketCount++;
      existing.totalMd += Number(t.estimateMd) || 0;
      map.set(pid, existing);
    }

    return Array.from(map.values())
      .map((row) => ({ ...row, totalMd: Math.round(row.totalMd * 100) / 100 }))
      .sort((a, b) => b.totalMd - a.totalMd || b.ticketCount - a.ticketCount);
  });

  constructor() {
    // ?tab= opens a tab directly (links from other pages and the manual).
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const tab = params.get('tab');
      if (tab && TABS.some((t) => t.id === tab)) {
        this.activeTab.set(tab as ProjectDetailTab);
      }
    });
    effect(() => {
      const id = this.routeProjectId();
      if (id) {
        void this.loadProject(id);
      }
    });
  }

  protected selectTab(tab: ProjectDetailTab): void {
    this.activeTab.set(tab);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'overview' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  async loadProject(id: string) {
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.errorMsg.set('');
    this.myProjectAccess.set(null);
    this.gitSummary.set(null);
    this.gitLoaded.set(false);
    this.serverTickets.set(null);

    try {
      const res = await this.api.getProjectDetail(id);
      if (seq !== this.loadSeq) return;
      if (res.ok && res.project) {
        this.project.set(res.project);
        this.myProjectAccess.set(res.myProjectAccess ?? null);
        this.selectedRepoIds.set(res.project.gitRepoIds || []);
        this.repoRoles.set({ ...(res.project.gitRepoRoles ?? {}) });

        void this.loadProjectTickets(String(res.project.id), seq);
        void this.loadMemberships(String(res.project.id), seq);
        void this.loadGitSummary(id, seq);
        void this.loadAvailableGitRepos();
      } else {
        this.errorMsg.set(res.message || 'ไม่พบข้อมูลโปรเจกต์');
      }
    } catch (err: any) {
      if (seq !== this.loadSeq) return;
      this.errorMsg.set(err.message || 'เกิดข้อผิดพลาดในการโหลดข้อมูลโปรเจกต์');
    } finally {
      if (seq === this.loadSeq) {
        this.loading.set(false);
      }
    }
  }

  /** Pages through /api/work-items?project= (newest first) up to SERVER_TICKET_MAX_PAGES pages. */
  private async loadProjectTickets(projectId: string, seq: number): Promise<void> {
    const pageSize = ProjectDetailPage.SERVER_TICKET_PAGE;
    const rows: Ticket[] = [];
    try {
      for (let page = 1; page <= ProjectDetailPage.SERVER_TICKET_MAX_PAGES; page += 1) {
        const res = await this.api.listWorkItems({
          project: projectId,
          statusScope: 'all',
          sort: 'updatedAt',
          dir: 'desc',
          page,
          pageSize,
        });
        if (seq !== this.loadSeq) return;
        const items = res.items ?? res.tickets ?? [];
        rows.push(...items);
        if (items.length < pageSize || rows.length >= res.total) break;
      }
      // An empty answer most likely means the list filter keys the project differently; keep the slice.
      this.serverTickets.set(rows.length > 0 ? rows : null);
    } catch {
      // keep the browser slice; the grid subtitle still says how many of the total it shows
    }
  }

  async loadGitSummary(id: string, seq = this.loadSeq) {
    try {
      const res = await this.api.getProjectGitSummary(id);
      if (seq !== this.loadSeq) return;
      if (res.ok && res.summary) {
        this.gitSummary.set(res.summary);
      }
    } catch {
      // leave the summary empty so the activity strip can say there is no Git data
    } finally {
      if (seq === this.loadSeq) this.gitLoaded.set(true);
    }
  }

  async loadAvailableGitRepos() {
    try {
      const res = await this.api.listGitLabProjects();
      if (res.projects) {
        this.availableGitRepos.set(
          res.projects.map((p: any) => ({ id: String(p.id), name: p.name || p.path })),
        );
      }
    } catch {
      this.availableGitRepos.set([]);
    }
  }

  repoNameOf(repoId: string): string {
    const known = this.availableGitRepos().find((r) => r.id === repoId)?.name;
    if (known) return known;
    const proj = this.project();
    const idx = (proj?.gitRepoIds ?? []).indexOf(repoId);
    return (idx >= 0 ? proj?.gitRepoNames?.[idx] : undefined) || repoId;
  }

  setRepoRole(repoId: string, value: unknown): void {
    this.repoRoles.update((roles) => {
      const kept = new Map(Object.entries(roles).filter(([id]) => id !== repoId));
      if (isGitRepoRole(value)) kept.set(repoId, value);
      return Object.fromEntries(kept);
    });
  }

  async saveGitRepoMapping() {
    const proj = this.project();
    if (!proj) return;

    this.saving.set(true);
    try {
      const selectedIds = this.selectedRepoIds();
      const allRepos = this.availableGitRepos();
      const selectedNames = selectedIds.map(
        (id) => allRepos.find((r) => r.id === id)?.name || id,
      );

      const selectedRoles = normalizeGitRepoRoles(this.repoRoles(), selectedIds);
      const res = await this.api.updateProject(proj.id, {
        gitRepoIds: selectedIds,
        gitRepoNames: selectedNames,
        gitRepoRoles: selectedRoles,
      });

      if (res.ok) {
        this.notice.success('บันทึกการผูก Git Repositories เรียบร้อย', 'สำเร็จ');
        this.project.update((p) =>
          p
            ? {
                ...p,
                gitRepoIds: selectedIds,
                gitRepoNames: selectedNames,
                gitRepoRoles: selectedRoles,
              }
            : null,
        );
        void this.loadGitSummary(String(proj.id));
      } else {
        this.notice.error(res.message || 'ไม่สามารถบันทึกได้', 'ผิดพลาด');
      }
    } catch (err: any) {
      this.notice.error(err.message || 'เกิดข้อผิดพลาดในการบันทึก', 'ผิดพลาด');
    } finally {
      this.saving.set(false);
    }
  }

  protected projectCommands(key: string | null | undefined): string[] | null {
    return projectDetailCommands(key);
  }

  onTicketGridRowSelected(args: any) {
    const ticketId = args?.data?.id;
    if (ticketId) {
      this.ticketDetail.open(ticketId);
    }
  }

  onCreateTicketFromBranch(branch: GitBranchItem) {
    if (this.createTicketDialog) {
      this.createTicketDialog.open(branch);
    }
  }

  onTicketCreated(payload: { ticketId?: string; branchId?: number } | string) {
    const id = typeof payload === 'string' ? payload : (payload?.ticketId ?? '');
    this.notice.success(`สร้างใบงาน ${id ? '#' + id : ''} และผูกกับ Branch สำเร็จ`, 'สำเร็จ');
    const proj = this.project();
    if (proj) {
      void this.loadGitSummary(String(proj.id));
      void this.scorecard.reloadFromApi();
    }
  }

  async loadMemberships(id: string, seq = this.loadSeq) {
    this.membershipsLoading.set(true);
    try {
      const res = await this.api.getProjectMemberships(id);
      if (seq !== this.loadSeq) return;
      this.memberships.set(res.memberships ?? []);
    } catch {
      if (seq === this.loadSeq) {
        this.memberships.set([]);
      }
    } finally {
      if (seq === this.loadSeq) {
        this.membershipsLoading.set(false);
      }
    }
  }

  protected async syncMembershipsFromMyProject(): Promise<void> {
    const proj = this.project();
    if (!proj || this.syncingMemberships()) return;
    this.syncingMemberships.set(true);
    try {
      const res = await this.api.syncProjectMemberships(proj.id);
      if (!res.ok) {
        this.notice.error(res.message || 'ซิงก์สมาชิกโปรเจกต์ไม่สำเร็จ');
        return;
      }
      this.memberships.set(res.memberships ?? []);
      this.notice.success(
        `ซิงก์สมาชิกโปรเจกต์จาก myProject เรียบร้อย (${res.synced ?? 0} รายการ)`,
      );
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ซิงก์สมาชิกโปรเจกต์ไม่สำเร็จ');
    } finally {
      this.syncingMemberships.set(false);
    }
  }

  protected openAddMembershipModal(): void {
    this.editingMembershipId.set(undefined);
    this.membershipPrincipalType.set('user');
    this.membershipPersonId.set(this.membershipPersonOptions()[0]?.value ?? '');
    this.membershipGroupId.set(this.membershipGroupOptions()[0]?.value ?? '');
    const devRole =
      masterRoles().find((r) => r.code === '31') ??
      masterRoles().find((r) => r.active !== false);
    this.membershipRoleIds.set(devRole ? [devRole.id] : []);
    this.membershipModalOpen.set(true);
  }

  protected openEditMembershipModal(m: ProjectMembership): void {
    this.editingMembershipId.set(m.id);
    this.membershipPrincipalType.set(m.principalType);
    this.membershipPersonId.set(m.personId ?? '');
    this.membershipGroupId.set(m.groupId ?? '');
    this.membershipRoleIds.set([...(m.roleIds ?? [])]);
    this.membershipModalOpen.set(true);
  }

  protected setPrincipalType(value: string): void {
    this.membershipPrincipalType.set(value === 'group' ? 'group' : 'user');
  }

  protected onMembershipRolesChange(values: unknown): void {
    this.membershipRoleIds.set(
      Array.isArray(values) ? values.map((v) => String(v)).filter(Boolean) : [],
    );
  }

  protected async saveMembershipModal(): Promise<void> {
    const proj = this.project();
    if (!proj || this.saving()) return;
    const principalType = this.membershipPrincipalType();
    const personId = this.membershipPersonId().trim();
    const groupId = this.membershipGroupId().trim();
    const roleIds = this.membershipRoleIds();
    if (principalType === 'user' && !personId) {
      this.notice.warning('กรุณาเลือกพนักงาน');
      return;
    }
    if (principalType === 'group' && !groupId) {
      this.notice.warning('กรุณาเลือกกรุ๊ป');
      return;
    }
    if (roleIds.length === 0) {
      this.notice.warning('กรุณาเลือกอย่างน้อย 1 บทบาท (Role)');
      return;
    }

    this.saving.set(true);
    try {
      const res = await this.api.saveProjectMembership(
        proj.id,
        {
          principalType,
          personId: principalType === 'user' ? personId : null,
          groupId: principalType === 'group' ? groupId : null,
          roleIds,
        },
        this.editingMembershipId(),
      );
      this.memberships.set(res.memberships ?? []);
      this.membershipModalOpen.set(false);
      this.notice.success('บันทึกสมาชิกและบทบาทในโปรเจกต์เรียบร้อยแล้ว');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกสมาชิกโปรเจกต์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected confirmDeleteMembership(m: ProjectMembership): void {
    this.pendingDeleteMembership.set(m);
    this.deleteMembershipConfirm?.open();
  }

  protected async executeDeleteMembership(): Promise<void> {
    const proj = this.project();
    const m = this.pendingDeleteMembership();
    if (!proj || !m || this.saving()) return;
    this.saving.set(true);
    try {
      const res = await this.api.deleteProjectMembership(proj.id, m.id);
      this.memberships.set(res.memberships ?? []);
      this.pendingDeleteMembership.set(null);
      this.notice.success(`ลบ "${m.principalName}" ออกจากโปรเจกต์แล้ว`);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ลบสมาชิกโปรเจกต์ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected roleBadgeTone(baseAccess: string): BadgeTone {
    switch (baseAccess) {
      case 'admin':
        return 'danger';
      case 'executive':
        return 'violet';
      case 'manager':
        return 'info';
      case 'lead':
        return 'teal';
      default:
        return 'secondary';
    }
  }
}
