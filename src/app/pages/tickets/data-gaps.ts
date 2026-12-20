import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { ChartDrillService } from '../../core/chart-drill.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  DATA_GAP_LABELS,
  DataGapCode,
  DataGapSeverity,
  summarizeDataGaps,
} from '../../../../shared/domain/data-gaps';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';

type ViewId = 'gaps' | 'scored' | 'unscored' | 'all';

interface GapGridRow {
  ticketId: string;
  title: string;
  status: string;
  assignee: string;
  assigneeId: string;
  scoreLabel: string;
  score: number | null;
  gapCount: number;
  gapCodes: DataGapCode[];
  gapLabels: { label: string; severity: DataGapSeverity }[];
  gapText: string;
  detail: string;
  worst: DataGapSeverity | 'ok';
  worstLabel: string;
  firstDueOn: string;
  receiptDate: string;
  estimateMd: number;
  actualMd: number;
  closedOn: string;
}

const SEVERITY_LABEL: Record<DataGapSeverity | 'ok', string> = {
  high: 'ต้องแก้',
  medium: 'ควรตรวจ',
  low: 'เสริม',
  ok: 'ครบ',
};

/**
 * ตรวจข้อมูลใบงาน: lists tickets whose score inputs were never filled in (estimate, spent time,
 * dates, MR, bug cause) and tickets that have no score yet, so people can check them after the
 * fact and fix the data on myProject.
 */
@Component({
  selector: 'app-data-gaps',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    FilterChipsComponent,
    StatusBadgeComponent,
    SfGridComponent,
    SfMessageComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './data-gaps.html',
})
export class DataGapsPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);

  /** Members always see their own tickets; others start on their own and can widen to the filter scope. */
  protected readonly isMember = computed(() => effectiveRole() === 'member');
  protected readonly peopleScope = signal<'mine' | 'scope'>(effectiveRole() === 'member' ? 'mine' : 'scope');
  protected readonly isMine = computed(() => this.isMember() || this.peopleScope() === 'mine');
  protected readonly peopleOptions: FilterChipOption[] = [
    { id: 'mine', label: 'เฉพาะฉัน' },
    { id: 'scope', label: 'ทุกคนในตัวกรอง', hint: 'ทุกคนตามทีม/สาย/โปรเจกต์ที่เลือกในแถบตัวกรองด้านบน' },
  ];
  protected setPeopleScope(id: string): void {
    this.peopleScope.set(id === 'scope' ? 'scope' : 'mine');
  }

  protected readonly activePersonId = computed(() => currentSession()?.person.id ?? currentViewer().id);

  protected readonly view = signal<ViewId>('gaps');
  protected readonly gapFilter = signal<DataGapCode | 'ALL'>('ALL');
  protected readonly query = signal('');

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    const view = q.get('view');
    if (view === 'scored' || view === 'unscored' || view === 'all') this.view.set(view);
    if (q.get('people') === 'scope') this.peopleScope.set('scope');
    this.query.set(q.get('q') ?? '');
  }

  private readonly scopedTickets = computed(() => {
    const scope = { ...this.workspace.scope(), statusScope: 'all' as const };
    const tickets = filterTicketsByWorkspace(
      this.scorecard.tickets(),
      this.scorecard.people(),
      scope,
      this.workspace.activeCycle(),
    );
    if (!this.isMine()) return tickets;
    const me = this.activePersonId();
    return tickets.filter((t) => t.assigneeId === me || t.programmerId === me);
  });

  protected readonly summary = computed(() => summarizeDataGaps(this.scopedTickets()));

  /** KPI card → the tickets it counts (same rules as `summarizeDataGaps`). */
  protected openGapCard(kind: 'withGaps' | 'scoredWithGaps' | 'unscored' | 'noActual'): void {
    const rows = this.summary().rows;
    const pick = (title: string, keep: (row: (typeof rows)[number]) => boolean, emptyText: string) =>
      this.chartDrill.openTickets(title, rows.filter(keep).map((row) => row.ticket), { emptyText });
    if (kind === 'withGaps') {
      pick('ใบที่ข้อมูลไม่ครบ', (r) => r.worst === 'high' || r.worst === 'medium', 'ไม่มีใบที่ข้อมูลไม่ครบ');
    } else if (kind === 'scoredWithGaps') {
      pick('ใบที่ได้คะแนนแล้วแต่ขาดข้อมูล', (r) => r.worst === 'high' && !!r.ticket.closed, 'ไม่มีใบที่ได้คะแนนแต่ขาดข้อมูล');
    } else if (kind === 'unscored') {
      pick('ใบที่ยังไม่มีคะแนน (ยังเปิด)', (r) => !r.ticket.closed, 'ไม่มีใบที่ยังเปิด');
    } else {
      pick('ใบที่ไม่ได้ลงเวลาใช้จริง', (r) => r.gaps.some((g) => g.code === 'no-actual'), 'ทุกใบลงเวลาใช้จริงแล้ว');
    }
  }

  private readonly allRows = computed<GapGridRow[]>(() => {
    const rows = this.summary().rows;
    const scored = new Map(this.scorecard.mapTicketsToRows(rows.map((r) => r.ticket)).map((r) => [r.id, r]));
    return rows.map(({ ticket, gaps, worst }) => {
      const scoreRow = scored.get(ticket.id);
      const score = ticket.closed ? (scoreRow?.score ?? null) : null;
      return {
        ticketId: ticket.id,
        title: ticket.title || ticket.module,
        status: ticket.workflowStatus ?? (ticket.closed ? 'Done' : 'In Progress'),
        assignee: scoreRow?.assignee ?? ticket.assigneeId,
        assigneeId: ticket.assigneeId,
        score,
        scoreLabel: ticket.closed ? (score == null ? '—' : String(score)) : 'ยังไม่คิด',
        gapCount: gaps.length,
        gapCodes: gaps.map((g) => g.code),
        gapLabels: gaps.map((g) => ({ label: g.label, severity: g.severity })),
        gapText: gaps.map((g) => g.label).join(' · ') || 'ครบ',
        detail: gaps.map((g) => g.detail).join(' · '),
        worst: worst ?? 'ok',
        worstLabel: SEVERITY_LABEL[worst ?? 'ok'],
        firstDueOn: String(ticket.firstDueOn ?? '').slice(0, 10),
        receiptDate: String(ticket.receiptDate ?? '').slice(0, 10),
        estimateMd: ticket.estimateMd,
        actualMd: ticket.actualMd,
        closedOn: String(ticket.closedOn ?? '').slice(0, 10),
      };
    });
  });

  private matchesView(row: GapGridRow, view: ViewId): boolean {
    if (view === 'gaps') return row.worst === 'high' || row.worst === 'medium';
    if (view === 'scored') return row.score != null && row.worst === 'high';
    if (view === 'unscored') return row.scoreLabel === 'ยังไม่คิด';
    return true;
  }

  private readonly searchedRows = computed(() => {
    const terms = this.query()
      .toLowerCase()
      .split(/[\s,]+/)
      .map((t) => t.replace(/^op-?/, ''))
      .filter(Boolean);
    const rows = this.allRows();
    if (!terms.length) return rows;
    return rows.filter((r) => {
      const hay = `${r.ticketId} ${r.title}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
  });

  protected readonly viewOptions = computed<FilterChipOption[]>(() => {
    const rows = this.searchedRows();
    const count = (v: ViewId) => rows.filter((r) => this.matchesView(r, v)).length;
    return [
      {
        id: 'gaps',
        label: 'ข้อมูลไม่ครบ',
        count: count('gaps'),
        hint: 'ใบที่มีประเด็นระดับ ต้องแก้ หรือ ควรตรวจ — ใบที่ขาดแค่ลิงก์ MR ดูได้ใน “ทั้งหมด”',
      },
      {
        id: 'scored',
        label: 'ได้คะแนนแล้วแต่ขาดข้อมูล',
        count: count('scored'),
        hint: 'ใบที่ปิดแล้วและมีคะแนน แต่ยังขาดข้อมูลสำคัญ — คะแนนอาจไม่ตรงกับงานจริง',
      },
      { id: 'unscored', label: 'ยังไม่มีคะแนน', count: count('unscored'), hint: 'ใบที่ยังเปิด คะแนนคิดเมื่อปิดใบงาน' },
      { id: 'all', label: 'ทั้งหมด', count: rows.length },
    ];
  });
  protected setView(id: string): void {
    if (id === 'gaps' || id === 'scored' || id === 'unscored' || id === 'all') this.view.set(id);
  }

  private readonly viewRows = computed(() => this.searchedRows().filter((r) => this.matchesView(r, this.view())));

  protected readonly gapOptions = computed<FilterChipOption[]>(() => {
    const rows = this.viewRows();
    const options: FilterChipOption[] = [{ id: 'ALL', label: 'ทุกประเด็น', count: rows.length }];
    for (const code of Object.keys(DATA_GAP_LABELS) as DataGapCode[]) {
      const n = rows.filter((r) => r.gapCodes.includes(code)).length;
      if (n > 0) options.push({ id: code, label: DATA_GAP_LABELS[code], count: n });
    }
    return options;
  });
  protected setGapFilter(id: string): void {
    this.gapFilter.set(id in DATA_GAP_LABELS ? (id as DataGapCode) : 'ALL');
  }

  protected readonly rows = computed(() => {
    const code = this.gapFilter();
    const rows = this.viewRows();
    return code === 'ALL' ? rows : rows.filter((r) => r.gapCodes.includes(code));
  });

  protected readonly severityTone: Record<string, BadgeTone> = {
    high: 'danger',
    medium: 'warning',
    low: 'info',
    ok: 'success',
  };

  protected readonly columns = computed<SfGridColumn[]>(() => [
    { field: 'ticketId', headerText: 'รหัส', width: 92 },
    { field: 'title', headerText: 'ชื่องาน', width: 175, cellType: 'title-sub' },
    { field: 'status', headerText: 'สถานะ', width: 102 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 132, visible: !this.isMine() },
    { field: 'scoreLabel', headerText: 'คะแนน', width: 70, textAlign: 'Right' },
    { field: 'worst', headerText: 'ระดับ', width: 82 },
    { field: 'gapText', headerText: 'ข้อมูลที่ต้องกรอก / ตรวจ', width: 210 },
    { field: 'detail', headerText: 'ผลต่อคะแนน', width: 320, visible: false },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 72, textAlign: 'Right', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 68, textAlign: 'Right', format: 'N2' },
    { field: 'receiptDate', headerText: 'วันรับเรื่อง', width: 100, visible: false, cellType: 'date' },
    { field: 'firstDueOn', headerText: 'ส่งครั้งแรก', width: 96, cellType: 'date' },
    { field: 'closedOn', headerText: 'วันที่ปิด', width: 96, cellType: 'date' },
  ]);

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: this.isMine() ? 'my-data-gaps-grid-v3' : 'data-gaps-grid-v3',
      search: false,
      filtering: 'Excel',
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      autoFreezeDesktop: 1,
      exportFileName: this.isMine() ? 'my-ticket-data-gaps' : 'ticket-data-gaps',
      sortSettings: { columns: [{ field: 'closedOn', direction: 'Descending' }] },
    }),
  );

  protected openTicket(id: string): void {
    if (id) this.ticketDetail.open(id);
  }

  protected async reload(): Promise<void> {
    this.notice.info('กำลังโหลดข้อมูลล่าสุดจากเซิร์ฟเวอร์...');
    const ok = await this.scorecard.reloadFromApi();
    if (ok) this.notice.success('โหลดข้อมูลล่าสุดแล้ว — ใบที่แก้บน myProject จะหายจากรายการหลังซิงก์รอบถัดไป');
    else this.notice.error('โหลดข้อมูลล่าสุดไม่สำเร็จ — รายการด้านล่างยังเป็นชุดเดิม');
  }
}
