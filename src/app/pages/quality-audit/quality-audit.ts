import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageCrumb, pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { filterTicketsByWorkspace, resolveWorkspaceDateRange } from '../../../../shared/domain/workspace-scope';
import { canAssignWork, currentViewer, effectiveRole, openprojectWriteback } from '../../core/admin-settings';
import { moveOnMyProjectMessage, statusFollowsMyProject } from '../../core/workflow';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { computeQualityAuditSummary } from '../../core/multi-team';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import {
  browseTeamClashes,
  filterTicketsByPeople,
  listBrowsePersonOptions,
  viewerTeamId,
} from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { KpiStatCardComponent } from '../../shared/kpi-stat-card/kpi-stat-card';
import { PageHeadComponent, PageWorkspaceComponent, SectionCardComponent, StatusBadgeComponent, ClosedDataNoticeComponent } from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { ConfirmDialogComponent } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { SfRatingComponent } from '../../shared/sf/sf-rating/sf-rating';
import { SfTabItem, SfTabsComponent } from '../../shared/sf/sf-tabs/sf-tabs';

export interface ParetoCausePoint {
  cause: string;
  count: number;
  cumCount: number;
  cumPct: number;
}

/** One wording for the Staging evidence cell, its filter/export label and the guide. */
const STAGING_LABELS = { done: 'แนบผลแล้ว', missing: 'ยังไม่แนบ' } as const;

@Component({
  selector: 'app-quality-audit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    SfButtonComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    RouterLink,
    KpiStatCardComponent,
    SfChartComponent,
    SfGridComponent,
    SfMessageComponent,
    SfRatingComponent,
    SfTabsComponent,
    ConfirmDialogComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './quality-audit.html',
})
export class QualityAuditPage {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  protected readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  protected readonly browse = inject(TicketBrowseState);

  constructor() {
    this.browse.peopleScope.set(effectiveRole() === 'member' ? 'mine' : 'team');
    inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
  }
  protected readonly theme = inject(ThemeService);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);

  protected openTicket(id: string): void {
    if (id) {
      this.ticketDetail.open(id);
    }
  }

  protected readonly role = effectiveRole;
  /** Rate readiness and bounce cards back: the same admin / manager / lead gate the route allows. */
  protected readonly canReview = canAssignWork;
  protected readonly pendingReject = signal<{ ticketId: string; devName: string; onMyProject: boolean } | null>(null);
  protected readonly rejectMessage = computed(() => {
    const p = this.pendingReject();
    if (!p) return '';
    const op = p.onMyProject ? ' สถานะบน myProject จะถูกเปลี่ยนด้วย' : '';
    return `ตีกลับ ${p.ticketId} ไปให้ ${p.devName} เป็น Reopened และนับ Reopen +1 (มีผลกับคะแนนใบนี้)${op}`;
  });
  /** ข้อมูลหน้านี้กรองตามช่วงวัน/รอบคะแนนของ Workspace filter (ไม่ใช่เดือนปฏิทิน) — ป้ายต้องบอกช่วงที่ใช้จริง */
  protected readonly periodBadge = computed(() => {
    const cycle = this.workspace.activeCycle();
    const range = resolveWorkspaceDateRange(this.workspace.scope(), cycle);
    if (!range) return `ข้อมูล: ใบเปิดทั้งหมด · ${this.closedSource.windowHint()}`;
    const span = `${range.fromDate || '…'} ถึง ${range.toDate || '…'}`;
    return cycle ? `รอบ ${cycle.label}: ${span}` : `ช่วง ${span}`;
  });
  /** สาเหตุที่เลือกจาก Pareto — กรองตาราง reopen */
  protected readonly selectedCause = signal('');
  protected readonly selectedAuditId = signal('');
  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  /** ชิปคนกรองชุดใบที่ใช้คิดคุณภาพ ชิปสถานะไม่เข้ามาแทนเช็กลิสต์ DoD */
  protected readonly report = computed(() => {
    const scope = this.workspace.scope();
    const query = this.browseQuery();
    const base = filterTicketsByWorkspace(
      this.closedSource.tickets(),
      this.scorecard.people(),
      { ...scope, personId: '', personIds: [], statusScope: 'all' },
      this.workspace.activeCycle(),
    );
    const tickets = browseTeamClashes(query, scope.teamId ?? '')
      ? []
      : filterTicketsByPeople(base, this.scorecard.people(), query);
    return computeQualityAuditSummary(tickets, this.scorecard.people());
  });
  protected readonly kpis = computed(() => this.report().kpis);
  protected readonly dodChecklist = computed(() => this.report().dodChecklist);
  /** Tickets wait for QA but none has an MR link: the evidence % would read 0% only for lack of GitLab data. */
  protected readonly noMrData = computed(() => this.dodChecklist().length > 0 && this.kpis().dodWithMrCount === 0);
  protected readonly allReopenEscapes = computed(() => this.report().reopenEscapes);
  protected readonly reopenEscapes = computed(() => {
    const list = this.allReopenEscapes();
    const cause = this.selectedCause().trim();
    if (!cause) return list;
    return list.filter((item) => (item.bugCause?.trim() || 'ไม่ระบุสาเหตุ') === cause);
  });

  // ==========================================
  // Pareto 80/20 Root-Cause Analysis
  // ==========================================
  protected readonly paretoReport = computed(() => {
    const list = this.allReopenEscapes();
    const map = new Map<string, number>();

    if (list.length === 0) {
      return {
        points: [] as ParetoCausePoint[],
        total: 0,
        vitalFewCount: 0,
        insight: 'ยังไม่มีข้อมูลการ Reopen / Bug Escape ในช่วงที่เลือก',
      };
    }

    for (const item of list) {
      const cause = item.bugCause?.trim() || 'ไม่ระบุสาเหตุ';
      map.set(cause, (map.get(cause) ?? 0) + (item.reopenCount || 1));
    }

    const sorted = Array.from(map.entries())
      .map(([cause, count]) => ({ cause, count }))
      .sort((a, b) => b.count - a.count);

    const total = sorted.reduce((sum, item) => sum + item.count, 0) || 1;
    let running = 0;
    const points: ParetoCausePoint[] = [];
    let vitalFewCount = 0;

    for (const item of sorted) {
      running += item.count;
      const cumPct = Math.round((running / total) * 100);
      points.push({
        cause: item.cause,
        count: item.count,
        cumCount: running,
        cumPct,
      });
      if (cumPct <= 80 || (points.length === 1 && cumPct > 80)) {
        vitalFewCount++;
      }
    }

    const topCausesText = points
      .slice(0, Math.max(1, vitalFewCount))
      .map((p) => `"${p.cause}"`)
      .join(', ');

    return {
      points,
      total,
      vitalFewCount: Math.max(1, vitalFewCount),
      insight: `ตามกฎ Pareto 80/20: ปัญหา Reopen กว่า 80% เกิดจากสาเหตุหลัก ${Math.max(1, vitalFewCount)} รายการ ได้แก่ ${topCausesText}`,
    };
  });

  protected readonly qualityTabs = computed<SfTabItem[]>(() => [
    { id: 'dod', header: `หลักฐานส่งมอบ: กำลังทำ → ตรวจ QA (${this.dodChecklist().length})` },
    { id: 'reopen', header: `วิเคราะห์สาเหตุ Reopen & Bug Escape (${this.reopenEscapes().length})` },
  ]);

  protected readonly stagingLabels = STAGING_LABELS;
  protected readonly dodColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัสใบงาน', width: 102, textAlign: 'Left', cellType: 'ticket-link' },
    { field: 'devName', headerText: 'ผู้พัฒนา (Dev)', width: 120, cellType: 'person' },
    { field: 'qaName', headerText: 'ผู้ตรวจ QA', width: 130, cellType: 'person', visible: false },
    { field: 'mrLink', headerText: 'ลิงก์ MR', width: 100, cellType: 'link', linkLabel: 'เปิด MR' },
    { field: 'unitTestLabel', headerText: 'ชุดทดสอบ', width: 95, cellType: 'badge' },
    { field: 'ciStatusLabel', headerText: 'ท่อบิลด์', width: 115, cellType: 'badge', visible: false },
    { field: 'stagingVerified', headerText: 'ผล Staging', width: 105, cellType: 'boolean', trueLabel: STAGING_LABELS.done, falseLabel: STAGING_LABELS.missing },
    { field: 'dodStatus', headerText: 'สถานะหลักฐานส่งมอบ', width: 128, cellType: 'badge' },
    { field: 'qaReadinessStars', headerText: 'ความพร้อมส่งมอบ', width: 185 },
    { field: 'action', headerText: 'การจัดการ', width: 105, textAlign: 'Center' },
  ];
  protected readonly dodGridOptions: SfGridOptions = listGridOptions({
    id: 'quality-dod-grid-v3',
    columnChooser: true,
    excelExport: true,
    exportFileName: 'dod-checklist',
  });

  protected readonly reopenColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัสใบงาน', width: 105, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 180 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 130, cellType: 'person' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 90, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'bugCause', headerText: 'สาเหตุของบั๊ก', width: 145, cellType: 'badge' },
    { field: 'isBugEscape', headerText: 'หลุด Prod', width: 110, textAlign: 'Center', cellType: 'boolean', trueLabel: 'หลุด Prod', falseLabel: 'ไม่หลุด' },
    { field: 'notes', headerText: 'บันทึกเพิ่มเติม', width: 155 },
  ];
  protected readonly reopenGridOptions: SfGridOptions = listGridOptions({
    id: 'quality-reopen-grid-v2',
    filtering: 'Excel',
    excelExport: true,
    exportFileName: 'reopen-escapes',
  });

  protected readonly paretoXAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelIntersectAction: 'Rotate45' as const,
    labelStyle: { color: 'var(--muted)', fontStyle: 'bold' },
  };
  protected readonly paretoCountAxis = {
    title: 'จำนวนครั้งที่ Reopen (ครั้ง)',
    majorGridLines: { width: 1, color: 'rgba(148, 163, 184, 0.12)' },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
  };
  protected readonly paretoCumAxis = {
    name: 'cumPctAxis',
    opposedPosition: true,
    title: 'เปอร์เซ็นต์สะสม (%)',
    minimum: 0,
    maximum: 100,
    interval: 20,
    majorGridLines: { width: 0 },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
    stripLines: [
      {
        start: 80,
        size: 2,
        sizeType: 'Pixel' as const,
        color: 'rgba(249, 115, 22, 0.7)',
        dashArray: '4,4',
        text: 'เกณฑ์ 80% (Vital Few)',
        horizontalAlignment: 'End' as const,
        textStyle: { color: '#f97316', size: '10px', fontWeight: 'bold' },
      },
    ],
  };

  protected readonly paretoSeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.paretoReport().points;
    return [
      {
        type: 'Column',
        dataSource: pts,
        xName: 'cause',
        yName: 'count',
        name: 'ความถี่ที่เกิด (ครั้ง)',
        fill: '#6366f1',
        cornerRadius: { topLeft: 4, topRight: 4 },
      },
      {
        type: 'Line',
        yAxisName: 'cumPctAxis',
        dataSource: pts,
        xName: 'cause',
        yName: 'cumPct',
        name: 'เปอร์เซ็นต์สะสม (%)',
        width: 2.5,
        fill: '#f97316',
        marker: { visible: true, width: 7, height: 7, fill: '#f97316' },
      },
    ];
  });

  protected readonly paretoChartOptions: SfChartOptions = {
    height: '260px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'pareto-reopen-causes',
    axes: [this.paretoCumAxis],
    legend: { visible: true, position: 'Top' },
    tooltip: { enable: true },
  };

  /**
   * Pareto click → the reopened / escaped tickets behind it (same cause key as paretoReport).
   * Bar = one cause; cumulative-% point = every cause up to and including that one.
   */
  protected onParetoPointClick(args: ChartPointArgs): void {
    const points = this.paretoReport().points;
    const idx = chartPointIndex(args);
    const point = points[idx];
    if (!point) return;
    const cumulative = chartSeriesIndex(args) === 1;
    const causes = new Set((cumulative ? points.slice(0, idx + 1) : [point]).map((p) => p.cause));
    const ids = new Set(
      this.allReopenEscapes()
        .filter((item) => causes.has(item.bugCause?.trim() || 'ไม่ระบุสาเหตุ'))
        .map((item) => item.ticketId),
    );
    const tickets = this.closedSource.tickets().filter((t) => ids.has(t.id));
    if (cumulative) {
      this.chartDrill.openTickets(`ใบงานตีกลับ ${causes.size} สาเหตุแรก (สะสม ${point.cumPct}%)`, tickets, {
        note: `รวม ${point.cumCount} ครั้ง`,
      });
      return;
    }
    this.chartDrill.openTickets(`ใบงานตีกลับ สาเหตุ“${point.cause}”`, tickets, {
      note: `รวม ${point.count} ครั้ง`,
    });
  }

  protected async setReadiness(ticketId: string, stars: number): Promise<void> {
    const ticket = this.scorecard.tickets().find((item) => item.id === ticketId);
    if (!ticket) {
      this.notice.error(`ไม่พบใบงาน ${ticketId}`);
      return;
    }
    if (ticket.qaReadinessStars === stars) return;
    const ok = await this.scorecard.setQaReadiness(ticketId, stars);
    if (ok) {
      this.notice.success(`บันทึกความพร้อมส่งมอบ ${stars} จาก 5 ดาวบนใบ ${ticketId}`);
    }
  }

  protected askRejectToDev(ticketId: string, devName: string, dialog: { open(): void }): void {
    if (!this.canReview()) return;
    const ticket = this.scorecard.tickets().find((item) => item.id === ticketId);
    if (!ticket) {
      this.notice.error(`ไม่พบใบงาน ${ticketId}`);
      return;
    }
    const onMyProject = statusFollowsMyProject(ticket);
    if (onMyProject && !openprojectWriteback()) {
      this.notice.warning(moveOnMyProjectMessage(ticketId));
      return;
    }
    this.pendingReject.set({ ticketId, devName, onMyProject });
    dialog.open();
  }

  protected confirmRejectToDev(): void {
    const p = this.pendingReject();
    this.pendingReject.set(null);
    if (p) void this.rejectToDev(p.ticketId, p.devName);
  }

  private async rejectToDev(ticketId: string, devName: string): Promise<void> {
    const ticket = this.scorecard.tickets().find((item) => item.id === ticketId);
    if (!ticket) {
      this.notice.error(`ไม่พบใบงาน ${ticketId}`);
      return;
    }
    const updated = {
      ...ticket,
      workflowStatus: 'Reopened' as const,
      closed: false,
      closedOn: null,
      reopenCount: (ticket.reopenCount ?? 0) + 1,
      note: `${ticket.note ? ticket.note + ' · ' : ''}ตีกลับจาก QA ไปยัง ${devName}`,
    };
    if (!(await this.scorecard.saveTicket(updated))) return;
    this.notice.warning(`ส่งการ์ด ${ticketId} ตีกลับไปยัง ${devName} เนื่องจากหลักฐานส่งมอบไม่ครบ`);
  }
}
