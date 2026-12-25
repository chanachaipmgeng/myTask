import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { projectDetailCommands } from '../../core/project-link';
import type { DataStateChangeEventArgs } from '@syncfusion/ej2-angular-grids';
import {
  ApiClient,
  ListQueryParams,
  gridFilterPredicates,
  remoteFilterFieldMap,
  gridStateSearch,
  listQueryFromGridState,
} from '../../core/api-client';
import { ScorecardService } from '../../core/scorecard.service';
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import {
  browseRemoteQuery,
  browseStatusFilters,
  workHubRemoteScope,
  countTicketBrowseStatuses,
  ticketMatchesBrowseStatus,
  viewerTeamId,
} from '../../core/ticket-browse';
import { closedWindowNote, splitDoneByWindow } from '../../../../shared/domain/closed-window';
import { todayInBangkok } from '../../../../shared/domain/workflow';
import { currentViewer, openprojectProjectCatalog } from '../../core/admin-settings';
import { currentSession } from '../../core/session';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { ViewportService } from '../../core/viewport.service';
import { workListRows, type WorkListRow } from '../../core/work-views';
import { workHubBrowsedTickets, workHubPeopleTickets } from './work-browse';
import {
  AssigneeButtonComponent,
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
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  SfGridRemoteData,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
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
    AssigneeButtonComponent,
    ClosedDataNoticeComponent,
    RouterLink,
    FilterChipsComponent,
    SfButtonComponent,
    PageWorkspaceComponent,
    StatusBadgeComponent,
    SectionCardComponent,
    PersonAvatarComponent,
    SfGridComponent,
    SfMessageComponent,
    TicketBrowseBarComponent,
  ],
  templateUrl: './work-list.html',
})
export class WorkList {
  private readonly route = inject(ActivatedRoute);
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
    { id: 'later', label: 'หลังจากนี้' },
    { id: 'stale', label: 'ค้างนาน' },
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
      value === 'later' ||
      value === 'stale'
    ) {
      this.hub.dueBucket.set(value);
    }
  }

  constructor() {
    if (this.route.snapshot.queryParamMap.get('people') === 'mine') {
      this.browse.setPeopleScope('mine');
    }
    // คน/ขอบเขตคนเปลี่ยนจากแถบตัวกรองหลัก → กลับหน้า 1
    let lastPeopleKey = '';
    effect(() => {
      const key = `${this.browse.peopleScope()}|${this.browse.personIds().join(',')}`;
      if (lastPeopleKey && key !== lastPeopleKey) untracked(() => this.remotePage.set(1));
      lastPeopleKey = key;
    });
  }
  private readonly scorecard = inject(ScorecardService);
  protected readonly hub = inject(WorkHubFilter);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  protected readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly assigneeChange = inject(AssigneeChangeService);
  private readonly api = inject(ApiClient, { optional: true });

  protected readonly groupByProject = signal(true);
  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly planToneMap = planToneMap;
  protected readonly isMine = computed(() => this.hub.scope() === 'mine');

  private readonly remotePage = signal(1);
  private readonly remotePageSize = signal(15);
  /** Opens on what needs attention: recent slips, then the next due dates (closed tickets last, newest first). */
  private readonly remoteSort = signal('attention');
  private readonly remoteDir = signal<'asc' | 'desc'>('asc');
  /** Column filter menus (status, type), sent to the API as predicates. */
  private readonly remoteFilters = signal<NonNullable<ListQueryParams['filters']>>([]);
  private readonly remoteRows = signal<WorkListRow[]>([]);
  private readonly remoteTotal = signal(0);
  private remoteLoadSeq = 0;
  /**
   * False until the first server page is in. Until then the page shows a loading line, not the
   * grid, which would say "no matching data" for up to a second on every return to this tab.
   */
  protected readonly remoteReady = signal(false);

  /**
   * Due buckets stay on this page: the list API pages before those dates are applied, so a remote
   * page can come back empty while the chip still counts the matching tickets.
   */
  protected readonly useRemote = computed(
    () => Boolean(this.api) && this.scorecard.usingApi() && this.hub.dueBucket() === 'all',
  );

  private readonly viewport = inject(ViewportService);

  protected readonly isSelfScope = computed(
    () => this.isMine() || this.browse.peopleScope() === 'mine',
  );

  protected readonly columns = computed<SfGridColumn[]>(() => {
    const mobile = this.viewport.isMobile();
    const selfOnly = this.isSelfScope();
    return [
    { field: 'workLabel', headerText: 'ใบงาน', width: mobile ? 148 : (selfOnly ? 240 : 175) },
    { field: 'projectLabel', headerText: 'โปรเจกต์', width: 110, visible: !mobile },
    { field: 'teamLabel', headerText: 'ทีม', width: 95, visible: false },
    { field: 'type', headerText: 'ประเภท', width: 100, visible: false, remoteFilter: 'displayType' },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 110, visible: !mobile && !selfOnly },
    { field: 'status', headerText: 'สถานะ', width: mobile ? 88 : 100, filterLabels: WORKFLOW_STATUS_LABEL_TH, remoteFilter: 'workflowStatus' },
    { field: 'priorityLabel', headerText: 'ความสำคัญ', width: 95, visible: false },
    { field: 'size', headerText: 'ขนาด', width: 64, visible: !mobile },
    { field: 'dueOnLabel', headerText: 'กำหนดส่ง', width: mobile ? 82 : 96 },
    { field: 'policyDateLabel', headerText: 'กำหนดตาม Policy', width: 120, visible: false },
    { field: 'policySlaLabel', headerText: 'สถานะ Policy', width: 120, visible: false },
    { field: 'receiptDateLabel', headerText: 'วันรับเรื่อง', width: 105, visible: false },
    { field: 'alertDateLabel', headerText: 'วันเตือน', width: 105, visible: false },
    { field: 'replyDateLabel', headerText: 'วันตอบกลับ', width: 105, visible: false },
    { field: 'closedOnLabel', headerText: 'วันปิดงาน', width: 100, visible: false },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 115, visible: false },
    { field: 'unplannedLabel', headerText: 'แผน', width: 95, visible: false },
    { field: 'interruptedByLabel', headerText: 'ถูกงานด่วนแทรก', width: 150, visible: false },
    { field: 'lateOpeningLabel', headerText: 'เปิดย้อนหลัง', width: 170, visible: false },
    {
      field: 'action',
      headerText: 'จัดการ',
      width: 195,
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
          ? 'work-operational-list-grid-v23-mobile-remote'
          : 'work-operational-list-grid-v23-mobile'
        : this.isSelfScope()
        ? this.useRemote()
          ? 'my-work-operational-list-grid-v23-remote'
          : 'my-work-operational-list-grid-v23'
        : this.useRemote()
          ? 'work-operational-list-grid-v23-remote'
          : 'work-operational-list-grid-v23',
      enablePersistence: !this.viewport.isMobile(),
      filtering: 'Excel',
      grouping: this.useRemote() ? false : this.groupByProject(),
      groupColumns: this.useRemote() || !this.groupByProject() ? [] : ['projectLabel'],
      autoFreezeDesktop: 2,
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      pdfExport: true,
      exportFileName: this.isMine() ? 'my-work-list' : 'team-work-list',
      searchKey: this.initialSearch,
      remote: this.useRemote(),
    }),
  );

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly initialSearch = this.hub.query().trim();
  /** สัปดาห์/ถังวันของหน้ารายการ — คำค้นอยู่ที่ช่องค้นหาของตาราง */
  private readonly hubOptions = computed(() => ({
    ...this.hub.filterOptions(this.scorecard.people(), true),
    query: '',
  }));

  /** ใบที่ผ่านสัปดาห์/ถังวัน/ค้นหา และทีม-สายจาก Global — คนที่เลือกบน Global มาก่อนแถบสถานะ */
  private readonly peopleTickets = computed(() =>
    workHubPeopleTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));

  /** Only these two tabs list closed tickets, and the server's go back further than the chips count. */
  protected readonly olderClosedListed = computed(() => {
    const status = this.browse.status();
    if (!this.useRemote() || this.closedSource.pending() || (status !== 'done' && status !== 'all')) return false;
    return this.totalRowCount() > this.statusCounts()[status];
  });

  /** Which closed tickets「ปิดแล้ว」counts: closed this year, or older ones still loaded. */
  protected readonly doneWindowNote = computed(() =>
    closedWindowNote(
      splitDoneByWindow(
        this.peopleTickets().filter((ticket) => ticketMatchesBrowseStatus(ticket, 'done')),
        todayInBangkok(),
      ),
    ),
  );

  protected readonly localRows = computed(() =>
    workListRows(
      workHubBrowsedTickets(
        this.closedSource.tickets(),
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
    this.assigneeChange.saves();
    this.hub.query();
    this.hub.track();
    this.hub.teamId();
    this.hub.opProject();
    this.hub.opType();
    this.hub.priority();
    this.hub.dueBucket();
    this.hub.weekOffset();
    this.hub.assigneeIds();
    this.workspace.track();
    this.workspace.teamId();
    this.workspace.groupPersonIds();
    this.workspace.opProject();
    this.workspace.opType();
    this.workspace.priority();
    this.browseQuery();
    this.remotePage();
    this.remotePageSize();
    this.remoteSort();
    this.remoteDir();
    this.remoteFilters();
    void this.loadRemoteRows();
  });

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
    const nextSearch = gridStateSearch(state);
    if (nextSearch !== this.hub.query().trim()) {
      this.hub.query.set(nextSearch);
      this.remotePage.set(1);
    }
    const filters = gridFilterPredicates(
      (state as { where?: unknown }).where,
      remoteFilterFieldMap(this.columns()),
    );
    if (JSON.stringify(filters) !== JSON.stringify(this.remoteFilters())) {
      this.remoteFilters.set(filters);
      this.remotePage.set(1);
    }
  }

  /** Choices for a column filter menu, from the same slice as the list. */
  protected readonly loadFilterValues = async (apiField: string): Promise<string[]> => {
    if (!this.api) return [];
    return (await this.api.workItemFilterValues(this.buildRemoteQuery(), apiField)).values;
  };

  private buildRemoteQuery(): ListQueryParams {
    const track = this.hub.track() !== 'All' ? this.hub.track() : this.workspace.track();
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    const project = this.hub.opProject() || this.workspace.opProject();
    const opType = this.hub.opType() || this.workspace.opType();
    const priority = this.hub.priority() || this.workspace.priority();
    const remote = browseRemoteQuery(this.browseQuery());
    const scope = workHubRemoteScope(
      this.browseQuery(),
      globalTeam,
      this.hub.assigneeIds(),
      this.workspace.scope().groupPersonIds ?? null,
    );
    const filters = [...browseStatusFilters(this.browseQuery().status), ...this.remoteFilters()];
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
      includeUnowned: true,
      project: project || undefined,
      opType: opType || undefined,
      priority: priority || undefined,
      statusScope: remote.statusScope,
      filters: filters.length ? filters : undefined,
    };
  }

  private async loadRemoteRows(): Promise<void> {
    if (!this.api || !this.useRemote()) return;
    const query = this.browseQuery();
    const remote = browseRemoteQuery(query);
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    // "ของทีม" follows the global team here (like workHubPeopleTickets), so there is no team clash.
    if (workHubRemoteScope(query, globalTeam, this.hub.assigneeIds(), this.workspace.scope().groupPersonIds ?? null).emptySelection) {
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
