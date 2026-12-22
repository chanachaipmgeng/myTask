import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import {
  filterPeopleByWorkspace,
  listTeamWorkspaceCards,
} from '../../../../shared/domain/workspace-scope';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { effectiveRole } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { ChartDrillService } from '../../core/chart-drill.service';
import { GITLAB_LINK_LABEL, GitLabLinkStatusService } from '../../core/gitlab-link-status.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { Person, trackDisplayLabel } from '../../core/models';
import {
  CARD_PAGE_SIZE,
  CardSortMode,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  ProfileCardComponent,
  SectionCardComponent,
  StaggerDirective,
  levelToneMap,
  lookupTeamName,
  pageSlice,
  totalPages,
  trackToneMap,
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';

type DirectoryView = 'people' | 'teams';

@Component({
  selector: 'app-person-directory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    TabScrollerDirective,
    SfButtonComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
    SfGridComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    ProfileCardComponent,
    SectionCardComponent,
    StaggerDirective,
  ],
  templateUrl: './person-directory.html',
  styleUrl: './person-workspace.scss',
})
export class PersonDirectoryPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly chartDrill = inject(ChartDrillService);
  protected readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed in the last 180 days: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly query = signal('');
  protected readonly sortMode = signal<CardSortMode>('name');
  protected readonly cardPage = signal(1);
  protected readonly cardPageSize = CARD_PAGE_SIZE;
  protected readonly viewMode = signal<'grid' | 'table'>(
    this.route.snapshot.queryParamMap.get('mode') === 'table' ? 'table' : 'grid',
  );
  protected readonly viewModeOptions: FilterChipOption[] = [
    { id: 'grid', label: 'การ์ด' },
    { id: 'table', label: 'ตาราง' },
  ];
  protected readonly directoryView = signal<DirectoryView>('people');
  protected readonly teamQuery = signal('');

  /** Same roles as the /org/teams/:teamId route guard. */
  protected readonly canOpenTeamWorkspace = computed(() =>
    ['admin', 'executive', 'manager', 'lead'].includes(effectiveRole()),
  );

  protected openTeamWorkspace(teamId: string, event: Event): void {
    event.stopPropagation();
    if (!teamId) return;
    // Workspace ทีมล็อกทีมเองเฉพาะตอนอยู่ในหน้า — ไม่เปลี่ยนตัวกรองทีมที่ผู้ใช้เลือกไว้
    void this.workspace.navigateWithFilter(['/org/teams', teamId, 'work']);
  }

  protected readonly directoryTitle = computed(() => pageName('org-people'));
  protected readonly directoryDescription = computed(() =>
    this.directoryView() === 'teams'
      ? 'เลือกการ์ดทีมเพื่อกรองรายชื่อพนักงานในทีมนั้น'
      : 'เลือกการ์ดพนักงานเพื่อเปิด Workspace งาน คะแนน ปฏิทิน และบทวิเคราะห์รายบุคคล',
  );

  protected readonly directoryColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 185, cellType: 'person', personIdField: 'id' },
    { field: 'jobTitle', headerText: 'ตำแหน่ง', width: 180 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 155, cellType: 'badge' },
    { field: 'level', headerText: 'ระดับ', width: 90, cellType: 'badge' },
    { field: 'index', headerText: 'ดัชนีพัฒนาการ', width: 140, format: 'N1', cellType: 'progress' },
    { field: 'openCount', headerText: 'งานเปิด', width: 95, textAlign: 'Right', cellType: 'metric' },
    { field: 'closedCount', headerText: 'ปิดแล้ว', width: 95, textAlign: 'Right', cellType: 'metric' },
    {
      field: 'gitlabLabel',
      headerText: 'GitLab',
      width: 150,
      cellType: 'badge',
      toneMap: Object.fromEntries(Object.values(GITLAB_LINK_LABEL).map((v) => [v.label, v.tone])),
    },
    { field: 'actions', headerText: 'จัดการ', width: 140, allowSorting: false },
  ];

  protected readonly directoryGridOptions: SfGridOptions = listGridOptions({
    id: 'people-directory-grid-v3',
    height: '480',
    search: false,
    pageSize: 15,
    pageSizes: [15, 30, 50, 100],
    excelExport: true,
    exportFileName: 'people-directory',
  });

  protected readonly sortOptions = [
    { text: 'เรียงตามชื่อ', value: 'name' },
    { text: 'เรียงตามดัชนี (สูง→ต่ำ)', value: 'index' },
  ];

  private readonly routeDirectoryView = toSignal(
    this.route.queryParamMap.pipe(
      map((params): DirectoryView => (params.get('view') === 'teams' ? 'teams' : 'people')),
    ),
    {
      initialValue:
        this.route.snapshot.queryParamMap.get('view') === 'teams' ? ('teams' as const) : ('people' as const),
    },
  );

  private readonly routeViewMode = toSignal(
    this.route.queryParamMap.pipe(
      map((params): 'grid' | 'table' => (params.get('mode') === 'table' ? 'table' : 'grid')),
    ),
    {
      initialValue:
        this.route.snapshot.queryParamMap.get('mode') === 'table' ? ('table' as const) : ('grid' as const),
    },
  );

  private readonly gitlabLinks = inject(GitLabLinkStatusService);

  constructor() {
    void this.gitlabLinks.load();
    effect(() => {
      const view = this.routeDirectoryView();
      if (this.directoryView() !== view) {
        this.directoryView.set(view);
      }
      const mode = this.routeViewMode();
      if (this.viewMode() !== mode) {
        this.viewMode.set(mode);
      }
    });
    // สาย/ทีมเลือกจากแถบตัวกรองหลัก — เปลี่ยนแล้วกลับไปหน้าแรกของการ์ด
    effect(() => {
      this.workspace.track();
      this.workspace.teamId();
      untracked(() => this.cardPage.set(1));
    });
  }

  protected readonly teamCards = computed(() => {
    const all = listTeamWorkspaceCards(this.scorecard.people(), this.scorecard.teams());
    const allowed = this.workspace.allowedTeams();
    const scoped = allowed === null ? all : all.filter((card) => allowed.includes(card.id));
    const q = this.teamQuery().trim().toLowerCase();
    if (!q) {
      return scoped;
    }
    return scoped.filter(
      (card) =>
        card.name.toLowerCase().includes(q) ||
        card.trackSummary.toLowerCase().includes(q) ||
        card.leadName.toLowerCase().includes(q) ||
        card.id.toLowerCase().includes(q),
    );
  });

  protected readonly teamMemberTotal = computed(() =>
    this.teamCards().reduce((sum, card) => sum + card.memberCount, 0),
  );

  protected teamMembersPreview(teamId: string): Person[] {
    return this.scorecard
      .people()
      .filter((p) => p.active !== false && resolvePersonTeamId(p) === teamId)
      .slice(0, 4);
  }

  protected setDirectoryView(view: DirectoryView): void {
    this.directoryView.set(view);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        view: view === 'teams' ? 'teams' : null,
        ...(view === 'teams' ? { mode: null } : {}),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected setViewMode(id: string): void {
    const mode: 'grid' | 'table' = id === 'table' ? 'table' : 'grid';
    this.viewMode.set(mode);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { mode: mode === 'table' ? 'table' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected setTeamQuery(value: string): void {
    this.teamQuery.set(value);
  }

  protected openTeamCard(teamId: string): void {
    this.workspace.setTeam(teamId);
    this.setDirectoryView('people');
  }

  /** กรองตาม Global scope (team/track) — ไม่ซ้อน personId จาก route */
  protected readonly filteredPeople = computed(() => {
    const q = this.query().trim().toLowerCase();
    const scope = { ...this.workspace.scope(), personId: '', personIds: [] };
    return filterPeopleByWorkspace(this.scorecard.people(), scope, this.workspace.activeCycle())
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
      .filter((person) => {
        if (!q) return true;
        return (
          person.nickname.toLowerCase().includes(q) ||
          person.fullName.toLowerCase().includes(q) ||
          (person.role ?? '').toLowerCase().includes(q) ||
          (person.jobTitle ?? '').toLowerCase().includes(q)
        );
      });
  });

  protected readonly personCards = computed(() => {
    const rowsById = new Map(this.scorecard.personRows().map((r) => [r.id, r]));
    const tickets = this.closedSource.tickets();
    const teams = this.scorecard.teams();
    const cards = this.filteredPeople().map((person) => {
      const row = rowsById.get(person.id);
      const mine = tickets.filter((t) => t.assigneeId === person.id);
      const openCount = mine.filter((t) => !t.closed).length;
      const closedCount = mine.length - openCount;
      const index = row?.index ?? 0;
      const target = row?.target ?? 75;
      const trackLabel = trackDisplayLabel(person.track);
      const gitlab = this.gitlabLinks.statusOf(person.id);
      const isTech = ['RD', 'RND', 'QA', 'INFRA'].includes(person.track) || gitlab?.status === 'ok';
      const showGitlabBadge = gitlab && (isTech || gitlab.status !== 'empty');
      return {
        person,
        index,
        indexLabel: index.toFixed(1),
        target,
        onTarget: index >= target,
        openCount,
        closedCount,
        trackLabel,
        teamName: lookupTeamName(resolvePersonTeamId(person), teams),
        gitlab: showGitlabBadge ? GITLAB_LINK_LABEL[gitlab.status] : null,
        badges: [
          { label: trackLabel, tone: trackToneMap[person.track] ?? 'info' as const },
          { label: person.level, tone: levelToneMap[person.level] ?? 'secondary' as const },
          ...(showGitlabBadge ? [{ label: GITLAB_LINK_LABEL[gitlab.status].label, tone: GITLAB_LINK_LABEL[gitlab.status].tone }] : []),
        ],
        stats: [
          { label: 'ดัชนี', value: index.toFixed(1) },
          { label: 'ใบเปิด', value: String(openCount) },
          { label: 'ปิดแล้ว', value: String(closedCount) },
        ],
      };
    });
    if (this.sortMode() === 'index') {
      return cards.sort((a, b) => b.index - a.index || a.person.nickname.localeCompare(b.person.nickname, 'th'));
    }
    return cards.sort((a, b) => a.person.nickname.localeCompare(b.person.nickname, 'th'));
  });

  protected readonly directoryTableRows = computed(() =>
    this.personCards().map((card) => ({
      id: card.person.id,
      nickname: card.person.nickname,
      fullName: card.person.fullName,
      jobTitle: card.person.jobTitle || card.person.role || '—',
      track: card.person.track,
      trackLabel: card.trackLabel,
      level: card.person.level,
      index: card.index,
      target: card.target,
      openCount: card.openCount,
      closedCount: card.closedCount,
      gitlabLabel: card.gitlab?.label ?? '—',
    })),
  );

  /** ใบเปิดของทุกคนในหน้านี้ — แหล่งเดียวของการ์ด «งานเปิดรวม» ทั้งตัวเลขและรายการเมื่อกด */
  private readonly directoryOpenTickets = computed(() => {
    const ids = new Set(this.filteredPeople().map((p) => p.id));
    return this.closedSource.tickets().filter((t) => !t.closed && ids.has(t.assigneeId));
  });

  /** การ์ด «งานเปิดรวม» → ใบเปิดของคนในหน้านี้ */
  protected openDirectoryOpenTickets(): void {
    this.chartDrill.openTickets('งานเปิดรวมของคนในหน้านี้', this.directoryOpenTickets(), {
      note: `${this.filteredPeople().length} คน`,
      emptyText: 'ไม่มีใบเปิด',
    });
  }

  protected readonly directoryStats = computed(() => {
    const cards = this.personCards();
    const rows = this.directoryTableRows();
    const scored = rows.filter((r) => r.index > 0);
    const avgIndex =
      scored.length > 0
        ? (scored.reduce((sum, r) => sum + r.index, 0) / scored.length).toFixed(1)
        : '—';
    const totalOpen = this.directoryOpenTickets().length;
    return {
      peopleCount: cards.length,
      teamCount: this.teamCards().length,
      avgIndex,
      scoredCount: scored.length,
      totalOpen,
      /** Org-wide only when user has unrestricted access and more than 1 team is visible. */
      allTeams:
        this.workspace.allowedTeams() === null &&
        !(this.workspace.scope().teamId ?? '').trim() &&
        this.teamCards().length > 1,
    };
  });

  protected readonly totalCardPages = computed(() => totalPages(this.personCards().length, this.cardPageSize));

  protected readonly pagedPersonCards = computed(() =>
    pageSlice(this.personCards(), this.cardPage(), this.cardPageSize),
  );

  protected selectPerson(personId: string): void {
    if (!personId) return;
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    this.cardPage.set(1);
  }

  protected setSortMode(value: string): void {
    if (value === 'name' || value === 'index') {
      this.sortMode.set(value);
      this.cardPage.set(1);
    }
  }

  protected setCardPage(page: number): void {
    if (page >= 1 && page <= this.totalCardPages()) {
      this.cardPage.set(page);
    }
  }
}
