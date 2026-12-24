import { pageName } from '../../core/page-name';
import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, ticketMatchesBrowseStatus } from '../../core/ticket-browse';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { AiAssistantService } from '../../core/ai-assistant.service';
import {
  AssigneeButtonComponent,
  FilterChipOption,
  FilterChipsComponent,
  formatDateOnly,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  workflowStatusToneMap,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { PersonOverviewComponent } from '../person-overview/person-overview';
import { PersonOverviewCardsComponent } from '../person-overview/person-overview-cards';
import { PersonOverview } from '../person-overview/person-overview.state';
import { HeldTicketsComponent } from './held-tickets/held-tickets';

interface SmartCoachReply {
  query: string;
  headline: string;
  detail: string;
  ticketId?: string;
  route?: string;
  routeLabel?: string;
}

@Component({
  selector: 'app-my-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    SfButtonComponent,
    SfTooltipComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonOverviewCardsComponent,
    PersonOverviewComponent,
    SectionCardComponent,
    FilterChipsComponent,
    SfChartComponent,
    SfMessageComponent,
    HeldTicketsComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './my-workspace.html',
  styleUrl: './my-workspace.scss',
})
export class MyWorkspacePage {
  protected readonly pageName = pageName;
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly aiAssistant = inject(AiAssistantService);
  private readonly router = inject(Router);
  protected readonly browse = inject(TicketBrowseState);
  /** The same numbers and lists a lead sees on this person's page. */
  protected readonly overview = new PersonOverview({
    personId: () => this.selfId(),
    // The app keeps the user's own closed tickets for 365 days, so nothing more has to be loaded.
    tickets: () => this.scorecard.tickets(),
    mine: true,
  });

  protected openAiCopilot(): void {
    this.aiAssistant.open.set(true);
  }

  constructor() {
    this.browse.peopleScope.set('mine');
    this.browse.status.set('all');
  }

  protected readonly activeTab = signal<'bento' | 'open' | 'held' | 'closed' | 'trend'>('bento');
  protected readonly coachQuery = signal('');
  protected readonly coachReply = signal<SmartCoachReply | null>(null);

  protected readonly quickPrompts = [
    'งานไหนเสี่ยงสุด',
    'สรุปคะแนนฉัน',
    'โควตาคงเหลือ',
    'เปิดบอร์ด',
  ] as const;

  protected readonly tabOptions = computed<FilterChipOption[]>(() => [
    { id: 'bento', label: 'ภาพรวม' },
    { id: 'open', label: 'งานที่เปิด', count: this.openRows().length },
    { id: 'held', label: 'ถือไว้ตรวจ', count: this.overview.heldCount() },
    { id: 'closed', label: 'คะแนนตอนปิด', count: this.closedRows().length },
    { id: 'trend', label: 'แนวโน้มดัชนี' },
  ]);

  protected setActiveTab(id: string): void {
    if (id === 'bento' || id === 'open' || id === 'held' || id === 'closed' || id === 'trend') {
      this.activeTab.set(id);
      if (id === 'held') void this.overview.loadHeld();
    }
  }

  protected readonly role = effectiveRole;
  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly indexAxis = {
    minimum: 0,
    maximum: 100,
    title: 'ดัชนีพัฒนาของฉัน',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly trendSeries = computed<SfChartSeriesConfig[]>(() => [
    {
      type: 'Line',
      dataSource: this.overview.view().trend,
      xName: 'month',
      yName: 'index',
      name: 'ดัชนีของฉัน',
      width: 2.5,
      fill: '#6382f6',
      marker: { visible: true, width: 7, height: 7, shape: 'Circle', isFilled: true },
    },
    {
      type: 'Line',
      dataSource: this.overview.view().trend,
      xName: 'month',
      yName: 'target',
      name: 'เป้ามาตรฐาน 75',
      width: 2,
      fill: '#f59e0b',
      dashArray: '6,4',
      marker: {
        visible: true,
        width: 8,
        height: 8,
        shape: 'Diamond',
        isFilled: true,
        fill: '#f59e0b',
        border: { width: 1, color: '#f59e0b' },
      },
    },
  ]);
  protected readonly trendChartOptions: SfChartOptions = {
    height: '280px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'my-self-trend',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: {
      enable: true,
      shared: true,
      enableMarker: true,
      header: '${point.x}',
      format: '${series.name}: <b>${point.y}</b>',
    },
  };

  protected readonly openWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัสใบงาน', width: 115, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน / โมดูล', width: 200 },
    { field: 'type', headerText: 'ประเภท', width: 115, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 75, cellType: 'badge', textAlign: 'Center' },
    { field: 'status', headerText: 'สถานะ', width: 125, cellType: 'badge', toneMap: workflowStatusToneMap, filterLabels: WORKFLOW_STATUS_LABEL_TH },
    { field: 'priorityLabel', headerText: 'ความสำคัญ', width: 100, cellType: 'badge' },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 90, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'dueOnLabel', headerText: 'กำหนดส่ง', width: 115 },
    { field: 'unplannedLabel', headerText: 'ประเภทแผน', width: 108, cellType: 'badge' },
    { field: 'actions', headerText: 'จัดการ', width: 180, allowSorting: false },
  ];
  protected readonly openWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'my-open-work-grid-v3',
    height: '320',
  });
  protected readonly closedWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'ใบงาน', width: 110, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 'auto', minWidth: 150 },
    { field: 'type', headerText: 'ประเภท', width: 105, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 68, cellType: 'badge', textAlign: 'Center' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 76, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 78, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 105, cellType: 'badge' },
    { field: 'reviewRounds', headerText: 'รีวิว', width: 72, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 78, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'score', headerText: 'คะแนน', width: 88, textAlign: 'Right', cellType: 'score', format: 'N0' },
  ];
  protected readonly closedWorkAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'actualMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
    { field: 'score', type: 'Average', format: 'N1', prefix: 'เฉลี่ย ' },
  ];
  protected readonly closedWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'my-closed-work-grid',
    height: '320',
    excelExport: true,
    exportFileName: 'my-closed-work',
  });

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly statusCounts = computed(() =>
    countTicketBrowseStatuses(this.overview.tickets()),
  );

  private readonly visibleIds = computed(() => {
    const status = this.browse.status();
    const ids = this.overview
      .tickets()
      .filter((ticket) => ticketMatchesBrowseStatus(ticket, status))
      .map((ticket) => ticket.id);
    return new Set(ids);
  });

  protected readonly openRows = computed(() =>
    this.overview.view().openWork.filter((row) => this.visibleIds().has(row.id)),
  );

  protected readonly closedRows = computed(() =>
    this.overview.view().closedWork.filter((row) => this.visibleIds().has(row.id)),
  );

  /** 5 most recently closed tickets with their score, for the «คะแนนตอนปิด» tab. */
  protected readonly recentClosed = computed(() => {
    const closedOnById = new Map(
      this.scorecard
        .tickets()
        .filter((ticket) => ticket.assigneeId === this.selfId())
        .map((ticket) => [ticket.id, ticket.closedOn ?? ''] as const),
    );
    return this.closedRows()
      .map((row) => {
        const closedOn = closedOnById.get(row.id) ?? '';
        return {
          id: row.id,
          title: row.title,
          closedOn,
          closedLabel: closedOn ? formatDateOnly(closedOn) : 'ไม่ระบุวันปิด',
          scoreLabel: row.score != null ? String(Math.round(row.score)) : '—',
        };
      })
      .sort((a, b) => b.closedOn.localeCompare(a.closedOn))
      .slice(0, 5);
  });

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  protected readonly greetingLine = computed(() => {
    const hour = new Date().getHours();
    const salutation = hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
    return `${salutation} ${this.overview.view().name}`;
  });

  protected openTicket(id: string): void {
    if (id) this.ticketDetail.open(id);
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
        route: '/schedule',
        routeLabel: 'เช็กปฏิทิน & วันลา',
      });
      this.coachQuery.set('');
      return;
    }

    // Search user's own tickets by ID or title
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
}
