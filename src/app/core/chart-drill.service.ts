import { Injectable, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';
import type { Ticket } from '../../../shared/domain/models';
import { PROJECT_STAGE_COLUMNS } from '../../../shared/domain/project-work';
import { workflowStatusOf } from '../../../shared/domain/workflow';
import { ScorecardService } from './scorecard.service';

/** A link a drill row or the drawer footer can open. */
export interface ChartDrillLink {
  label?: string;
  commands: readonly unknown[];
  queryParams?: Record<string, string>;
}

/** One item behind a clicked chart point. */
export interface ChartDrillRow {
  key: string;
  title: string;
  /** Second line: who / status / date. */
  meta?: string;
  /** Right-hand figure, e.g. "2.5 MD". */
  value?: string;
  /** Opens the shared ticket drawer when set. */
  ticketId?: string;
  /** Assignee avatar on the row (ticket rows). `personName` alone also resolves via the roster. */
  personId?: string;
  personName?: string;
  /** Otherwise navigates here. */
  link?: ChartDrillLink;
}

export interface ChartDrillRequest {
  title: string;
  subtitle?: string;
  rows: readonly ChartDrillRow[];
  emptyText?: string;
  /** Footer button, e.g. "ดูทั้งหมดในรายการใบงาน". */
  more?: ChartDrillLink;
}

/** Syncfusion point-click args (Chart and AccumulationChart). */
export interface ChartPointArgs {
  pointIndex?: number;
  seriesIndex?: number;
  point?: { index?: number; x?: unknown; y?: unknown };
  series?: { name?: string; index?: number };
}

/** Index of the clicked point in its series' dataSource, or -1. */
export function chartPointIndex(args: ChartPointArgs | null | undefined): number {
  const idx = args?.pointIndex ?? args?.point?.index;
  return typeof idx === 'number' && idx >= 0 ? idx : -1;
}

/** Category / x label of the clicked point. */
export function chartPointX(args: ChartPointArgs | null | undefined): string {
  const x = args?.point?.x;
  if (x instanceof Date) return x.toISOString().slice(0, 10);
  return String(x ?? '').trim();
}

/** Index of the clicked series, or -1. */
export function chartSeriesIndex(args: ChartPointArgs | null | undefined): number {
  const idx = args?.seriesIndex ?? args?.series?.index;
  return typeof idx === 'number' && idx >= 0 ? idx : -1;
}

/**
 * Most rows a drill list holds (the drawer pages them 20 at a time); the rest go behind the
 * «more» link.
 */
export const CHART_DRILL_ROW_CAP = 1000;

/**
 * Shell-level «what is behind this chart point?» drawer.
 * Every chart in the app opens it the same way: click a slice, bar, point or cell →
 * a list of the tickets (or people, commits, …) it counts → a row opens the ticket drawer or page.
 */
@Injectable({ providedIn: 'root' })
export class ChartDrillService {
  private readonly scorecard = inject(ScorecardService);
  private readonly state = signal<ChartDrillRequest | null>(null);
  readonly current = this.state.asReadonly();

  constructor() {
    inject(Router)
      .events.pipe(filter((event): event is NavigationStart => event instanceof NavigationStart))
      .subscribe(() => this.close());
  }

  open(request: ChartDrillRequest): void {
    this.state.set(request);
  }

  close(): void {
    this.state.set(null);
  }

  /** Lists tickets (largest estimate first) with assignee, stage and estimate/actual MD. */
  openTickets(
    title: string,
    tickets: readonly Ticket[],
    opts: { note?: string; more?: ChartDrillLink; emptyText?: string } = {},
  ): void {
    const people = this.scorecard.peopleById();
    const sorted = [...tickets].sort(
      (a, b) => (Number(b.estimateMd) || 0) - (Number(a.estimateMd) || 0) || a.id.localeCompare(b.id),
    );
    const md = Math.round(sorted.reduce((sum, t) => sum + (Number(t.estimateMd) || 0), 0) * 100) / 100;
    const shown = sorted.slice(0, CHART_DRILL_ROW_CAP);
    const parts = [`${sorted.length.toLocaleString('th-TH')} ใบ`, `ประมาณการ ${md.toLocaleString('th-TH', { maximumFractionDigits: 1 })} MD`];
    if (shown.length < sorted.length) parts.push(`แสดง ${shown.length} ใบแรก`);
    if (opts.note) parts.push(opts.note);
    this.open({
      title,
      subtitle: parts.join(' · '),
      emptyText: opts.emptyText,
      more: opts.more,
      rows: shown.map((t) => {
        const status = workflowStatusOf(t);
        const stage = PROJECT_STAGE_COLUMNS.find((c) => c.status === status)?.label ?? status;
        const who = t.assigneeId ? people.get(t.assigneeId)?.nickname || t.assigneeId : 'ยังไม่มอบหมาย';
        return {
          key: t.id,
          ticketId: t.id,
          title: t.title || t.note || t.module || t.id,
          meta: `${who} · ${stage}`,
          personId: t.assigneeId || undefined,
          personName: t.assigneeId ? who : 'ยังไม่ระบุ',
          value: `ประมาณ ${Number(t.estimateMd) || 0} · จริง ${Number(t.actualMd) || 0} MD`,
        };
      }),
    });
  }
}
