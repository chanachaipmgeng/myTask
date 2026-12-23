import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { canOpenPersonWorkspace } from '../../core/person-nav';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { buildPeopleRoster } from '../../core/people-roster';
import { ScorecardService } from '../../core/scorecard.service';
import { ThemeService } from '../../core/theme.service';
import { ViewportService } from '../../core/viewport.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { INDEX_TARGET } from '../../core/scoring';
import {
  FormFieldComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  toneForAlertLabel,
  trackToneMap,
  type BadgeTone,
  ClosedDataNoticeComponent,
  TimeCoverageNoticeComponent,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';

import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';

@Component({
  selector: 'app-people-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    TimeCoverageNoticeComponent,
    SfButtonComponent,
    DecimalPipe,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    StatusBadgeComponent,
    SectionCardComponent,
    FormFieldComponent,
    SfChartComponent,
    SfGridComponent,
    SfProgressComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './people-board.html',
  styleUrl: './people-board.scss',
})
export class PeopleBoard {
  private readonly scorecard = inject(ScorecardService);
  protected readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  protected readonly theme = inject(ThemeService);
  protected readonly viewport = inject(ViewportService);
  private readonly chartDrill = inject(ChartDrillService);

  protected readonly target = INDEX_TARGET;
  protected readonly fields = { text: 'text', value: 'value' };

  /** The chart is readable up to about this many people; the table below lists everyone. */
  protected readonly chartMax = 20;
  protected readonly chartRows = computed(() =>
    this.rows()
      .filter((row) => row.index > 0)
      .sort((a, b) => b.index - a.index)
      .slice(0, this.chartMax),
  );

  protected readonly chartSeries = computed<SfChartSeriesConfig[]>(() => [
    {
      type: 'Column',
      dataSource: this.chartRows(),
      xName: 'nickname',
      yName: 'index',
      pointColorMapping: 'color',
      name: 'ดัชนีพัฒนา',
      columnWidth: 0.52,
      cornerRadius: { topLeft: 8, topRight: 8 },
    },
  ]);

  protected readonly chartOptions: SfChartOptions = {
    height: '420px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'people-index-chart',
    margin: { top: 14, right: 34, bottom: 28, left: 12 },
    enableAnimation: false,
  };

  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'personLabel', headerText: 'พนักงาน', width: 245, isFrozen: true },
    { field: 'levelLabel', headerText: 'ระดับ', width: 110 },
    { field: 'trackLabel', headerText: 'สาย', width: 110 },
    { field: 'quota', headerText: 'โควต้า', width: 95, textAlign: 'Right', format: 'N1' },
    { field: 'openCount', headerText: 'งานค้าง', width: 85, textAlign: 'Right' },
    { field: 'closedCount', headerText: 'ปิดแล้ว', width: 105, textAlign: 'Right' },
    { field: 'index', headerText: 'ดัชนี', width: 160 },
    { field: 'planLabel', headerText: 'ปิดตามแผน', width: 200 },
    { field: 'accuracyLabel', headerText: 'ความแม่น', width: 110 },
    { field: 'weighted', headerText: 'คะแนนถ่วง', width: 115, textAlign: 'Right', format: 'N1' },
    { field: 'reworkPct', headerText: 'แก้ซ้ำ %', width: 115, textAlign: 'Right', format: 'N1' },
    { field: 'sideLabel', headerText: 'นอกแผน / งานทดลอง', width: 150 },
    { field: 'alertLabel', headerText: 'แจ้งเตือน', width: 160 },
  ];

  protected readonly gridAggregates: SfGridAggregate[] = [
    { field: 'personLabel', type: 'Count', prefix: 'รวม ', suffix: ' คน' },
    { field: 'quota', type: 'Sum', format: 'N1', prefix: 'รวม ' },
    { field: 'openCount', type: 'Sum', prefix: 'รวม ' },
    { field: 'closedCount', type: 'Sum', prefix: 'รวม ' },
    { field: 'index', type: 'Average', format: 'N1', prefix: 'เฉลี่ย ' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'people-board-grid-v2',
    search: false,
    sortSettings: { columns: [{ field: 'index', direction: 'Descending' }] },
    filtering: 'Menu',
    autoFreezeDesktop: 1,
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'people-scorecard',
  });
  protected readonly trackToneMap = trackToneMap;
  /** Board summary over the people shown: index comes from tickets closed this year. */
  protected readonly summary = computed(() => {
    const rows = this.rows();
    // Same rule as the people directory: people with an index.
    const scored = rows.filter((row) => row.index > 0);
    const avg = scored.length ? Math.round((scored.reduce((s, r) => s + r.index, 0) / scored.length) * 10) / 10 : null;
    return {
      people: rows.length,
      scored: scored.length,
      avg,
      atTarget: scored.filter((r) => r.index >= INDEX_TARGET).length,
      needsHelp: scored.filter((r) => r.index < 60).length,
      open: this.boardOpenTickets().length,
    };
  });

  /** ใบเปิดของคนในกระดานนี้ — แหล่งเดียวของการ์ด «ใบเปิดรวม» ทั้งตัวเลขและรายการเมื่อกด */
  private readonly boardOpenTickets = computed(() => {
    const ids = new Set(this.rows().map((row) => row.id));
    return this.closedSource.tickets().filter((t) => !t.closed && !!t.assigneeId && ids.has(t.assigneeId));
  });

  /** การ์ด «ใบเปิดรวม» → ใบเปิดของคนในกระดาน */
  protected openBoardOpenTickets(): void {
    this.chartDrill.openTickets('ใบเปิดรวมของคนในกระดาน', this.boardOpenTickets(), {
      note: `${this.rows().length} คน`,
      emptyText: 'ไม่มีใบเปิด',
    });
  }
  protected readonly query = signal('');
  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly primaryXAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelRotation: -40,
    labelIntersectAction: 'Rotate45' as const,
    labelStyle: this.axisFont,
  };
  protected readonly primaryYAxis = {
    minimum: 0,
    maximum: 100,
    title: 'ดัชนีพัฒนา',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
    stripLines: [
      {
        start: INDEX_TARGET,
        size: 2,
        sizeType: 'Pixel' as const,
        dashArray: '6,4',
        color: '#f59e0b',
        text: `เป้า ${INDEX_TARGET}`,
        horizontalAlignment: 'End' as const,
        verticalAlignment: 'Start' as const,
        textStyle: { color: '#f59e0b', fontWeight: '700', size: '11px', fontFamily: 'Sarabun, Tahoma, sans-serif' },
      },
    ],
  };
  protected readonly tooltip = {
    enable: true,
    shared: true,
    enableMarker: true,
    header: '${point.x}',
    format: '${series.name}: <b>${point.y}</b>',
  };
  protected readonly legend = {
    visible: true,
    position: 'Top',
    alignment: 'Center',
    textStyle: this.axisFont,
  };
  protected readonly chartArea = { border: { width: 0 } };
  protected readonly marker = {
    visible: true,
    width: 8,
    height: 8,
    shape: 'Diamond',
    isFilled: true,
    fill: '#f0b429',
    border: { width: 1, color: '#f0b429' },
  };

  private readonly roster = computed(() =>
    buildPeopleRoster(this.scorecard.roster(), this.closedSource.tickets(), {
      weights: trackWeights(),
      quotas: weeklyQuotas(),
      leaves: this.scorecard.leaves(),
      scoreFor: (id) => this.scorecard.serverPersonScoreFor(id),
    }),
  );

  protected readonly rows = computed(() => {
    // สายงาน/ทีมมาจาก Global Filter ผ่าน applyToPeople (normalizeTrack)
    void this.workspace.track();
    const scopedIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    const q = this.query().trim().toLowerCase();
    return this.roster()
      .filter((row) => {
        if (!scopedIds.has(row.id)) {
          return false;
        }
        if (!q) {
          return true;
        }
        return `${row.nickname} ${row.role} ${row.personLabel}`.toLowerCase().includes(q);
      })
      .map((row) => {
        const rawAlert = String(row.alertLabel ?? '').trim();
        if (!rawAlert) return row;
        const parts = rawAlert.split(',').map((s) => s.trim()).filter(Boolean);
        if (parts.length <= 2) return row;
        return { ...row, alertLabel: `${parts[0]} · +${parts.length - 1} รายการ` };
      });
  });

  protected openPerson(args: { data?: unknown }): void {
    const id = (args.data as { id?: string } | undefined)?.id;
    if (!id || !canOpenPersonWorkspace(id)) return;
    void this.workspace.navigateWithFilter(['/workspace/people', id]);
  }

  /** แท่งดัชนี → ใบที่ปิดของคนนั้น (ชุดที่ใช้คิดดัชนี) */
  protected onIndexPointClick(args: ChartPointArgs): void {
    const row = this.chartRows()[chartPointIndex(args)];
    if (!row) return;
    const tickets = this.closedSource.tickets().filter((ticket) => ticket.assigneeId === row.id && ticket.closed);
    this.chartDrill.openTickets(`ใบงานที่ปิดของ ${row.nickname}`, tickets, {
      note: `ดัชนี ${row.index} · ยังเปิดอยู่ ${row.openCount} ใบ`,
      emptyText: 'ยังไม่มีใบที่ปิด ดัชนีจึงยังไม่มีข้อมูล',
      more: canOpenPersonWorkspace(row.id)
        ? { label: `เปิดพื้นที่ทำงานของ ${row.nickname}`, commands: ['/workspace/people', row.id] }
        : undefined,
    });
  }

  protected alertTone(label: string): BadgeTone {
    return toneForAlertLabel(label);
  }

  protected indexProgressFill(index: number): string {
    return index >= INDEX_TARGET ? '#10b981' : this.theme.progressFill();
  }
}
