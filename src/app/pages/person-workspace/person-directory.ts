import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import {
  filterPeopleByWorkspace,
  listTeamWorkspaceCards,
} from '../../../../shared/domain/workspace-scope';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { workflowStatusLabel } from '../../../../shared/domain/project-work';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { currentSession } from '../../core/session';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { ScorecardService } from '../../core/scorecard.service';
import { ChartDrillService } from '../../core/chart-drill.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { GITLAB_LINK_LABEL, GitLabLinkStatusService } from '../../core/gitlab-link-status.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { Person, Ticket, trackDisplayLabel } from '../../core/models';
import { todayInBangkok, workflowStatusOf } from '../../core/workflow';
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
  StatusBadgeComponent,
  formatDateOnly,
  levelToneMap,
  lookupTeamName,
  pageSlice,
  totalPages,
  workflowStatusToneMap,
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import { DetailDrawerComponent } from '../../shared/ui/detail-drawer/detail-drawer';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { OrgPeopleTabsComponent } from './org-people-tabs';

type DirectoryView = 'people' | 'teams';

@Component({
  selector: 'app-person-directory',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    DetailDrawerComponent,
    OrgPeopleTabsComponent,
    RouterLink,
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
    StatusBadgeComponent,
  ],
  templateUrl: './person-directory.html',
  styleUrl: './person-workspace.scss',
  providers: [TicketBrowseState],
})
export class PersonDirectoryPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly statusLabel = workflowStatusLabel;
  protected readonly formatDateOnly = formatDateOnly;

  protected readonly selectedPersonId = signal<string | null>(null);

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

  protected readonly isTeamMembersView = computed(
    () => this.route.snapshot.data['scope'] === 'team-members',
  );

  protected readonly directoryTitle = computed(() =>
    this.isTeamMembersView() ? pageName('gt-team-members') : pageName('org-people'),
  );
  protected readonly directoryDescription = computed(() =>
    this.isTeamMembersView()
      ? 'รายชื่อลูกทีมและสมาชิกในทีมที่ดูแล — คลิกการ์ดเพื่อเปิดหน้ารายคน: งาน คะแนน ปฏิทิน และบทวิเคราะห์'
      : this.directoryView() === 'teams'
        ? 'เลือกการ์ดทีมเพื่อกรองรายชื่อพนักงานในทีมนั้น'
        : 'เลือกการ์ดพนักงานเพื่อเปิดหน้ารายคน: งาน คะแนน ปฏิทิน และบทวิเคราะห์',
  );

  protected readonly directoryColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 185, cellType: 'person', personIdField: 'id' },
    { field: 'jobTitle', headerText: 'ตำแหน่ง', width: 180 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 155, cellType: 'badge' },
    { field: 'level', headerText: 'ระดับ', width: 90, cellType: 'badge' },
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

  protected readonly directoryGridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: 'people-directory-grid-v4',
      height: '480',
      pageSize: 15,
      pageSizes: [15, 30, 50, 100],
      excelExport: true,
      exportFileName: 'people-directory',
      searchKey: this.query(),
      searchFields: ['nickname', 'fullName', 'jobTitle', 'trackLabel', 'level', 'id'],
    }),
  );

  protected readonly sortOptions = [
    { text: 'เรียงตามชื่อ', value: 'name' },
    { text: 'งานเปิดมากสุดก่อน', value: 'open' },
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
    this.browse.peopleScope.set(effectiveRole() === 'member' ? 'mine' : 'team');
    inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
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

  /** กรองตาม Global scope + ขอบเขตคนจากแถบตัวกรองกลาง (เฉพาะฉัน / ของทีม / เลือกคน) */
  protected readonly filteredPeople = computed(() => {
    const q = this.query().trim().toLowerCase();
    const scope = { ...this.workspace.scope(), personId: '', personIds: [] };
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    const isMine = effectiveRole() === 'member' || this.browse.peopleScope() === 'mine';
    const picked = isMine ? null : this.browse.narrowPersonIds('');
    const base = filterPeopleByWorkspace(this.scorecard.people(), scope, this.workspace.activeCycle())
      .filter((person) => {
        if (isMine) return person.id === selfId;
        if (picked) return picked.has(person.id);
        return true;
      });
    const noExplicitGroup =
      !this.workspace.groupFilterValue() && (!this.workspace.teamId() || this.workspace.teamId() === 'All');
    const scoped = (() => {
      if (!this.isTeamMembersView() || isMine || picked || !noExplicitGroup) return base;
      const selfPerson = this.scorecard.people().find((p) => p.id === selfId);
      const selfTeamId = selfPerson ? resolvePersonTeamId(selfPerson) : '';
      const related = base.filter(
        (person) =>
          person.id === selfId ||
          person.managerId === selfId ||
          (selfTeamId !== '' && resolvePersonTeamId(person) === selfTeamId),
      );
      return related.length > 0 ? related : base;
    })();
    const named = scoped.slice().sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
    // มุมตารางค้นในแถบตาราง จึงไม่กรองรายชื่อซ้ำด้วยช่องค้นหาของการ์ด
    if (!q || this.viewMode() === 'table') return named;
    return named.filter(
      (person) =>
        person.nickname.toLowerCase().includes(q) ||
        person.fullName.toLowerCase().includes(q) ||
        (person.role ?? '').toLowerCase().includes(q) ||
        (person.jobTitle ?? '').toLowerCase().includes(q),
    );
  });

  protected readonly personCards = computed(() => {
    const tickets = this.closedSource.tickets();
    const teams = this.scorecard.teams();
    const cards = this.filteredPeople().map((person) => {
      const mine = tickets.filter((t) => t.assigneeId === person.id);
      const openCount = mine.filter((t) => !t.closed).length;
      const closedCount = mine.length - openCount;
      const trackLabel = trackDisplayLabel(person.track);
      const gitlab = this.gitlabLinks.statusOf(person.id);
      const isTech = ['RD', 'RND', 'QA', 'INFRA'].includes(person.track) || gitlab?.status === 'ok';
      const showGitlabBadge = gitlab && (isTech || gitlab.status !== 'empty');
      return {
        person,
        openCount,
        closedCount,
        trackLabel,
        teamName: lookupTeamName(resolvePersonTeamId(person), teams),
        gitlab: showGitlabBadge ? GITLAB_LINK_LABEL[gitlab.status] : null,
        badges: [
          { label: person.level, tone: levelToneMap[person.level] ?? 'secondary' as const },
          ...(showGitlabBadge ? [{ label: GITLAB_LINK_LABEL[gitlab.status].label, tone: GITLAB_LINK_LABEL[gitlab.status].tone }] : []),
        ],
        stats: [
          { label: 'ใบเปิด', value: String(openCount) },
          { label: 'ปิดแล้ว', value: String(closedCount) },
        ],
      };
    });
    if (this.sortMode() === 'open') {
      return cards.sort((a, b) => b.openCount - a.openCount || a.person.nickname.localeCompare(b.person.nickname, 'th'));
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
    const totalOpen = this.directoryOpenTickets().length;
    return {
      peopleCount: cards.length,
      teamCount: this.teamCards().length,
      totalClosed: cards.reduce((sum, card) => sum + card.closedCount, 0),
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

  protected readonly selectedCard = computed(() => {
    const id = this.selectedPersonId();
    return id ? this.personCards().find((c) => c.person.id === id) ?? null : null;
  });

  protected readonly previewTickets = computed<Ticket[]>(() => {
    const id = this.selectedPersonId();
    if (!id) return [];
    return this.closedSource
      .tickets()
      .filter((t) => !t.closed && t.assigneeId === id && workflowStatusOf(t) !== 'Done')
      .slice()
      .sort((a, b) =>
        (a.dueOn || a.firstDueOn || '9999-12-31').localeCompare(b.dueOn || b.firstDueOn || '9999-12-31'),
      )
      .slice(0, 10);
  });

  protected readonly previewOverdueCount = computed(() => {
    const id = this.selectedPersonId();
    if (!id) return 0;
    const today = todayInBangkok();
    return this.closedSource
      .tickets()
      .filter((t) => !t.closed && t.assigneeId === id && Boolean(t.dueOn || t.firstDueOn) && (t.dueOn || t.firstDueOn || '') < today)
      .length;
  });

  protected selectPerson(personId: string): void {
    if (!personId) return;
    this.selectedPersonId.set(personId);
  }

  protected closePreview(): void {
    this.selectedPersonId.set(null);
  }

  protected openPersonFullPage(personId: string): void {
    this.closePreview();
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }

  protected openTicket(id: string): void {
    this.ticketDetail.open(id);
  }

  protected ticketStatus(t: Ticket): string {
    return workflowStatusOf(t);
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    this.cardPage.set(1);
  }

  protected setSortMode(value: string): void {
    if (value === 'name' || value === 'open') {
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
