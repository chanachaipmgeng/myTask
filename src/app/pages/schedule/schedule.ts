import { workflowStatusLabel } from '../../../../shared/domain/project-work';
import { pageName } from '../../core/page-name';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import {
  ActionEventArgs,
  EventClickArgs,
  EventRenderedArgs,
  NavigatingEventArgs,
  PopupOpenEventArgs,
  RenderCellEventArgs,
  ToolbarActionArgs,
} from '@syncfusion/ej2-angular-schedule';
import { actualRole, currentViewer, effectiveRole } from '../../core/admin-settings';
import { ApiClient } from '../../core/api-client';
import { formatDateTime } from '../../shared/ui/date-format';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { Person, Ticket, WorkflowStatus, normalizeTrack, trackDisplayLabel } from '../../core/models';
import { workflowStatusOf } from '../../core/workflow';
import { displayMonthLong, displayWeekdayDate } from '../../../../shared/domain/date-display';
import { resolvePersonTeamId } from '../../core/work-views';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  LivePulseComponent,
  PageHeadComponent,
  PersonAvatarComponent,
  ScopeLinkComponent,
  SectionCardComponent,
  StaggerDirective,
  StatusBadgeComponent,
  WorkspaceAsidebarComponent,
  workflowStatusToneMap,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfScheduleComponent, SfScheduleOptions, SfScheduleResource } from '../../shared/sf/sf-schedule/sf-schedule';
import { type WorkspaceTrackFilter } from '../../../../shared/domain/workspace-scope';
import { leaveTypeLabel, normalizeLeaveType } from '../../../../shared/domain/leaves';
import { todayInBangkok } from '../../core/workflow';

interface LoadChartRow {
  personId: string;
  name: string;
  onTrack: number;
  slipped: number;
  total: number;
  color: string;
}

type TrackFilter = WorkspaceTrackFilter;
type DayFilter = 'ALL' | 'SLIPPED';

interface SchedulePerson {
  Id: string;
  Text: string;
  Color: string;
}

interface ScheduleEvent {
  Id: string;
  Subject: string;
  StartTime: Date;
  EndTime: Date;
  IsAllDay: boolean;
  OwnerId: string;
  Slipped: boolean;
  Description: string;
  /** รายละเอียดใบงานแบบอ่านอย่างเดียวบนแท่ง / tooltip / แผงวัน */
  TicketId: string;
  Title: string;
  Status: WorkflowStatus;
  Progress: number;
  Size: string;
  Type: string;
  WeekLabel: string;
  IsPaused: boolean;
  IsMdDirect: boolean;
  /** The urgent ticket this one was paused for, when known. */
  PausedBy: string;
}

interface TeamSchedule {
  people: SchedulePerson[];
  events: ScheduleEvent[];
  shown: number;
  slipped: number;
  hidden: number;
}

const COLORS = [
  '#2746b3',
  '#0d9488',
  '#0284c7',
  '#7c3aed',
  '#16a34a',
  '#4f46e5',
  '#0891b2',
  '#9333ea',
  '#059669',
  '#2563eb',
  '#6d28d9',
  '#0e7490',
];

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';
import { AdminHolidaysPage } from '../admin/holidays/admin-holidays';

@Component({
  selector: 'app-schedule',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminHolidaysPage,
    TicketAssigneeComponent,
    SfButtonComponent,
    PageHeadComponent,
    PersonAvatarComponent,
    LivePulseComponent,
    StaggerDirective,
    ScopeLinkComponent,
    SectionCardComponent,
    FilterChipsComponent,
    StatusBadgeComponent,
    WorkspaceAsidebarComponent,
    SfChartComponent,
    SfDialogComponent,
    SfMessageComponent,
    SfScheduleComponent,
  ],
  templateUrl: './schedule.html',
  styleUrl: './schedule.scss',
  providers: [TicketBrowseState],
})
export class SchedulePage {
  protected readonly statusLabel = workflowStatusLabel;
  protected readonly pageName = pageName;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  protected readonly isAdmin = computed(() => effectiveRole() === 'admin' || actualRole() === 'admin');
  private readonly holidaysDialog = viewChild<SfDialogComponent>('holidaysDialog');
  protected readonly holidaysDialogOpen = signal(false);
  protected readonly scheduleTab = signal<'calendar' | 'holidays'>('calendar');
  protected readonly scheduleTabOptions: FilterChipOption[] = [
    { id: 'calendar', label: 'ปฏิทินทีม & วันลา' },
    { id: 'holidays', label: 'จัดการวันหยุดบริษัท' },
  ];
  private readonly queryTab = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('tab'))),
    { initialValue: this.route.snapshot.queryParamMap.get('tab') },
  );
  private readonly syncTabEffect = effect(() => {
    const tab = this.queryTab();
    this.scheduleTab.set(tab === 'holidays' && this.isAdmin() && !this.isMine() ? 'holidays' : 'calendar');
  });
  protected setScheduleTab(tab: string): void {
    const next = tab === 'holidays' && this.isAdmin() && !this.isMine() ? 'holidays' : 'calendar';
    this.scheduleTab.set(next);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: next === 'holidays' ? 'holidays' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  protected readonly asideTab = signal<'tickets' | 'leaves' | 'holidays'>('tickets');
  protected readonly asideTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'tickets', label: `ใบงาน (${this.dayAgendaAll().length})` },
    { id: 'leaves', label: `วันลา (${this.scopedLeaves().length})` },
    { id: 'holidays', label: `วันหยุด (${this.allHolidaysThisYear().length})` },
  ]);

  protected setAsideTab(id: string): void {
    if (id === 'tickets' || id === 'leaves' || id === 'holidays') {
      this.asideTab.set(id);
    }
  }

  protected jumpToIsoDate(iso: string): void {
    const d = parseDay(iso);
    if (!d) return;
    this.goToDay(startOfDay(d));
    const board = this.board()?.instance();
    if (board) {
      board.selectedDate = d;
    }
  }

  protected readonly allHolidaysThisYear = computed(() => {
    const year = String(this.selectedDay().getFullYear());
    const today = todayInBangkok();
    return this.scorecard
      .holidays()
      .filter((h) => h.date.startsWith(year))
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((h) => {
        const parsed = parseDay(h.date);
        return {
          ...h,
          dateLabel: parsed ? formatThaiDay(parsed) : h.date,
          isPast: h.date < today,
          isToday: h.date === today,
        };
      });
  });

  protected openHolidaysDialog(): void {
    this.holidaysDialogOpen.set(true);
    this.holidaysDialog()?.open();
  }

  protected closeHolidaysDialog(): void {
    this.holidaysDialog()?.close();
    this.holidaysDialogOpen.set(false);
  }

  protected goToAdminHolidays(): void {
    this.closeHolidaysDialog();
    if (!this.isMine() && this.isAdmin()) {
      this.setScheduleTab('holidays');
      return;
    }
    void this.router.navigate(['/team/schedule'], { queryParams: { tab: 'holidays' } });
  }
  protected readonly theme = inject(ThemeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(ApiClient);

  /**
   * Last leave sync from the HR system, read from the non-secret status endpoint that every
   * signed-in role may call. Admins fall back to the full data-source list on older servers.
   */
  protected readonly leaveSyncAt = signal<string | null>(null);
  /** The most recent leave sync reported an error. */
  private readonly leaveSyncFailed = signal(false);
  protected readonly leaveSyncLabel = computed(() => {
    const at = this.leaveSyncAt();
    return at ? formatDateTime(at) : '';
  });
  /** True when at least one leave in view came from a synced HR source (not typed in by hand). */
  protected readonly hasSyncedLeaves = computed(() =>
    this.scorecard.leaves().some((leave) => Boolean(leave.source) && leave.source !== 'manual'),
  );
  private leaveSyncRequested = false;
  /** Tells people leave is filed in the HR system and synced here — this page has no leave form. */
  protected readonly leaveSourceNote = computed(() => {
    const sync = this.leaveSyncLabel()
      ? ` · ซิงก์ล่าสุด ${this.leaveSyncLabel()}${this.leaveSyncFailed() ? ' (รอบล่าสุดไม่สำเร็จ)' : ''}`
      : this.hasSyncedLeaves()
        ? ' · มีรายการที่ซิงก์จากระบบ HR แล้ว'
        : '';
    return `ยื่นลาในระบบ HR (HRPlus) ตามปกติ — หน้านี้ไม่มีฟอร์มขอลา ระบบจะซิงก์วันลามาแสดงและหักโควตาให้เอง${sync} · ถ้าวันลาไม่ตรงกับระบบ HR ให้แจ้งผู้ดูแลระบบ`;
  });
  private readonly queryScope = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('scope'))),
    { initialValue: this.route.snapshot.queryParamMap.get('scope') },
  );
  private readonly routeData = toSignal(this.route.data, {
    initialValue: this.route.snapshot.data,
  });

  protected readonly isMine = computed(() => {
    // The menu hides /team/schedule from members; a member who opens it by URL still sees only their own.
    if (effectiveRole() === 'member') return true;
    const q = this.queryScope();
    if (q === 'team') return false;
    if (q === 'mine') return true;
    const dataScope = this.routeData()?.['scope'] ?? this.route.snapshot.data['scope'];
    if (dataScope === 'team') return false;
    if (dataScope === 'mine') return true;
    return true; // Default /schedule is personal calendar (our own schedule!)
  });

  private readonly scopedPeople = computed(() => {
    const people = this.scorecard.people();
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    if (this.isMine() || this.browse.peopleScope() === 'mine') {
      return people.filter((p) => p.id === selfId);
    }
    const base = this.workspace.applyToPeople(people);
    const picked = this.browse.narrowPersonIds('');
    return picked ? base.filter((p) => picked.has(p.id)) : base;
  });

  private readonly scopedTickets = computed(() => {
    const tickets = this.scorecard.tickets();
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    if (this.isMine() || this.browse.peopleScope() === 'mine') {
      return this.workspace.applyToTickets(tickets).filter((t) => t.assigneeId === selfId);
    }
    const base = this.workspace.applyToTickets(tickets);
    const picked = this.browse.narrowPersonIds('');
    return picked ? base.filter((t) => t.assigneeId && picked.has(t.assigneeId)) : base;
  });

  protected readonly scopedLeaves = computed(() => {
    const visibleIds = new Set(this.scopedPeople().map((p) => p.id));
    const nameById = new Map(this.scorecard.roster().map((p) => [p.id, `${p.nickname} · ${p.fullName}`]));
    return this.scorecard
      .leaves()
      .filter((leave) => visibleIds.has(leave.userId))
      .slice()
      .sort((a, b) => b.leaveDate.localeCompare(a.leaveDate))
      .map((leave) => {
        const parsed = parseDay(leave.leaveDate);
        const type = normalizeLeaveType(leave.leaveType);
        const typeLabel = leaveTypeLabel(leave.leaveType);
        const typeTone: BadgeTone =
          type === 'VACATION'
            ? 'info'
            : type === 'SICK'
              ? 'warning'
              : type === 'PERSONAL'
                ? 'teal'
                : type === 'TRAINING'
                  ? 'primary'
                  : 'violet';
        const dayLabel = leave.deductMd > 0 && leave.deductMd < 1 ? 'ครึ่งวัน' : 'เต็มวัน';
        return {
          ...leave,
          personName: nameById.get(leave.userId) ?? leave.userId,
          dateLabel: parsed ? formatThaiDay(parsed) : leave.leaveDate,
          typeLabel,
          typeTone,
          dayLabel,
        };
      });
  });
  /** Company holidays from today on (next 6), shown beside the leave list. */
  protected readonly upcomingHolidays = computed(() => {
    const today = todayInBangkok();
    const todayDate = parseDay(today);
    return this.scorecard
      .holidays()
      .filter((h) => h.date >= today)
      .slice(0, 6)
      .map((h) => {
        const parsed = parseDay(h.date);
        const daysAway =
          parsed && todayDate ? Math.round((parsed.getTime() - todayDate.getTime()) / 86_400_000) : null;
        return {
          ...h,
          day: parsed ? parsed.getDate() : '',
          weekday: parsed ? THAI_WEEKDAY_SHORT[parsed.getDay()] : '',
          month: parsed ? `${THAI_MONTH_SHORT[parsed.getMonth()]} ${parsed.getFullYear()}` : h.date,
          away: daysAway === 0 ? 'วันนี้' : daysAway === 1 ? 'พรุ่งนี้' : daysAway != null ? `อีก ${daysAway} วัน` : '',
        };
      });
  });

  /** Holiday name by local yyyy-mm-dd, to mark holiday columns on the calendar itself. */
  private readonly holidayByDate = computed(
    () => new Map(this.scorecard.holidays().map((h) => [h.date, h.name] as const)),
  );

  private readonly board = viewChild<SfScheduleComponent>('board');
  private readonly boardHost = viewChild<ElementRef<HTMLElement>>('boardHost');
  private readonly loadChartDialog = viewChild<SfDialogComponent>('loadChartDialog');
  private readonly loadChart = viewChild<SfChartComponent>('loadChart');
  private pinned = false;
  private hostObserver: ResizeObserver | null = null;

  /**
   * The schedule re-renders whenever an input gets a new object, even an equal one. Keep the views
   * list and group objects constant, and change only primitives (view, height), so switching view
   * renders once instead of rebuilding for a "new" group as well.
   */
  private readonly hasPeople = computed(() => this.boardModel().people.length > 0);
  protected readonly scheduleOptions = computed<SfScheduleOptions>(() => ({
    id: 'team-schedule',
    cssClass: 'team-schedule',
    readonly: true,
    allowDragAndDrop: false,
    allowResizing: false,
    currentView: this.scheduleView() as SfScheduleOptions['currentView'],
    views: SCHEDULE_VIEWS,
    firstDayOfWeek: 1,
    group: this.hasPeople() ? GROUP_BY_PEOPLE : NO_GROUP,
    rowAutoHeight: true,
    height: this.scheduleHeight(),
  }));
  protected readonly scheduleResources = computed<SfScheduleResource[]>(() =>
    this.boardModel().people.length > 0
      ? [
          {
            field: 'OwnerId',
            title: 'คน',
            name: 'People',
            dataSource: this.boardModel().people,
            textField: 'Text',
            idField: 'Id',
            colorField: 'Color',
          },
        ]
      : [],
  );

  protected readonly chartPrimaryX = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelIntersectAction: 'Rotate45' as const,
  };
  protected readonly chartPrimaryY = {
    title: 'จำนวนใบ',
    minimum: 0,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly loadChartSeries = computed<SfChartSeriesConfig[]>(() => {
    const rows = this.loadChartRows();
    return [
      { type: 'StackingColumn', dataSource: rows, xName: 'name', yName: 'onTrack', name: 'ตรงสัปดาห์', fill: '#10b981', columnWidth: 0.55 },
      { type: 'StackingColumn', dataSource: rows, xName: 'name', yName: 'slipped', name: 'หลุดสัปดาห์', fill: '#f59e0b', columnWidth: 0.55, cornerRadius: { topLeft: 4, topRight: 4 } },
    ];
  });
  protected readonly loadChartOptions: SfChartOptions = {
    height: '360px',
    enableAnimation: false,
    exportable: true,
    exportFileName: 'schedule-load-chart',
    legend: { visible: true, position: 'Bottom' },
    tooltip: { enable: true, shared: true },
  };
  /** สายงานจาก Global Filter */
  protected readonly track = computed<TrackFilter>(() => (this.isMine() ? 'All' : this.workspace.track()));
  /** All = ทุกคนในสายที่กรอง · หรือ person.id รายคน */
  protected readonly personId = signal<string>(
    this.isMine() ? (currentSession()?.person.id ?? currentViewer().id) : 'All',
  );
  protected readonly selectedTeam = signal<string>(this.workspace.teamId() || 'All');
  private readonly syncRoleAndWorkspace = effect(() => {
    const mine = this.isMine();
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    const wsTeam = this.workspace.teamId();
    if (mine) {
      if (this.personId() !== selfId) this.personId.set(selfId);
      if (this.selectedTeam() !== 'All') this.selectedTeam.set('All');
    } else {
      const nextTeam = wsTeam || 'All';
      if (this.selectedTeam() !== nextTeam) this.selectedTeam.set(nextTeam);
    }
  });
  protected readonly resourcePage = signal<number>(1);
  protected readonly resourcePageSize = signal<number>(15);

  protected readonly filteredPeopleCount = computed(() => {
    const track = this.track();
    const team = this.selectedTeam();
    return this.scopedPeople().filter(
      (person) =>
        (track === 'All' || normalizeTrack(person.track) === normalizeTrack(track)) &&
        (team === 'All' || resolvePersonTeamId(person) === team),
    ).length;
  });

  protected readonly totalResourcePages = computed(() =>
    Math.max(1, Math.ceil(this.filteredPeopleCount() / this.resourcePageSize())),
  );

  protected setResourcePage(page: number): void {
    if (page >= 1 && page <= this.totalResourcePages()) {
      this.resourcePage.set(page);
    }
  }

  protected readonly dayFilter = signal<DayFilter>('ALL');
  protected readonly scheduleHeight = signal('640px');
  protected readonly scheduleView = signal('TimelineMonth');
  protected readonly scheduleViewOptions: FilterChipOption[] = [
    { id: 'Day', label: 'วัน' },
    { id: 'Week', label: 'สัปดาห์' },
    { id: 'WorkWeek', label: 'วันทำงาน' },
    { id: 'Month', label: 'เดือน' },
    { id: 'TimelineWeek', label: 'ไทม์ไลน์สัปดาห์' },
    { id: 'TimelineMonth', label: 'ไทม์ไลน์เดือน' },
    { id: 'Agenda', label: 'กำหนดการ' },
  ];
  protected readonly selectedDay = signal<Date>(
    focusDate(buildTeamSchedule(this.scorecard.people(), this.scorecard.tickets(), 'All', 'All').events),
  );

  protected readonly personOptions = computed(() => {
    const track = this.track();
    const team = this.selectedTeam();
    const people = this.scopedPeople()
      .filter(
        (person) =>
          (track === 'All' || normalizeTrack(person.track) === normalizeTrack(track)) &&
          (team === 'All' || resolvePersonTeamId(person) === team),
      )
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
    return [
      { text: 'ทุกคน (ตามหน้า)', value: 'All' },
      ...people.map((person) => ({
        text: `${person.nickname} · ${trackDisplayLabel(person.track)}`,
        value: person.id,
      })),
    ];
  });

  protected readonly boardModel = computed(() =>
    buildTeamSchedule(
      this.scopedPeople(),
      this.scopedTickets(),
      this.track(),
      this.personId(),
      this.selectedTeam(),
      this.resourcePage(),
      this.resourcePageSize(),
    ),
  );
  protected readonly eventSettings = computed(() => {
    const visibleOwners = new Set(this.boardModel().people.map((p) => p.Id));
    const leaveEvents = this.scopedLeaves()
      .filter((l) => visibleOwners.has(l.userId))
      .map((l) => {
        const start = parseDay(l.leaveDate);
        if (!start) return null;
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
        return {
          Id: `leave-${l.id}`,
          Subject: `${l.typeLabel} (${l.dayLabel})`,
          StartTime: start,
          EndTime: end,
          IsAllDay: true,
          OwnerId: l.userId,
          IsLeave: true,
          LeaveType: l.typeLabel,
          LeaveTone: l.typeTone,
          DayLabel: l.dayLabel,
          Description: l.reason || `${l.typeLabel} · ${l.dayLabel}`,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return {
      dataSource: [...this.boardModel().events, ...leaveEvents],
      enableTooltip: true,
      allowAdding: false,
      allowEditing: false,
      allowDeleting: false,
    };
  });

  protected readonly selectedDayLabel = computed(() => formatThaiDay(this.selectedDay()));

  /** ช่วงวันที่ Schedule แสดงอยู่จริง (อ่านจาก getCurrentViewDates หลังเรนเดอร์/นำทาง) */
  private readonly viewRange = signal<{ start: Date; endExclusive: Date } | null>(null);

  /**
   * ป้าย「แสดง N ใบ / หลุดสัปดาห์ N」ต้องนับเฉพาะแถบที่ตกในช่วงที่เห็นบนปฏิทิน
   * (เดิมนับทุกใบของคนในหน้านี้ทุกช่วงเวลา จึงไม่ตรงกับแถบที่เห็น)
   */
  protected readonly visibleStats = computed(() => {
    const events = this.boardModel().events;
    const range = this.viewRange() ?? monthRange(this.selectedDay());
    let shown = 0;
    let slipped = 0;
    for (const event of events) {
      if (!spansOverlap(event.StartTime, event.EndTime, range.start, range.endExclusive)) continue;
      shown += 1;
      if (event.Slipped) slipped += 1;
    }
    return { shown, slipped, total: events.length };
  });

  protected readonly dayAgendaAll = computed(() => {
    const day = startOfDay(this.selectedDay());
    return this.boardModel().events.filter((event) => coversDay(event, day));
  });

  protected readonly dayAgenda = computed(() => {
    const list = this.dayAgendaAll();
    return this.dayFilter() === 'SLIPPED' ? list.filter((item) => item.Slipped) : list;
  });

  protected readonly dayFilterOptions = computed<FilterChipOption[]>(() => {
    const all = this.dayAgendaAll();
    return [
      { id: 'ALL', label: 'ทั้งหมด', count: all.length },
      { id: 'SLIPPED', label: 'หลุดสัปดาห์', count: all.filter((item) => item.Slipped).length },
    ];
  });

  /** กราฟโหลดงานตามคนในเดือนที่โฟกัสบนปฏิทิน */
  protected readonly loadChartMonthLabel = computed(() => formatThaiMonth(this.selectedDay()));

  /** Events of one person that overlap the focused month — the set each load-chart bar counts. */
  private loadChartEventsOf(personId: string): ScheduleEvent[] {
    const focus = this.selectedDay();
    const monthStart = new Date(focus.getFullYear(), focus.getMonth(), 1);
    const monthEnd = new Date(focus.getFullYear(), focus.getMonth() + 1, 1);
    return this.boardModel().events.filter(
      (event) => event.OwnerId === personId && spansOverlap(event.StartTime, event.EndTime, monthStart, monthEnd),
    );
  }

  protected readonly loadChartRows = computed((): LoadChartRow[] => {
    const model = this.boardModel();
    return model.people.map((person) => {
      const mine = this.loadChartEventsOf(person.Id);
      const slipped = mine.filter((event) => event.Slipped).length;
      return {
        personId: person.Id,
        name: person.Text.split(' · ')[0] ?? person.Text,
        onTrack: mine.length - slipped,
        slipped,
        total: mine.length,
        color: person.Color,
      };
    });
  });

  private readonly peopleById = computed(() => {
    const map = new Map<string, string>();
    for (const person of this.boardModel().people) {
      map.set(person.Id, person.Text);
    }
    return map;
  });

  constructor() {
    this.browse.peopleScope.set(this.isMine() ? 'mine' : 'team');
    if (effectiveRole() !== 'member') {
      inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
    }
    effect(() => {
      if (this.isMine() && this.browse.peopleScope() !== 'mine') {
        this.browse.peopleScope.set('mine');
      }
    });
    effect(() => {
      if (this.leaveSyncRequested || !this.scorecard.usingApi()) return;
      this.leaveSyncRequested = true;
      const isAdmin = actualRole() === 'admin';
      void this.api
        .getLeaveSyncStatus()
        .then((res) => {
          this.leaveSyncAt.set(res.lastSyncAt ?? null);
          this.leaveSyncFailed.set(res.lastStatus === 'error');
        })
        .catch(() => (isAdmin ? this.loadLeaveSyncFromSources() : undefined))
        .catch(() => {
          /* best-effort: the note still explains where leave comes from */
        });
    });

    effect(() => {
      const ready = this.scorecard.apiReady();
      const board = this.board()?.instance();
      if (!ready || !board || this.pinned) {
        return;
      }
      const events = buildTeamSchedule(this.scopedPeople(), this.scopedTickets(), 'All', 'All').events;
      this.pinned = true;
      const focused = focusDate(events);
      this.selectedDay.set(focused);
      board.selectedDate = focused;
    });

    effect(() => {
      const host = this.boardHost()?.nativeElement;
      if (!host) {
        return;
      }
      this.bindBoardHostResize(host);
    });

    // เปลี่ยนสาย/คนแล้ว refresh resource rows ของ Schedule
    effect(() => {
      const model = this.boardModel();
      const board = this.board()?.instance();
      if (!board) {
        return;
      }
      void model.shown;
      queueMicrotask(() => {
        const live = this.board()?.instance();
        if (!live) {
          return;
        }
        live.refresh();
        this.syncScheduleHeight();
      });
    });

    this.destroyRef.onDestroy(() => {
      this.hostObserver?.disconnect();
      this.hostObserver = null;
    });
  }

  private readonly syncPersonWithTrack = effect(() => {
    void this.track();
    const current = this.personId();
    if (current === 'All') {
      return;
    }
    const stillVisible = this.personOptions().some((opt) => opt.value === current);
    if (!stillVisible) {
      this.personId.set('All');
    }
  });

  protected setPerson(raw: string): void {
    const value = raw?.trim() || 'All';
    this.personId.set(value);
    this.resourcePage.set(1);
  }

  protected setDayFilter(value: string): void {
    this.dayFilter.set(value === 'SLIPPED' ? 'SLIPPED' : 'ALL');
  }

  protected setScheduleView(id: string): void {
    if (
      id === 'Day' ||
      id === 'Week' ||
      id === 'WorkWeek' ||
      id === 'Month' ||
      id === 'TimelineWeek' ||
      id === 'TimelineMonth' ||
      id === 'Agenda'
    ) {
      this.scheduleView.set(id);
    }
  }

  protected onScheduleCreated(): void {
    this.syncScheduleHeight();
    queueMicrotask(() => {
      this.board()?.instance()?.refresh();
      this.board()?.hideSpinner();
    });
  }

  protected onActionComplete(args: ActionEventArgs): void {
    this.board()?.hideSpinner();
    if (args.requestType === 'dateNavigate' || args.requestType === 'viewNavigate') {
      this.syncViewRange();
    }
  }

  protected onDataBound(): void {
    this.board()?.hideSpinner();
    this.syncViewRange();
  }

  /** Admin fallback for servers without the leave sync-status endpoint. */
  private async loadLeaveSyncFromSources(): Promise<void> {
    const res = await this.api.listDataSources();
    const latest = (res.sources ?? [])
      .filter((source) => source.kind === 'leaves' && source.enabled && source.lastSyncAt)
      .sort((a, b) => a.lastSyncAt!.localeCompare(b.lastSyncAt!))
      .pop();
    this.leaveSyncAt.set(latest?.lastSyncAt ?? null);
    this.leaveSyncFailed.set(latest?.lastStatus === 'error');
  }

  private syncViewRange(): void {
    const dates = this.board()?.instance()?.getCurrentViewDates() as Date[] | undefined;
    if (!dates?.length) {
      return;
    }
    const start = startOfDay(dates[0]);
    const endExclusive = addDays(dates[dates.length - 1], 1);
    const current = this.viewRange();
    if (
      current &&
      current.start.getTime() === start.getTime() &&
      current.endExclusive.getTime() === endExclusive.getTime()
    ) {
      return;
    }
    this.viewRange.set({ start, endExclusive });
  }

  protected onActionBegin(args: ActionEventArgs): void {
    if (args.requestType !== 'toolbarItemRendering') {
      return;
    }
    const toolbarArgs = args as ToolbarActionArgs;
    toolbarArgs.items = (toolbarArgs.items ?? []).filter((item) => {
      const css = String(item.cssClass ?? '');
      const text = String(item.text ?? '');
      return !css.includes('e-views') && !css.includes('e-schedule-load-chart') && text !== 'กราฟโหลด';
    });
  }

  protected readonly loadChartOpen = signal(false);

  protected openLoadChart(): void {
    this.loadChartOpen.set(true);
    this.loadChartDialog()?.open();
  }

  protected closeLoadChart(): void {
    this.loadChartDialog()?.close();
    this.loadChartOpen.set(false);
    queueMicrotask(() => {
      const host = this.boardHost()?.nativeElement;
      host?.querySelectorAll('.e-schedule-load-chart.e-active, .e-schedule-load-chart.e-active-view').forEach((el) => {
        el.classList.remove('e-active', 'e-active-view');
      });
    });
  }

  /** Load-chart bar click → that person's on-track (series 0) or slipped (series 1) tickets this month. */
  protected onLoadChartPointClick(args: ChartPointArgs): void {
    const row = this.loadChartRows()[chartPointIndex(args)];
    if (!row) return;
    const slipped = chartSeriesIndex(args) === 1;
    const ids = new Set(
      this.loadChartEventsOf(row.personId)
        .filter((event) => event.Slipped === slipped)
        .map((event) => event.TicketId),
    );
    const tickets = this.scopedTickets().filter((ticket) => ids.has(ticket.id));
    // Close the modal chart first so the drill dialog and ticket drawer are not stacked under it.
    this.closeLoadChart();
    this.chartDrill.openTickets(
      `${row.name} · ${slipped ? 'หลุดสัปดาห์' : 'ตรงสัปดาห์'} · ${this.loadChartMonthLabel()}`,
      tickets,
    );
  }

  protected onLoadChartDialogOpen(): void {
    setTimeout(() => {
      try {
        this.loadChart()?.instance()?.refresh();
      } catch {
        // ignore if chart destroyed before timeout
      }
    }, 120);
  }

  private bindBoardHostResize(host: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') {
      this.syncScheduleHeight();
      return;
    }
    this.hostObserver?.disconnect();
    this.hostObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => this.syncScheduleHeight());
    });
    this.hostObserver.observe(host);
    this.syncScheduleHeight();
  }

  private syncScheduleHeight(): void {
    const host = this.boardHost()?.nativeElement;
    if (!host) {
      return;
    }
    // While the schedule re-renders its table is briefly gone and the host collapses to its
    // min-height. Measuring that moment (and refreshing on it) made the calendar redraw itself
    // in a loop several times a second, so skip it; a height change re-lays out on its own.
    if (!host.querySelector('.e-table-container')) {
      return;
    }
    const next = Math.max(480, Math.floor(host.clientHeight));
    const value = `${next}px`;
    if (this.scheduleHeight() === value) {
      return;
    }
    this.scheduleHeight.set(value);
  }

  /** Tints holiday columns and names the holiday on hover (date header and day cells). */
  protected onRenderCell(args: RenderCellEventArgs): void {
    if (!args.date || !args.element) {
      return;
    }
    const type = args.elementType;
    if (type !== 'dateHeader' && type !== 'workCells' && type !== 'monthCells') {
      return;
    }
    const name = this.holidayByDate().get(localDayKey(args.date));
    if (!name) {
      return;
    }
    args.element.classList.add('is-holiday');
    args.element.setAttribute('title', `วันหยุด: ${name}`);
    if (type === 'dateHeader' && !args.element.querySelector('.sched-holiday-tag')) {
      const tag = document.createElement('span');
      tag.className = 'sched-holiday-tag';
      tag.textContent = 'หยุด';
      args.element.appendChild(tag);
    }
  }

  protected onCalendarChange(event: { value?: Date | null }): void {
    if (!event.value) {
      return;
    }
    this.goToDay(startOfDay(event.value));
  }

  protected onNavigating(args: NavigatingEventArgs): void {
    if (args.action === 'date' && args.currentDate) {
      this.pinned = true;
      // Schedule นำทางเองแล้ว — อัปเดตเฉพาะแผงวัน อย่าเซ็ต selectedDate ซ้ำ
      this.selectedDay.set(startOfDay(args.currentDate));
    }
  }

  protected onEventClick(args: EventClickArgs): void {
    const data = args.event as (ScheduleEvent & { IsLeave?: boolean }) | undefined;
    const start = data?.StartTime instanceof Date ? data.StartTime : null;
    if (start) {
      this.goToDay(startOfDay(start));
    }
    if (data?.IsLeave) {
      this.asideTab.set('leaves');
      return;
    }
    if (data?.TicketId) {
      this.openTicket(data.TicketId);
    }
  }

  protected openTicket(id: string): void {
    if (id) this.ticketDetail.open(id);
  }

  private goToDay(day: Date): void {
    this.pinned = true;
    if (isSameDay(day, this.selectedDay())) {
      return;
    }
    this.selectedDay.set(day);
    const board = this.board()?.instance();
    if (!board) {
      return;
    }
    board.selectedDate = day;
    // Timeline Week + resources: หลังเปลี่ยนวันที่ ต้อง refreshEvents ไม่งั้นแถบงานว่าง
    setTimeout(() => {
      const live = this.board()?.instance();
      if (!live) {
        return;
      }
      live.refreshEvents();
      if (live?.element && live.element.querySelectorAll('.e-appointment').length === 0) {
        live.refresh();
      }
    }, 80);
  }

  protected onPopupOpen(args: PopupOpenEventArgs): void {
    // อ่านอย่างเดียว — ปิด editor/QuickInfo ของ Schedule ใช้แผงรายวันแทน
    if (args.type === 'Editor' || args.type === 'QuickInfo') {
      args.cancel = true;
    }
  }

  protected onEventRendered(args: EventRenderedArgs): void {
    const data = args.data as ScheduleEvent & { IsLeave?: boolean; LeaveTone?: BadgeTone };
    if (data.IsLeave) {
      args.element.classList.add('sched-task-appt', `sched-task-appt--${data.LeaveTone ?? 'teal'}`);
      return;
    }
    if (data.Slipped) {
      args.element.classList.add('ticket-slipped');
    }
    args.element.classList.add('sched-task-appt');
    args.element.classList.add(`sched-task-appt--${statusTone(data.Status)}`);
    if (data.IsPaused) {
      args.element.classList.add('is-paused');
    }
  }

  protected ownerLabel(ownerId: string): string {
    return this.peopleById().get(ownerId) ?? ownerId;
  }

  protected statusTone(status: string): BadgeTone {
    return statusTone(status);
  }
}

function progressFromStatus(status: WorkflowStatus, closed: boolean): number {
  if (closed || status === 'Done') {
    return 100;
  }
  switch (status) {
    case 'Backlog':
      return 0;
    case 'In Progress':
      return 30;
    case 'Code Review':
      return 50;
    case 'Ready for QA':
      return 65;
    case 'In QA':
      return 80;
    case 'Reopened':
      return 25;
    default:
      return 40;
  }
}

function statusTone(status: string): BadgeTone {
  return workflowStatusToneMap[status] ?? 'info';
}

function spansOverlap(start: Date, endExclusive: Date, rangeStart: Date, rangeEndExclusive: Date): boolean {
  return start < rangeEndExclusive && endExclusive > rangeStart;
}

function monthRange(date: Date): { start: Date; endExclusive: Date } {
  return {
    start: new Date(date.getFullYear(), date.getMonth(), 1),
    endExclusive: new Date(date.getFullYear(), date.getMonth() + 1, 1),
  };
}

function formatThaiMonth(date: Date): string {
  return displayMonthLong(date);
}

function buildTeamSchedule(
  people: readonly Person[],
  tickets: readonly Ticket[],
  track: TrackFilter,
  personId: string,
  teamId = 'All',
  page = 1,
  pageSize = 15,
): TeamSchedule {
  const byTrackAndTeam = people.filter(
    (person) =>
      (track === 'All' || normalizeTrack(person.track) === normalizeTrack(track)) &&
      (teamId === 'All' || resolvePersonTeamId(person) === teamId),
  );
  let visiblePeople: readonly Person[];
  if (personId !== 'All') {
    visiblePeople = byTrackAndTeam.filter((person) => person.id === personId);
  } else {
    const start = (page - 1) * pageSize;
    visiblePeople = byTrackAndTeam.slice(start, start + pageSize);
  }
  const ids = new Set(visiblePeople.map((person) => person.id));
  const targetPeopleIds = personId !== 'All' ? ids : new Set(byTrackAndTeam.map((person) => person.id));
  const scoped = tickets.filter(
    (ticket) => track === 'All' || normalizeTrack(ticket.track) === normalizeTrack(track),
  );
  const events: ScheduleEvent[] = [];
  let hidden = 0;
  for (const ticket of scoped) {
    if (ticket.assigneeId.trim() === '') {
      if (personId === 'All') {
        hidden += 1;
      }
      continue;
    }
    if (!targetPeopleIds.has(ticket.assigneeId)) {
      continue;
    }
    const span = ticketSpan(ticket);
    if (!span) {
      hidden += 1;
      continue;
    }
    if (!ids.has(ticket.assigneeId)) {
      continue;
    }
    const slipped = ticket.weekOffset > 0;
    const name = ticket.title?.trim() || ticket.module;
    const status = workflowStatusOf(ticket);
    const progress = progressFromStatus(status, ticket.closed);
    const weekLabel = slipped ? `หลุด ${ticket.weekOffset} สัปดาห์` : 'ตรงสัปดาห์';
    const tags = [
      ticket.type,
      ticket.size,
      workflowStatusLabel(status),
      weekLabel,
      ticket.isPaused ? (ticket.pausedByTicketId ? `พักงานให้ ${ticket.pausedByTicketId}` : 'พักงาน') : '',
      ticket.isMdDirect ? 'MD-DIRECT' : '',
    ].filter(Boolean);
    events.push({
      Id: ticket.id,
      Subject: slipped ? `หลุด · ${ticket.id} · ${name}` : `${ticket.id} · ${name}`,
      StartTime: span.start,
      EndTime: span.endExclusive,
      IsAllDay: true,
      OwnerId: ticket.assigneeId,
      Slipped: slipped,
      Description: tags.join(' · '),
      TicketId: ticket.id,
      Title: name,
      Status: status,
      Progress: progress,
      Size: ticket.size,
      Type: ticket.type,
      WeekLabel: weekLabel,
      IsPaused: !!ticket.isPaused,
      IsMdDirect: !!ticket.isMdDirect,
      PausedBy: ticket.pausedByTicketId ?? '',
    });
  }
  return {
    people: visiblePeople.map((person) => ({
      Id: person.id,
      Text: `${person.nickname} · ${shortTrackCode(person.track)}`,
      Color: colorFor(person.id),
    })),
    events,
    shown: events.length,
    slipped: events.filter((event) => event.Slipped).length,
    hidden,
  };
}

function shortTrackCode(track: string): string {
  switch (normalizeTrack(track)) {
    case 'RND':
      return 'R&D';
    case 'IMP':
      return 'IMP';
    case 'QA':
      return 'QA';
    case 'UXBA':
      return 'UX/BA';
    case 'SUP':
      return 'SUP';
    case 'INFRA':
      return 'INFRA';
    default:
      return track;
  }
}

function ticketSpan(ticket: Ticket): { start: Date; endExclusive: Date } | null {
  const started = parseDay(ticket.actualStartOn);
  const due =
    parseDay(ticket.dueOn) ?? parseDay(ticket.firstDueOn) ?? parseDay(ticket.devDeliveredOn) ?? parseDay(ticket.closedOn);
  if (started && due && due >= started) {
    return { start: started, endExclusive: addDays(due, 1) };
  }
  const day = due ?? started;
  if (!day) {
    return null;
  }
  return { start: day, endExclusive: addDays(day, 1) };
}

function parseDay(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function coversDay(event: ScheduleEvent, day: Date): boolean {
  return event.StartTime <= day && day < event.EndTime;
}

const SCHEDULE_VIEWS: NonNullable<SfScheduleOptions['views']> = [
  'Day',
  'Week',
  'WorkWeek',
  'Month',
  'TimelineWeek',
  'TimelineMonth',
  'Agenda',
];
const GROUP_BY_PEOPLE = { resources: ['People'] };
const NO_GROUP = {};
const THAI_WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTH_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

function localDayKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function formatThaiDay(date: Date): string {
  return displayWeekdayDate(date);
}

function focusDate(_events: readonly { StartTime: Date; EndTime: Date }[]): Date {
  return startOfDay(new Date());
}

function colorFor(id: string): string {
  let hash = 0;
  for (const char of id) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return COLORS[hash % COLORS.length];
}
