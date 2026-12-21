import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import {
  type AiTrackLabel,
  acceptedTrackedMd,
  aiTicketPoints,
  formatTrackedMd,
  researchSpikeShare,
} from '../../core/ai-tracking';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  DataSourceNoticeComponent,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
} from '../../shared/ui';
import type { FilterChipOption } from '../../shared/ui/filter-chips/filter-chips';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';

@Component({
  selector: 'app-ai-tracking',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DataSourceNoticeComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    SfChartComponent,
    SfGridComponent,
    SfProgressComponent,
  ],
  templateUrl: './ai-tracking.html',
})
export class AiTrackingPage {
  protected readonly pageName = pageName;
  private readonly route = inject(ActivatedRoute);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly chartDrill = inject(ChartDrillService);

  /** /me route or a member: always only my tickets. */
  protected readonly forcedMine = computed(
    () => this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member',
  );
  /** Lead/admin choice: my tickets, or everyone inside the global workspace filter. */
  protected readonly scopeChoice = signal<'all' | 'mine'>('all');
  protected readonly isMine = computed(() => this.forcedMine() || this.scopeChoice() === 'mine');
  protected readonly scopeOptions: FilterChipOption[] = [
    { id: 'all', label: 'ทุกคนตามตัวกรอง', hint: 'ทุกคนในทีม/สายงานที่เลือกในตัวกรองด้านบน' },
    { id: 'mine', label: 'ของฉัน' },
  ];
  /** Type chip: 'all' or one AiTrackLabel. */
  protected readonly typeFilter = signal<'all' | AiTrackLabel>('all');
  protected readonly activePersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );
  protected readonly scopedTickets = computed(() => {
    const all = this.workspace.applyToTickets(this.scorecard.tickets());
    if (this.isMine()) {
      const selfId = this.activePersonId();
      return all.filter((t) => t.assigneeId === selfId);
    }
    return all;
  });
  protected readonly scopedPeople = computed(() => {
    const all = this.scorecard.people();
    if (this.isMine()) {
      const selfId = this.activePersonId();
      return all.filter((p) => p.id === selfId);
    }
    return this.workspace.applyToPeople(all);
  });

  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelRotation: -40,
    labelIntersectAction: 'Rotate45' as const,
    labelStyle: this.axisFont,
  };
  protected readonly mdAxis = {
    minimum: 0,
    title: 'MD',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly chartOptions: SfChartOptions = {
    height: '320px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'ai-spike-md',
    enableAnimation: true,
    tooltip: { enable: true, shared: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b>' },
  };

  /** Every AI / Spike ticket in scope, before the type chip. */
  private readonly scopedPoints = computed(() => {
    const peopleById = new Map(this.scorecard.roster().map((p) => [p.id, p]));
    const ticketById = new Map(this.scopedTickets().map((t) => [t.id, t]));
    return aiTicketPoints(this.scopedTickets()).map((pt) => {
      const ticket = ticketById.get(pt.id);
      const assigneeId = ticket?.assigneeId ?? null;
      const person = assigneeId ? peopleById.get(assigneeId) : undefined;
      return {
        ...pt,
        assigneeId,
        assigneeName: person?.nickname || person?.fullName || assigneeId || 'ยังไม่ระบุ',
      };
    });
  });

  protected readonly typeOptions = computed<FilterChipOption[]>(() => {
    const all = this.scopedPoints();
    const count = (label: AiTrackLabel) => all.filter((p) => p.label === label).length;
    const types: AiTrackLabel[] = ['Spike', 'AI', 'myBOX', 'AI Agent'];
    return [
      { id: 'all', label: 'ทั้งหมด', count: all.length },
      ...types.map((label) => ({ id: label, label, count: count(label) })),
    ];
  });

  /** Points after the type chip — drives the KPIs, chart and grid. */
  protected readonly points = computed(() => {
    const type = this.typeFilter();
    const all = this.scopedPoints();
    return type === 'all' ? all : all.filter((p) => p.label === type);
  });

  protected setType(value: string): void {
    const types: string[] = ['Spike', 'AI', 'myBOX', 'AI Agent'];
    this.typeFilter.set(types.includes(value) ? (value as AiTrackLabel) : 'all');
  }

  protected setScope(value: string): void {
    this.scopeChoice.set(value === 'mine' ? 'mine' : 'all');
  }

  protected readonly chartSeries = computed<SfChartSeriesConfig[]>(() => [
    {
      type: 'Column',
      dataSource: this.points(),
      xName: 'id',
      yName: 'md',
      name: 'MD',
      columnWidth: 0.55,
      fill: '#4c68e5',
      cornerRadius: { topLeft: 6, topRight: 6 },
    },
  ]);

  /** Bar click → the AI / Spike ticket behind that bar. */
  protected onPointClick(args: ChartPointArgs): void {
    const point = this.points()[chartPointIndex(args)];
    if (!point) return;
    const tickets = this.scopedTickets().filter((t) => t.id === point.id);
    this.chartDrill.openTickets(`ใบงาน AI / Spike ${point.id}`, tickets, {
      note: `MD ในกราฟ ${formatTrackedMd(point.md)}`,
    });
  }

  /** «ใบงาน AI & Spike» KPI → the same points() list the card counts. */
  protected openAiTickets(): void {
    const byId = new Map(this.scopedTickets().map((t) => [t.id, t] as const));
    const tickets = this.points()
      .map((p) => byId.get(p.id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    this.chartDrill.openTickets('ใบงาน AI & Spike', tickets, { emptyText: 'ไม่มีใบงาน AI / Spike ในขอบเขตนี้' });
  }

  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 120 },
    { field: 'label', headerText: 'ประเภท', width: 110 },
    { field: 'assigneeName', headerText: 'ผู้รับผิดชอบ', width: 165 },
    { field: 'module', headerText: 'โมดูล / หัวข้อ', width: 195 },
    { field: 'md', headerText: 'MD', width: 95, textAlign: 'Right', format: 'N2' },
  ];

  protected readonly gridAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'md', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'ai-tickets-grid',
    filtering: 'Excel',
    excelExport: true,
    csvExport: true,
    height: '320px',
    exportFileName: 'ai-spike-tickets',
  });

  protected readonly share = computed(() => researchSpikeShare(this.scopedPeople(), this.scopedTickets(), this.scorecard.leaves()));
  protected readonly sharePct = computed(() => Math.min(100, Math.round(this.share().ratio * 100)));
  protected readonly acceptedMd = computed(() => {
    const ids = new Set(this.points().map((p) => p.id));
    return formatTrackedMd(acceptedTrackedMd(this.scopedTickets().filter((t) => ids.has(t.id))));
  });
  protected readonly trackedMd = computed(() =>
    formatTrackedMd(this.points().reduce((sum, point) => sum + point.md, 0)),
  );
}
