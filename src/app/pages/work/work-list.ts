import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { projectDetailCommands } from '../../core/project-link';
import type { DataStateChangeEventArgs } from '@syncfusion/ej2-angular-grids';
import {
  ApiClient,
  ListQueryParams,
  listQueryFromGridState,
} from '../../core/api-client';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import {
  browseRemoteQuery,
  workHubRemoteScope,
  countTicketBrowseStatuses,
  viewerTeamId,
} from '../../core/ticket-browse';
import { currentViewer, openprojectProjectCatalog } from '../../core/admin-settings';
import { currentSession } from '../../core/session';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { ViewportService } from '../../core/viewport.service';
import { workListRows, type WorkListRow } from '../../core/work-views';
import { workHubBrowsedTickets, workHubPeopleTickets } from './work-browse';
import {
  FilterChipsComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  planToneMap,
  TicketBrowseBarComponent,
  toneForPriority,
  toneForTicketType,
  toneForWeekLabel,
  workflowStatusToneMap,
  type BadgeTone,
} from '../../shared/ui';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  SfGridRemoteData,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { WorkHubFilter } from './work-hub-filter';

const WORK_LIST_REMOTE_SORT = new Set([
  'id',
  'module',
  'estimateMd',
  'actualMd',
  'assigneeId',
  'workflowStatus',
  'closedOn',
  'dueOn',
  'firstDueOn',
  'track',
  'size',
  'type',
]);

@Component({
  selector: 'app-work-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    FilterChipsComponent,
    SfButtonComponent,
    PageWorkspaceComponent,
    StatusBadgeComponent,
    SectionCardComponent,
    PersonAvatarComponent,
    SfGridComponent,
    SfMessageComponent,
    SfTextBoxComponent,
    TicketBrowseBarComponent,
  ],
  templateUrl: './work-list.html',
})
export class WorkList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly listModeOptions = [
    { id: 'open', label: 'งานที่เปิด' },
    { id: 'score', label: 'คะแนนตอนปิด' },
  ];
  protected readonly weekChipOptions = [
    { id: '-1', label: 'สัปดาห์ก่อน' },
    { id: '0', label: 'สัปดาห์นี้' },
    { id: '1', label: 'สัปดาห์หน้า' },
  ];
  protected readonly dueChipOptions = [
    { id: 'all', label: 'ทุกช่วงวัน' },
    { id: 'overdue', label: 'เลยกำหนด' },
    { id: 'today', label: 'วันนี้' },
    { id: 'tomorrow', label: 'พรุ่งนี้' },
    { id: 'thisWeek', label: 'ในสัปดาห์' },
    { id: 'later', label: 'ภายหลัง' },
  ];
  protected weekChipValue(): string {
    const offset = this.hub.weekOffset();
    return offset === -1 || offset === 0 || offset === 1 ? String(offset) : '0';
  }
  protected setWeekChip(value: string): void {
    const offset = Number(value);
    if (offset === -1 || offset === 0 || offset === 1) {
      this.hub.weekOffset.set(offset);
    }
  }
  protected setDueChip(value: string): void {
    if (
      value === 'all' ||
      value === 'overdue' ||
      value === 'today' ||
      value === 'tomorrow' ||
      value === 'thisWeek' ||
      value === 'later'
    ) {
      this.hub.dueBucket.set(value);
    }
  }

  protected onListMode(id: string): void {
    if (id === 'score') {
      void this.router.navigate(['/quality/tickets'], { queryParamsHandling: 'preserve' });
    }
  }

  constructor() {
    if (this.route.snapshot.queryParamMap.get('people') === 'mine') {
      this.browse.setPeopleScope('mine');
    }
  }
  private readonly scorecard = inject(ScorecardService);
  protected readonly hub = inject(WorkHubFilter);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly api = inject(ApiClient, { optional: true });

  protected readonly groupByProject = signal(true);
  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly planToneMap = planToneMap;
  protected readonly isMine = computed(() => this.hub.scope() === 'mine');

  private readonly remotePage = signal(1);
  private readonly remotePageSize = signal(15);
  private readonly remoteSort = signal('id');
  private readonly remoteDir = signal<'asc' | 'desc'>('asc');
  private readonly remoteRows = signal<WorkListRow[]>([]);
  private readonly remoteTotal = signal(0);
  private remoteLoadSeq = 0;
  /**
   * False until the first server page is in. Until then the page shows a loading line, not the
   * grid, which would say "no matching data" for up to a second on every return to this tab.
   */
  protected readonly remoteReady = signal(false);

  protected readonly useRemote = computed(
    () => Boolean(this.api) && this.scorecard.usingApi(),
  );

  private readonly viewport = inject(ViewportService);

  protected readonly columns = computed<SfGridColumn[]>(() => {
    const mobile = this.viewport.isMobile();
    return [
    { field: 'workLabel', headerText: 'ใบงาน', width: mobile ? 148 : 185 },
    { field: 'projectLabel', headerText: 'โปรเจกต์', width: 115, visible: !mobile },
    { field: 'teamLabel', headerText: 'ทีม', width: 95, visible: false },
    { field: 'type', headerText: 'ประเภท', width: 100, visible: false },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 120, visible: !mobile },
    { field: 'status', headerText: 'สถานะ', width: mobile ? 88 : 105 },
    { field: 'priorityLabel', headerText: 'ความสำคัญ', width: 95, visible: false },
    { field: 'size', headerText: 'ขนาด', width: 76, visible: !mobile },
    { field: 'dueOnLabel', headerText: 'กำหนดส่ง', width: mobile ? 82 : 105 },
    { field: 'policyDateLabel', headerText: 'กำหนดตาม Policy', width: 120, visible: false },
    { field: 'policySlaLabel', headerText: 'สถานะ Policy', width: 120, visible: !mobile },
    { field: 'receiptDateLabel', headerText: 'วันรับเรื่อง', width: 105, visible: false },
    { field: 'alertDateLabel', headerText: 'วันเตือน', width: 105, visible: false },
    { field: 'replyDateLabel', headerText: 'วันตอบกลับ', width: 105, visible: false },
    { field: 'closedOnLabel', headerText: 'วันปิดงาน', width: 100, visible: false },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 115, visible: false },
    { field: 'unplannedLabel', headerText: 'แผน', width: 95, visible: false },
    {
      field: 'action',
      headerText: 'จัดการ',
      width: 74,
      visible: !mobile,
      textAlign: 'Center',
      allowFiltering: false,
      allowSorting: false,
    },
  ];
  });

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: this.viewport.isMobile()
        ? this.useRemote()
          ? 'work-operational-list-grid-v16-mobile-remote'
          : 'work-operational-list-grid-v16-mobile'
        : this.isMine()
        ? this.useRemote()
          ? 'my-work-operational-list-grid-v15-remote'
          : 'my-work-operational-list-grid-v15'
        : this.useRemote()
          ? 'work-operational-list-grid-v15-remote'
          : 'work-operational-list-grid-v15',
      enablePersistence: !this.viewport.isMobile(),
      filtering: 'Excel',
      grouping: this.useRemote() ? false : this.groupByProject(),
      groupColumns: this.useRemote() || !this.groupByProject() ? [] : ['projectLabel'],
      autoFreezeDesktop: 2,
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      exportFileName: this.isMine() ? 'my-work-list' : 'team-work-list',
      search: false,
      remote: this.useRemote(),
    }),
  );

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly hubOptions = computed(() => this.hub.filterOptions(this.scorecard.people(), true));

  /** ใบที่ผ่านสัปดาห์/ถังวัน/ค้นหา และทีม-สายจาก Global — คนที่เลือกบน Global มาก่อนแถบสถานะ */
  private readonly peopleTickets = computed(() =>
    workHubPeopleTickets(
      this.scorecard.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));

  protected readonly personOptions = computed(() =>
    this.scorecard
      .people()
      .filter((person) => person.active !== false)
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
      .map((person) => ({ text: person.nickname, value: person.id })),
  );

  protected readonly localRows = computed(() =>
    workListRows(
      workHubBrowsedTickets(
        this.scorecard.tickets(),
        this.scorecard.people(),
        this.hubOptions(),
        this.browseQuery(),
      ),
      this.scorecard.people(),
      { statusScope: 'all', track: 'All', query: '', dueBucket: 'all' },
    ),
  );

  protected readonly remoteGridData = computed<SfGridRemoteData<WorkListRow>>(() => ({
    result: this.withProjectNames(this.remoteRows()),
    count: this.remoteTotal(),
  }));

  /** Tickets keep the myProject project id or identifier; show the project name instead. */
  private readonly projectNames = computed(() => {
    const names = new Map<string, string>();
    for (const project of openprojectProjectCatalog()) {
      const name = project.name?.trim();
      if (!name) continue;
      if (project.identifier) names.set(project.identifier, name);
      names.set(String(project.id), name);
    }
    return names;
  });

  private withProjectNames(rows: WorkListRow[]): WorkListRow[] {
    const names = this.projectNames();
    if (names.size === 0) return rows;
    return rows.map((row) => {
      const name = names.get(row.projectLabel);
      return name ? { ...row, projectLabel: name } : row;
    });
  }

  protected readonly gridData = computed(() =>
    this.useRemote() ? this.remoteGridData() : this.withProjectNames(this.localRows()),
  );

  protected readonly rows = computed(() =>
    this.useRemote() ? this.remoteRows() : this.localRows(),
  );

  protected readonly totalRowCount = computed(() =>
    this.useRemote() ? this.remoteTotal() : this.localRows().length,
  );

  private readonly reloadRemote = effect(() => {
    if (!this.useRemote()) return;
    this.hub.query();
    this.hub.track();
    this.hub.teamId();
    this.hub.opProject();
    this.hub.opType();
    this.hub.dueBucket();
    this.hub.weekOffset();
    this.hub.assigneeIds();
    this.workspace.track();
    this.workspace.teamId();
    this.workspace.opProject();
    this.workspace.opType();
    this.browseQuery();
    this.remotePage();
    this.remotePageSize();
    this.remoteSort();
    this.remoteDir();
    void this.loadRemoteRows();
  });

  protected onBrowsePeopleScope(value: string): void {
    this.browse.setPeopleScope(value);
    this.remotePage.set(1);
  }

  protected onBrowsePeople(ids: string[]): void {
    this.browse.setPersonIds(ids);
    this.remotePage.set(1);
  }

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
    this.remotePage.set(1);
  }

  protected toggleGroupByProject(): void {
    if (this.useRemote()) return;
    this.groupByProject.update((v) => !v);
  }

  protected typeTone(label: string): BadgeTone {
    return toneForTicketType(label);
  }

  protected priorityTone(label: string): BadgeTone {
    return toneForPriority(label);
  }

  protected weekTone(label: string): BadgeTone {
    return toneForWeekLabel(label);
  }

  protected projectLink(key: string): string[] | null {
    return projectDetailCommands(key);
  }

  protected assigneeIdOf(label: string): string {
    const name = (label ?? '').split('·')[0]?.trim().toLowerCase() ?? '';
    if (!name) return '';
    return (
      this.scorecard.people().find(
        (person) => person.nickname.toLowerCase() === name || person.id.toLowerCase() === name,
      )?.id ?? ''
    );
  }

  protected openDetail(id: string, event?: Event): void {
    event?.stopPropagation();
    if (!id) return;
    this.ticketDetail.open(id);
  }

  protected onRowSelected(event: { data?: unknown }): void {
    const id = (event.data as { id?: string } | undefined)?.id;
    if (id) this.openDetail(id);
  }

  protected onGridDataStateChange(state: DataStateChangeEventArgs): void {
    if (!this.useRemote()) return;
    const mapped = listQueryFromGridState(state);
    if (mapped.page) this.remotePage.set(mapped.page);
    if (mapped.pageSize) this.remotePageSize.set(mapped.pageSize);
    if (mapped.sort && WORK_LIST_REMOTE_SORT.has(mapped.sort)) {
      this.remoteSort.set(mapped.sort);
    } else if (mapped.sort) {
      this.remoteSort.set('id');
    }
    if (mapped.dir) this.remoteDir.set(mapped.dir);
    if (mapped.q != null) {
      this.hub.query.set(mapped.q);
      this.remotePage.set(1);
    }
  }

  private buildRemoteQuery(): ListQueryParams {
    const track = this.hub.track() !== 'All' ? this.hub.track() : this.workspace.track();
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    const project = this.hub.opProject() || this.workspace.opProject();
    const opType = this.hub.opType() || this.workspace.opType();
    const remote = browseRemoteQuery(this.browseQuery());
    const scope = workHubRemoteScope(this.browseQuery(), globalTeam, this.hub.assigneeIds());
    return {
      page: Math.max(1, this.remotePage()),
      pageSize: Math.max(1, this.remotePageSize()),
      sort: this.remoteSort(),
      dir: this.remoteDir(),
      q: this.hub.query().trim() || undefined,
      track: track && track !== 'All' ? String(track) : undefined,
      teamId: scope.teamId,
      assigneeId: scope.assigneeId,
      assigneeIds: scope.assigneeIds,
      project: project || undefined,
      opType: opType || undefined,
      statusScope: remote.statusScope,
    };
  }

  private async loadRemoteRows(): Promise<void> {
    if (!this.api || !this.useRemote()) return;
    const query = this.browseQuery();
    const remote = browseRemoteQuery(query);
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    // "ของทีม" follows the global team here (like workHubPeopleTickets), so there is no team clash.
    if (workHubRemoteScope(query, globalTeam, this.hub.assigneeIds()).emptySelection) {
      this.remoteRows.set([]);
      this.remoteTotal.set(0);
      this.remoteReady.set(true);
      return;
    }
    const seq = ++this.remoteLoadSeq;
    try {
      const res = await this.api.listWorkItems(this.buildRemoteQuery());
      if (seq !== this.remoteLoadSeq) return;
      const tickets = res.tickets ?? res.items ?? res.result ?? [];
      const browsed = workHubBrowsedTickets(
        tickets,
        this.scorecard.people(),
        {
          ...this.hub.filterOptions(this.scorecard.people(), true),
          query: '',
          track: 'All',
          teamId: undefined,
          opProject: undefined,
          opType: undefined,
          statusScope: 'all',
        },
        query,
      );
      const mapped = workListRows(browsed, this.scorecard.people(), {
        ...this.hub.filterOptions(this.scorecard.people()),
        // dueBucket/week คงกรองฝั่ง client บนหน้าปัจจุบันจนกว่า API จะรองรับ
        statusScope: 'all',
        track: 'All',
        query: '',
        assigneeId: undefined,
        assigneeIds: undefined,
        teamId: undefined,
        opProject: undefined,
        opType: undefined,
      });
      this.remoteRows.set(mapped);
      const serverTotal = res.count ?? res.total ?? mapped.length;
      this.remoteTotal.set(remote.clientNarrows ? mapped.length : serverTotal);
      if (res.page && res.page > 0) this.remotePage.set(res.page);
      if (res.pageSize && res.pageSize > 0) this.remotePageSize.set(res.pageSize);
      this.remoteReady.set(true);
    } catch {
      if (seq !== this.remoteLoadSeq) return;
      this.remoteRows.set([]);
      this.remoteTotal.set(0);
      this.remoteReady.set(true);
    }
  }
}
