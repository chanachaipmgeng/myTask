import { WorkspaceFilter } from '../../core/workspace-filter';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { ClosedDataNoticeComponent } from '../../shared/ui/closed-data-notice/closed-data-notice';
import {
  ChangeDetectionStrategy,
  Component,
  TemplateRef,
  ViewChild,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  DayMarkersService,
  EditService,
  GanttAllModule,
  GanttComponent,
  SelectionService,
  ToolbarService,
} from '@syncfusion/ej2-angular-gantt';
import { MessageModule } from '@syncfusion/ej2-angular-notifications';
import { canAssignWork, currentViewer, openprojectProjectCatalog } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import {
  GANTT_WINDOW_MAX_DAYS,
  type WorkGanttTask,
  ganttDateChanges,
  ganttTimelineWindow,
  nearestDueOrder,
  workGanttTasks,
} from '../../core/work-views';
import { buildProjectSlate } from '../../../../shared/domain/project-work';
import { todayInBangkok } from '../../core/workflow';
import {
  FilterChipOption,
  FilterChipsComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  TicketBrowseBarComponent,
} from '../../shared/ui';
import { SfGanttComponent, SfGanttOptions } from '../../shared/sf/sf-gantt/sf-gantt';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { workHubBaseOptions, workHubBrowsedTickets, workHubPeopleTickets } from './work-browse';
import { WorkHubFilter } from './work-hub-filter';

type GanttViewMode = 'project' | 'resource' | 'slate';

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-work-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    TicketAssigneeComponent,
    RouterLink,
    PageWorkspaceComponent,
    SectionCardComponent,
    FilterChipsComponent,
    TicketBrowseBarComponent,
    SfGanttComponent,
    SfMessageComponent,
  ],
  templateUrl: './work-timeline.html',
  styleUrl: './work-timeline.scss',
})
export class WorkTimeline {
  private readonly scorecard = inject(ScorecardService);
  private readonly hub = inject(WorkHubFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly notice = inject(ShellNotice);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly theme = inject(ThemeService);

  @ViewChild('workGantt') private workGantt?: SfGanttComponent;

  protected readonly ganttOptions = computed<SfGanttOptions>(() => ({
    id: 'work-gantt-v2',
    height: '580px',
    viewType: this.ganttViewType(),
    // Tickets keep their own dates; the rows the chart adds for people have none.
    taskMode: 'Custom',
    renderBaseline: this.viewMode() === 'project',
    allowSelection: true,
    enableVirtualization: false,
    allowExcelExport: true,
    treeColumnIndex: 1,
    gridLines: 'Horizontal',
    toolbar: this.toolbar as any,
    editSettings: this.editSettings(),
    labelSettings: this.labelSettings,
    timelineSettings: this.timelineSettings,
    projectStartDate: this.timelineWindow().start,
    projectEndDate: this.timelineWindow().end,
    eventMarkers: [{ day: this.timelineWindow().today, label: 'วันนี้' }],
    workWeek: this.workWeek,
    splitterSettings: this.splitterSettings,
    resourceFields: this.resourceFields,
  }));

  protected readonly isMine = computed(() => this.hub.scope() === 'mine');
  /** Date edits only on team timeline for admin/lead — personal hub stays read-only. */
  protected readonly canAssign = canAssignWork;
  protected readonly canEdit = computed(() => canAssignWork() && !this.isMine());
  protected readonly statusMessage = signal('');
  protected readonly errorMessage = signal('');
  /** project = โครงสร้างแม่-ลูก · resource = จัดกลุ่มตามผู้รับผิดชอบ (ไม่คำนวณ work unit) */
  protected readonly viewMode = signal<GanttViewMode>('project');

  protected readonly viewModeOptions: FilterChipOption[] = [
    { id: 'project', label: 'มุมมองโครงงาน' },
    { id: 'resource', label: 'มุมมองตามคน' },
    { id: 'slate', label: 'ตามโปรเจกต์' },
  ];

  protected readonly toolbar = [
    'ExpandAll',
    'CollapseAll',
    'ZoomIn',
    'ZoomOut',
    'ZoomToFit',
    'ExcelExport',
    'Search',
  ];
  protected readonly editSettings = computed(() => ({
    allowEditing: this.canEdit(),
    allowTaskbarEditing: this.canEdit(),
    mode: 'Auto' as const,
  }));

  protected readonly ganttViewType = computed(() =>
    this.viewMode() === 'resource' ? 'ResourceView' : 'ProjectView',
  );

  protected readonly taskFields = {
    id: 'TaskID',
    name: 'TaskName',
    parentID: 'ParentID',
    startDate: 'StartDate',
    endDate: 'EndDate',
    duration: 'Duration',
    progress: 'Progress',
    baselineStartDate: 'BaselineStartDate',
    baselineEndDate: 'BaselineEndDate',
    resourceInfo: 'ResourceInfo',
    manual: 'Manual',
  };
  /** คอลัมน์รูปผู้รับ (มุมโปรเจกต์ — มุมคนจัดกลุ่มตามคนอยู่แล้ว) */
  private readonly whoTpl = viewChild<TemplateRef<unknown>>('ganttWhoTpl');

  protected readonly columns = computed(() => {
    const resourceMode = this.viewMode() === 'resource';
    const whoTpl = this.whoTpl();
    return [
      {
        field: 'TaskID',
        headerText: 'รหัส',
        width: 96,
        isPrimaryKey: !resourceMode,
        allowEditing: false,
        visible: !resourceMode,
      },
      {
        field: 'TaskName',
        headerText: resourceMode ? 'ผู้รับ / งาน' : 'ชื่องาน / โครงสร้าง',
        width: resourceMode ? 220 : 175,
        allowEditing: false,
      },
      {
        field: 'AssigneeId',
        headerText: 'ผู้รับ',
        width: 64,
        allowEditing: false,
        visible: !resourceMode && !!whoTpl,
        template: whoTpl as unknown as string,
      },
      // The table reads the ticket, not the bar: a bar ends on the close date and may have no start date.
      { field: 'StartDate', headerText: 'เริ่ม', width: 108, editType: 'datepickeredit', format: 'dd/MM/yyyy', type: 'date', valueAccessor: ticketDay('StartOn') },
      { field: 'EndDate', headerText: 'กำหนดส่ง', width: 112, editType: 'datepickeredit', format: 'dd/MM/yyyy', type: 'date', valueAccessor: ticketDay('DueOn') },
      { field: 'Duration', headerText: 'วัน', width: 55, allowEditing: false, valueAccessor: barLength },
    ];
  });

  protected readonly labelSettings = { taskLabel: 'TaskName', rightLabel: 'ResourceInfo' };
  protected readonly timelineSettings = {
    timelineUnitSize: 48,
    topTier: { unit: 'Week' as const, format: 'dd/MM' },
    bottomTier: {
      unit: 'Day' as const,
      count: 1,
      formatter: (date?: Date) => {
        if (!date) return '';
        const days = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
        return `${days[date.getDay()]} ${date.getDate()}`;
      },
    },
  };
  protected readonly workWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  protected readonly splitterSettings = { position: '38%' };

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  /** Closed tickets of this year from the server; the app's own list holds only part of them. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly hubOptions = computed(() => this.hub.filterOptions(this.scorecard.people()));

  protected readonly statusCounts = computed(() =>
    countTicketBrowseStatuses(
      workHubPeopleTickets(
        this.closedSource.tickets(),
        this.scorecard.people(),
        this.hubOptions(),
        this.browseQuery(),
      ),
    ),
  );

  /** สเลตโปรเจกต์นับใบที่ปิดด้วย จึงไม่ตามชิปสถานะใบงานหรือถังวัน */
  protected readonly slateTickets = computed(() =>
    workHubPeopleTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      { ...this.hubOptions(), dueBucket: 'all' },
      this.browseQuery(),
    ),
  );

  protected readonly slate = computed(() => buildProjectSlate(this.slateTickets(), todayInBangkok()));

  private readonly projectRoutes = computed(() => {
    const map = new Map<string, { name: string; routeId: string }>();
    for (const project of openprojectProjectCatalog()) {
      const routeId = String(project.id ?? project.identifier ?? '');
      const name = project.name || routeId;
      const entry = { name, routeId };
      if (project.id != null) map.set(String(project.id), entry);
      if (project.identifier) {
        map.set(project.identifier, entry);
        map.set(project.identifier.toLowerCase(), entry);
      }
      if (project.name) {
        map.set(project.name, entry);
        map.set(project.name.toLowerCase(), entry);
      }
    }
    return map;
  });

  protected projectTitle(key: string): string {
    if (!key) return 'ไม่มีโปรเจกต์';
    return this.projectRoutes().get(key)?.name ?? this.projectRoutes().get(key.toLowerCase())?.name ?? key;
  }

  protected projectLink(key: string): string[] | null {
    if (!key) return null;
    const hit = this.projectRoutes().get(key) ?? this.projectRoutes().get(key.toLowerCase());
    if (!hit?.routeId) return null;
    return ['/org/projects', hit.routeId];
  }

  protected readonly tasks = computed(() => {
    const browsed = workHubBrowsedTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    );
    // Over the cap, the Gantt keeps the first rows: keep what is due closest to today.
    const ordered = browsed.length > WorkTimeline.VIRTUALIZE_THRESHOLD ? nearestDueOrder(browsed) : browsed;
    return workGanttTasks(ordered, this.scorecard.people(), workHubBaseOptions(this.hubOptions()));
  });

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  /** เปิด virtualization เมื่อเกินเกณฑ์ — ไม่ตัดทิ้งเงียบอีกต่อไป */
  private static readonly VIRTUALIZE_THRESHOLD = 150;

  /**
   * Resource View: แบน ParentID · clone ResourceInfo เฉพาะ id ที่อยู่ใน resources
   * (กัน constructResourceViewDataSource พังเมื่อ object ไม่มี resourceId)
   */
  protected readonly isVirtualized = computed(
    () => this.tasks().length > WorkTimeline.VIRTUALIZE_THRESHOLD,
  );
  /** คง alias เดิมให้เทมเพลตที่อ้าง isTruncated แสดงคำเตือน virtualize */
  protected readonly isTruncated = this.isVirtualized;

  /** Bumped to draw the bars again from the tickets after an edit that was not saved. */
  private readonly redraw = signal(0);

  protected readonly ganttTasks = computed(() => {
    this.redraw();
    const raw = this.tasks();
    // Cap ที่ 150 รายการแรกเพื่อไม่ให้ Syncfusion Gantt ค้างเมื่อมีใบงานจำนวนมาก
    const list =
      raw.length > WorkTimeline.VIRTUALIZE_THRESHOLD
        ? raw.slice(0, WorkTimeline.VIRTUALIZE_THRESHOLD)
        : raw;
    const includedIds = new Set(list.map((t) => t.TaskID));
    const known = new Map(this.resources().map((r) => [r.resourceId, r.resourceName]));
    const resourceMode = this.viewMode() === 'resource';
    return list.map((task) => {
      const resourceInfo = (task.ResourceInfo ?? [])
        .map((item) => item.resourceId)
        .filter((id): id is string => !!id && known.has(id))
        .map((resourceId) => ({
          resourceId,
          resourceName: known.get(resourceId) ?? resourceId,
        }));
      const safeParentId =
        resourceMode || !task.ParentID || !includedIds.has(task.ParentID) ? null : task.ParentID;
      return {
        ...task,
        Manual: true,
        StartDate: atHour(task.StartDate, DAY_START_HOUR),
        EndDate: atHour(task.EndDate, DAY_END_HOUR),
        ParentID: safeParentId,
        ResourceInfo: resourceInfo,
        AssigneeId: resourceInfo[0]?.resourceId ?? '',
      };
    });
  });

  /** แกนเวลาครอบทุกแท่งในตาราง แล้วเลื่อนมาเปิดที่ช่วงใกล้วันนี้ (ไม่ตัดใบค้างนานทิ้งทางซ้าย) */
  protected readonly timelineWindow = computed(() => ganttTimelineWindow(this.ganttTasks(), todayInBangkok()));
  protected readonly windowMaxDays = GANTT_WINDOW_MAX_DAYS;
  /** คีย์ของช่วงแกนเวลาที่เลื่อนไปวันนี้แล้ว — เลื่อนใหม่เมื่อช่วงเปลี่ยน ไม่ดึงจอกลับทุกครั้งที่บันทึก */
  private focusedWindowKey = '';
  private expandAfterBound = false;

  protected readonly hierarchyCount = computed(
    () => this.tasks().filter((task) => task.ParentID !== null).length,
  );

  protected readonly assignedCount = computed(
    () => this.ganttTasks().filter((task) => task.ResourceInfo.length > 0).length,
  );

  protected readonly resources = computed(() =>
    this.scorecard.people().map((person) => ({
      resourceId: person.id,
      resourceName: person.nickname,
    })),
  );

  protected readonly resourceFields = { id: 'resourceId', name: 'resourceName' };

  protected setViewMode(mode: string): void {
    if (mode === 'resource' || mode === 'project' || mode === 'slate') {
      this.viewMode.set(mode);
    }
  }

  protected onGanttDataBound(): void {
    const gantt = this.workGantt?.instance();
    if (!gantt || gantt.isDestroyed) {
      return;
    }
    if (this.expandAfterBound) {
      this.expandAfterBound = false;
      gantt.expandAll();
    }
    const win = this.timelineWindow();
    const key = `${this.viewMode()}|${win.start.getTime()}|${win.end.getTime()}`;
    if (key === this.focusedWindowKey) {
      return;
    }
    this.focusedWindowKey = key;
    gantt.scrollToDate(win.focus);
  }

  protected onGanttCreated(): void {
    // Resource View สร้าง flatData แล้ว แต่ TreeGrid บางครั้งยังไม่ paint — บังคับ refresh ครั้งเดียว
    if (this.viewMode() !== 'resource') {
      return;
    }
    queueMicrotask(() => {
      const gantt = this.workGantt?.instance();
      if (!gantt?.treeGrid) {
        return;
      }
      // expandAll ระหว่างที่ TreeGrid กำลังวาดใหม่จะพังเพราะยังไม่มีแถว — รอ dataBound รอบถัดไป
      this.expandAfterBound = true;
      gantt.treeGrid.refresh();
    });
  }

  protected async onActionComplete(args: { requestType?: string; action?: string; data?: unknown }): Promise<void> {
    if (args.requestType !== 'save' || !this.canEdit()) {
      return;
    }
    const raw = Array.isArray(args.data) ? args.data[0] : args.data;
    if (!raw || typeof raw !== 'object') {
      return;
    }
    const record = (raw as { taskData?: Record<string, unknown> }).taskData ?? (raw as Record<string, unknown>);
    const taskId = typeof record['TaskID'] === 'string' ? record['TaskID'] : '';
    // Not ganttTasks(): the chart writes the edited dates into the rows it was given.
    const before = this.tasks().find((task) => task.TaskID === taskId);
    if (!before) {
      return;
    }
    const changes = ganttDateChanges(
      { start: utcDay(before.StartDate), due: utcDay(before.EndDate), hasStart: !!before.StartOn },
      { start: toIsoDate(record['StartDate']), due: toIsoDate(record['EndDate']) },
      args.action,
    );
    if (!changes) {
      this.redraw.update((n) => n + 1);
      return;
    }
    const result = await this.scorecard.updateTicketDates(taskId, changes);
    if (!result.ok) {
      this.redraw.update((n) => n + 1);
      const msg = result.message ?? 'แก้ไขวันที่ไม่สำเร็จ';
      this.errorMessage.set(msg);
      this.statusMessage.set('');
      this.notice.error(msg);
      return;
    }
    let text = `บันทึกวันของ ${taskId} แล้ว (ล็อก firstDueOn คงเดิม)`;
    if (result.writebackError) {
      text += ` · เขียนกลับ myProject ไม่สำเร็จ: ${result.writebackError}`;
      this.errorMessage.set(result.writebackError);
      this.statusMessage.set(text);
      this.notice.warning(text);
      return;
    }
    this.errorMessage.set('');
    this.statusMessage.set(text);
    this.notice.success(text);
  }

  protected onGanttRowSelected(args: { data?: unknown }): void {
    const id = ganttTaskId(args.data);
    if (id) this.ticketDetail.open(id);
  }

  protected onGanttTaskbarClick(args: { data?: unknown; task?: unknown }): void {
    const id = ganttTaskId(args.data ?? args.task);
    if (id) this.ticketDetail.open(id);
  }
}

function ganttTaskId(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const record = raw as Record<string, unknown>;
  const nested = record['taskData'];
  if (nested && typeof nested === 'object') {
    const taskId = (nested as Record<string, unknown>)['TaskID'];
    if (typeof taskId === 'string') return taskId;
  }
  const direct = record['TaskID'];
  return typeof direct === 'string' ? direct : '';
}

/** Hours of one working day on the chart: a bar runs from the start of its first day to the end of its last. */
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 17;

/** The calendar day of a ticket date at an hour of the viewer's own clock, which is the one the chart draws with. */
function atHour(day: Date | null, hour: number): Date | null {
  return day ? new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour) : null;
}

function utcDay(day: Date | null): string | null {
  return day ? day.toISOString().slice(0, 10) : null;
}

function ticketDay(field: 'StartOn' | 'DueOn') {
  return (_: string, data: { taskData?: Partial<WorkGanttTask> }): Date => {
    const iso = data?.taskData?.[field];
    // The grid leaves a null cell empty, though its type does not say so.
    return iso ? new Date(`${iso}T00:00:00`) : (null as unknown as Date);
  };
}

/** Days from start to end, weekends included. Empty without a start date: the bar is then only a mark. */
function barLength(_: string, data: { taskData?: Partial<WorkGanttTask>; ganttProperties?: { duration?: number } }): string {
  const days = data?.ganttProperties?.duration;
  return data?.taskData?.StartOn && days ? String(Math.round(days)) : '';
}

function toIsoDate(value: unknown): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  return undefined;
}
