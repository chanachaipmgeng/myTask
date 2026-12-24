import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { IDataOptions } from '@syncfusion/ej2-angular-pivotview';
import type { RowDataBoundEventArgs } from '@syncfusion/ej2-angular-grids';
import { KpiPeriodType } from '../../../../shared/domain/kpi-snapshot';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { trackWeights } from '../../core/admin-settings';
import { indexTicketsByPerson, scorePersonIndexed } from '../../core/scoring';
import { teamLabelForId } from '../../../../shared/domain/op-team-staging';
import {
  FrozenCompareKey,
  FrozenPivotFact,
  FrozenScoreRow,
  FrozenTeamTotal,
  compareFrozenRounds,
  frozenClosedCount,
  frozenPeriodId,
  frozenPivotFacts,
  frozenPivotFactsOfKind,
  frozenScopeSummary,
  orgFrozenOverview,
  parseFrozenPeriodId,
  previousFrozenPeriod,
  teamFrozenSummaries,
} from '../../../../shared/domain/report-views';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { ApiClient, KpiSnapshotPeriodDto, KpiSnapshotRowDto } from '../../core/api-client';
import { Track } from '../../core/models';
import { canOpen } from '../../core/route-access';
import { ScorecardService } from '../../core/scorecard.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { ShellNotice } from '../../core/shell-notice';
import { PersonScore, formatMd, formatPercent } from '../../core/scoring';
import {
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  LoadingSkeletonComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
} from '../../shared/ui';

type SnapshotLike = {
  personId: string;
  nickname: string;
  track: string;
  score: PersonScore;
};

const COMPARE_LABEL: Record<FrozenCompareKey, string> = {
  headcount: 'จำนวนคน',
  closedCount: 'ใบที่ปิด',
  closedMd: 'MD ที่ปิด',
  meanDevelopmentIndex: 'ดัชนีเฉลี่ย',
  meanPlanIndexPct: 'แผนเฉลี่ย (%)',
  meanQuality: 'คุณภาพเฉลี่ย',
};

import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfPivotTableComponent, type SfPivotTableOptions } from '../../shared/sf/sf-pivot-table/sf-pivot-table';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';

@Component({
  selector: 'app-reports',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    SfButtonComponent,
    SfMessageComponent,
    SfPivotTableComponent,
    SfGridComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    LoadingSkeletonComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
  ],
  templateUrl: './reports.html',
  styleUrl: './reports.scss',
})
export class ReportsPage {
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly api = inject(ApiClient, { optional: true });
  private readonly notice = inject(ShellNotice);
  private readonly cache = new Map<string, SnapshotLike[]>();
  private pullGen = 0;

  protected readonly canLock = computed(() => canOpen('/admin/snapshot-check'));
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  protected readonly pageLoading = signal(true);
  protected readonly rowsLoading = signal(false);
  protected readonly error = signal('');
  protected readonly offline = signal(false);
  protected readonly periods = signal<KpiSnapshotPeriodDto[]>([]);
  protected readonly periodId = signal('');
  protected readonly compareId = signal('');
  /** ทีมมาจากแถบตัวกรองกลาง — ทีมที่ไม่มีในรอบที่ล็อกนับเป็น「ทุกทีม」 */
  protected readonly teamId = computed(() => {
    const ws = this.workspace.teamId();
    return ws && this.teamOptions().some((option) => option.id === ws) ? ws : 'all';
  });
  protected readonly currentRows = signal<FrozenScoreRow[]>([]);
  protected readonly compareRows = signal<FrozenScoreRow[]>([]);
  protected readonly lockedPivotFacts = signal<FrozenPivotFact[]>([]);
  protected readonly pivotLoading = signal(false);
  private readonly ready = signal(false);
  private loadedKey = '';
  private pivotLoadedType = '';
  private pivotGen = 0;

  protected readonly isLivePreview = computed(() => !this.pageLoading() && this.periods().length === 0);

  protected readonly livePreviewRows = computed<FrozenScoreRow[]>(() => {
    if (!this.isLivePreview()) return [];
    const people = this.workspace.applyToPeople(this.scorecard.people());
    const teams = this.scorecard.teams();
    const index = indexTicketsByPerson(this.closedSource.tickets());
    const weights = trackWeights();
    const leaves = this.scorecard.leaves();
    return people.map((person) => {
      const teamId = resolvePersonTeamId(person, person.track);
      return {
        personId: person.id,
        nickname: person.nickname,
        teamId,
        teamName: teamLabelForId(teamId, teams),
        score: scorePersonIndexed(person, index, weights, { leaves }),
      };
    });
  });

  protected readonly activeRows = computed(() =>
    this.isLivePreview() ? this.livePreviewRows() : this.currentRows(),
  );

  protected readonly sourceNote = computed(() =>
    this.isLivePreview()
      ? 'ตัวอย่างรายงานสดจากข้อมูลปีนี้ (ยังไม่ได้ล็อกคะแนน)'
      : this.offline()
        ? 'ชุดตัวอย่างที่ล็อกคะแนนไว้แล้ว เพราะไม่ได้ต่อเซิร์ฟเวอร์'
        : 'อ่านจากคะแนนที่ล็อกไว้',
  );

  protected readonly periodBadge = computed(() => {
    if (this.isLivePreview()) return 'ตัวอย่างสด · ยังไม่ล็อกคะแนน';
    const current = this.periodLabel(this.periodId());
    const compare = this.compareId() ? this.periodLabel(this.compareId()) : 'ไม่มีรอบเทียบ';
    return current ? `${current} · เทียบ ${compare}` : this.periods().length === 0 ? 'ยังไม่มีรอบที่ล็อกคะแนน' : 'ยังไม่เลือกรอบ';
  });

  protected readonly teamOptions = computed<FilterChipOption[]>(() => {
    const teams = teamFrozenSummaries(this.activeRows());
    return [
      { id: 'all', label: 'ทุกทีม', count: this.activeRows().length },
      ...teams.map((team) => ({ id: team.teamId, label: team.teamName, count: team.headcount })),
    ];
  });

  protected readonly periodOptions = computed<FilterChipOption[]>(() =>
    this.periods().map((period) => ({
      id: frozenPeriodId(period),
      label: this.periodText(period.periodType, period.periodKey),
      count: period.rowCount || null,
    })),
  );

  protected readonly compareOptions = computed<FilterChipOption[]>(() => {
    const current = parseFrozenPeriodId(this.periodId());
    return this.periods()
      .filter(
        (period) =>
          frozenPeriodId(period) !== this.periodId() &&
          (!current || period.periodType === current.periodType),
      )
      .map((period) => ({
        id: frozenPeriodId(period),
        label: this.periodText(period.periodType, period.periodKey),
        count: period.rowCount || null,
      }));
  });

  protected readonly scopeSummary = computed(() => this.summaryFor(this.activeRows(), this.teamId()));

  protected readonly orgSummary = computed(() => orgFrozenOverview(this.activeRows()));

  protected readonly teamTable = computed(() => {
    const teams = teamFrozenSummaries(this.activeRows());
    const teamId = this.teamId();
    return teamId === 'all' ? teams : teams.filter((team) => team.teamId === teamId);
  });
  protected readonly teamGridColumns: SfGridColumn[] = [
    { field: 'teamName', headerText: 'ทีม', width: 180 },
    { field: 'headcount', headerText: 'คน', width: 90, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'closedCount', headerText: 'ใบปิด', width: 100, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'closedMd', headerText: 'MD ปิด', width: 110, textAlign: 'Right' },
    { field: 'plannedMd', headerText: 'MD แผน', width: 110, textAlign: 'Right' },
    { field: 'meanDevelopmentIndex', headerText: 'ดัชนีเฉลี่ย', width: 120, textAlign: 'Right' },
    { field: 'meanPlanIndexPct', headerText: 'แผน %', width: 110, textAlign: 'Right' },
    { field: 'meanQuality', headerText: 'คุณภาพ', width: 110, textAlign: 'Right' },
  ];
  protected readonly teamGridOptions: SfGridOptions = listGridOptions({
    id: 'reports-team-score-grid',
    excelExport: true,
    csvExport: true,
    exportFileName: 'reports-team-scores',
  });

  protected readonly compareDeltas = computed(() => {
    const current = this.scopeSummary();
    if (!this.compareId()) return compareFrozenRounds(current, null);
    return compareFrozenRounds(this.scopeSummary(), this.summaryFor(this.compareRows(), this.teamId()));
  });

  protected readonly scopeIndexText = computed(() => this.formatIndex(this.scopeSummary().meanDevelopmentIndex));
  protected readonly orgClosedText = computed(() => String(this.orgSummary().closedCount));
  protected readonly compareClosedDeltaText = computed(() => {
    const row = this.compareDeltas().find((item) => item.key === 'closedCount');
    return row ? this.formatDelta(row.delta, 0) : '—';
  });

  protected readonly pivotPeriodType = computed<KpiPeriodType>(() => {
    if (this.isLivePreview()) return 'month';
    return parseFrozenPeriodId(this.periodId())?.periodType ?? 'month';
  });

  protected readonly pivotFacts = computed<FrozenPivotFact[]>(() => {
    const teamId = this.teamId();
    const source = this.isLivePreview()
      ? frozenPivotFacts(this.livePreviewRows(), 'month', 'draft', 'ร่าง · ข้อมูลสด')
      : frozenPivotFactsOfKind(this.lockedPivotFacts(), this.pivotPeriodType());
    return teamId === 'all' ? source : source.filter((fact) => fact.teamId === teamId);
  });

  protected readonly pivotSettings = computed<IDataOptions>(() => ({
    dataSource: this.pivotFacts().map((fact) => ({ ...fact })),
    expandAll: true,
    rows: [{ name: 'teamName', caption: 'ทีม' }],
    columns: [{ name: 'periodLabel', caption: 'รอบ' }],
    values: [
      { name: 'closedMd', caption: 'MD ที่ปิด', type: 'Sum' },
      { name: 'closedCount', caption: 'ใบที่ปิด', type: 'Sum' },
      { name: 'developmentIndex', caption: 'ดัชนีเฉลี่ย', type: 'Avg' },
    ],
    formatSettings: [
      { name: 'closedMd', format: 'N2' },
      { name: 'closedCount', format: 'N0' },
      { name: 'developmentIndex', format: 'N1' },
    ],
    sortSettings: [{ name: 'periodLabel', order: 'Ascending' }],
    showGrandTotals: true,
    showRowGrandTotals: true,
    showColumnGrandTotals: true,
  }));

  protected readonly pivotOptions: SfPivotTableOptions = {
    height: 'auto',
    width: '100%',
    motion: 'none',
    showFieldList: false,
    showGroupingBar: false,
    allowCalculatedField: false,
    allowConditionalFormatting: false,
    allowDrillThrough: false,
    view: 'Table',
  };

  private readonly reload = effect(() => {
    const periodId = this.periodId();
    const compareId = this.compareId();
    if (!this.ready()) return;
    const key = `${periodId}::${compareId}`;
    untracked(() => {
      if (!periodId || this.loadedKey === key) return;
      void this.pull(periodId, compareId, key);
    });
  });

  private readonly reloadPivot = effect(() => {
    if (!this.ready() || this.isLivePreview()) return;
    const periodType = this.pivotPeriodType();
    untracked(() => {
      if (this.pivotLoadedType === periodType) return;
      void this.pullPivot(periodType);
    });
  });

  constructor() {
    void this.bootstrap();
  }

  protected setPeriod(id: string): void {
    if (!id || id === this.periodId()) return;
    this.periodId.set(id);
    if (this.compareId() === id) {
      const current = parseFrozenPeriodId(id);
      const prev = current ? previousFrozenPeriod(this.periods(), current) : null;
      this.compareId.set(prev ? frozenPeriodId(prev) : '');
    }
  }

  protected setCompare(id: string): void {
    if (!id || id === this.periodId()) return;
    this.compareId.set(id);
  }

  protected periodLabel(id: string): string {
    const parsed = parseFrozenPeriodId(id);
    return parsed ? this.periodText(parsed.periodType, parsed.periodKey) : '';
  }

  protected deltaLabel(key: FrozenCompareKey): string {
    return COMPARE_LABEL[key];
  }

  protected formatMeasure(key: FrozenCompareKey, value: number | null): string {
    if (value == null) return '—';
    if (key === 'headcount' || key === 'closedCount') return String(value);
    if (key === 'closedMd') return formatMd(value);
    return formatPercent(value, 1);
  }

  protected formatDelta(value: number | null, digits: number): string {
    if (value == null) return '—';
    const text = value.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return value > 0 ? `+${text}` : text;
  }

  protected deltaDigits(key: FrozenCompareKey): number {
    if (key === 'headcount' || key === 'closedCount') return 0;
    if (key === 'closedMd') return 2;
    return 1;
  }

  protected trend(key: FrozenCompareKey): { value: string; direction: 'up' | 'down' | 'flat' } {
    const row = this.compareDeltas().find((item) => item.key === key);
    if (!row || row.delta == null || row.delta === 0) {
      return { value: row?.delta === 0 ? '0' : '', direction: 'flat' };
    }
    return {
      value: this.formatDelta(row.delta, this.deltaDigits(key)),
      direction: row.delta > 0 ? 'up' : 'down',
    };
  }

  protected formatIndex(value: number | null): string {
    return value == null ? '—' : formatPercent(value, 1);
  }

  protected formatMdValue(value: number): string {
    return formatMd(value);
  }

  protected onTeamRowBound(args: RowDataBoundEventArgs): void {
    const row = args.data as FrozenTeamTotal | undefined;
    if (row?.teamId && row.teamId === this.teamId()) args.row?.classList.add('reports-team-selected');
  }

  /** Copy the team table (same columns and values as on screen) as CSV, ready to paste into Excel/Sheets. */
  protected async copyTeamTableCsv(): Promise<void> {
    const cell = (value: string | number): string => {
      const text = String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const header = ['ทีม', 'คน', 'ใบปิด', 'MD ปิด', 'MD แผน', 'ดัชนีเฉลี่ย', 'แผน %', 'คุณภาพ'];
    const lines = [header.map(cell).join(',')];
    for (const team of this.teamTable()) {
      lines.push(
        [
          team.teamName,
          team.headcount,
          team.closedCount,
          this.formatMdValue(team.closedMd),
          this.formatMdValue(team.plannedMd),
          this.formatIndex(team.meanDevelopmentIndex),
          this.formatIndex(team.meanPlanIndexPct),
          this.formatIndex(team.meanQuality),
        ]
          .map(cell)
          .join(','),
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join('\r\n'));
      this.notice.success(`คัดลอกตาราง ${this.teamTable().length} ทีมเป็น CSV แล้ว`);
    } catch {
      this.notice.error('คัดลอกไม่สำเร็จ — เบราว์เซอร์ไม่อนุญาตให้เขียนคลิปบอร์ด');
    }
  }

  private async bootstrap(): Promise<void> {
    this.pageLoading.set(true);
    this.error.set('');
    try {
      const online = Boolean(this.api) && this.scorecard.usingApi();
      this.offline.set(!online);
      const periods = online ? (await this.api!.listKpiSnapshotPeriods()).periods : await this.offlinePeriods();
      const sorted = [...periods].sort((a, b) => {
        if (a.periodType !== b.periodType) return a.periodType === 'month' ? -1 : 1;
        return b.periodKey.localeCompare(a.periodKey);
      });
      this.periods.set(sorted);
      const chosen = await this.pickPeriod(sorted);
      if (chosen) {
        this.periodId.set(frozenPeriodId(chosen));
        const prev = previousFrozenPeriod(sorted, chosen);
        this.compareId.set(prev ? frozenPeriodId(prev) : '');
      }
      this.ready.set(true);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'โหลดรายการรอบไม่สำเร็จ');
    } finally {
      this.pageLoading.set(false);
    }
  }

  private async pickPeriod(periods: readonly KpiSnapshotPeriodDto[]): Promise<KpiSnapshotPeriodDto | null> {
    const months = periods.filter((period) => period.periodType === 'month');
    const order = months.length ? months : periods;
    for (const period of order) {
      const rows = await this.fetchRows(period.periodType, period.periodKey);
      if (frozenClosedCount(rows) > 0) return period;
    }
    return order[0] ?? null;
  }

  private async pull(periodId: string, compareId: string, key: string): Promise<void> {
    const current = parseFrozenPeriodId(periodId);
    if (!current) return;
    const gen = ++this.pullGen;
    this.rowsLoading.set(true);
    this.error.set('');
    try {
      const currentRaw = await this.fetchRows(current.periodType, current.periodKey);
      const compare = parseFrozenPeriodId(compareId);
      const compareRaw = compare ? await this.fetchRows(compare.periodType, compare.periodKey) : [];
      if (gen !== this.pullGen) return;
      this.currentRows.set(this.join(currentRaw));
      this.compareRows.set(this.join(compareRaw));
      this.loadedKey = key;
    } catch (err) {
      if (gen !== this.pullGen) return;
      this.currentRows.set([]);
      this.compareRows.set([]);
      this.error.set(err instanceof Error ? err.message : 'โหลดแถวที่ล็อกคะแนนไม่สำเร็จ');
    } finally {
      if (gen === this.pullGen) this.rowsLoading.set(false);
    }
  }

  private async pullPivot(periodType: KpiPeriodType): Promise<void> {
    const gen = ++this.pivotGen;
    this.pivotLoading.set(true);
    try {
      const periods = this.periods().filter((period) => period.periodType === periodType);
      const facts: FrozenPivotFact[] = [];
      for (const period of periods) {
        const raw = await this.fetchRows(period.periodType, period.periodKey);
        if (gen !== this.pivotGen) return;
        facts.push(
          ...frozenPivotFacts(
            this.join(raw),
            period.periodType,
            period.periodKey,
            this.periodText(period.periodType, period.periodKey),
          ),
        );
      }
      if (gen !== this.pivotGen) return;
      this.lockedPivotFacts.set(facts);
      this.pivotLoadedType = periodType;
    } catch (err) {
      if (gen !== this.pivotGen) return;
      this.lockedPivotFacts.set([]);
      this.error.set(err instanceof Error ? err.message : 'โหลดแถวที่ล็อกคะแนนไม่สำเร็จ');
    } finally {
      if (gen === this.pivotGen) this.pivotLoading.set(false);
    }
  }

  private async fetchRows(periodType: KpiPeriodType, periodKey: string): Promise<SnapshotLike[]> {
    const id = frozenPeriodId({ periodType, periodKey });
    const hit = this.cache.get(id);
    if (hit) return hit;
    let rows: SnapshotLike[];
    if (this.offline()) {
      const mod = await import('../../data/frozen-seed-snapshots');
      rows = mod.seedFrozenSnapshotRows(periodType, periodKey);
    } else {
      const result = await this.api!.listKpiSnapshots(periodType, periodKey);
      if (result.ok === false) {
        throw new Error(result.message || 'โหลดแถวที่ล็อกคะแนนไม่สำเร็จ');
      }
      rows = (result.rows ?? []) as KpiSnapshotRowDto[];
    }
    this.cache.set(id, rows);
    return rows;
  }

  private async offlinePeriods(): Promise<KpiSnapshotPeriodDto[]> {
    const mod = await import('../../data/frozen-seed-snapshots');
    return mod.SEED_FROZEN_PERIODS.map((period) => ({
      periodType: period.periodType,
      periodKey: period.periodKey,
      capturedAt: '',
      rowCount: mod.seedFrozenSnapshotRows(period.periodType, period.periodKey).length,
    }));
  }

  private join(rows: readonly SnapshotLike[]): FrozenScoreRow[] {
    const byId = new Map(this.scorecard.people().map((person) => [person.id, person]));
    const teams = this.scorecard.teams();
    const allowed = this.workspace.allowedTeams();
    const allow = allowed ? new Set(allowed) : null;
    const joined: FrozenScoreRow[] = [];
    for (const row of rows) {
      const person = byId.get(row.personId);
      const teamId = resolvePersonTeamId(person, row.track as Track);
      if (allow && !allow.has(teamId)) continue;
      joined.push({
        personId: row.personId,
        nickname: row.nickname,
        teamId,
        teamName: teamLabelForId(teamId, teams),
        score: row.score,
      });
    }
    return joined;
  }

  private summaryFor(rows: readonly FrozenScoreRow[], teamId: string): FrozenTeamTotal {
    const scoped = teamId === 'all' ? rows : rows.filter((row) => row.teamId === teamId);
    const name = teamId === 'all' ? 'ทุกทีม' : (scoped[0]?.teamName ?? 'ทีม');
    return frozenScopeSummary(scoped, teamId, name);
  }

  private periodText(periodType: KpiPeriodType, periodKey: string): string {
    return periodType === 'month' ? `เดือน ${periodKey}` : `ไตรมาส ${periodKey}`;
  }
}
