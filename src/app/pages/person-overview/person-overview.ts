import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { workflowStatusLabel } from '../../../../shared/domain/project-work';
import type { DeliveryTimelineTone } from '../../core/delivery-timeline';
import { TicketDetailService } from '../../core/ticket-detail.service';
import {
  AssigneeButtonComponent,
  FilterChipsComponent,
  LoadingSkeletonComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTimelineComponent } from '../../shared/sf/sf-timeline/sf-timeline';
import type { DeliveryCheckItem, PersonOverview } from './person-overview.state';

interface ActivityEventItem {
  id: string;
  ticketId: string;
  timeLabel: string;
  title: string;
  sublabel: string;
  tone: 'emerald' | 'violet' | 'info' | 'danger' | 'primary';
  iconCss: string;
}

/** What to do now, where the work stands and what happened last, for one person. */
@Component({
  selector: 'app-person-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    FilterChipsComponent,
    LoadingSkeletonComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfMessageComponent,
    SfTimelineComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './person-overview.html',
  styleUrl: './person-overview.scss',
})
export class PersonOverviewComponent {
  private readonly ticketDetail = inject(TicketDetailService);

  readonly overview = input.required<PersonOverview>();
  /** «ประวัติทั้งหมด»: the page opens its own list of closed tickets. */
  readonly historyClick = output<void>();

  protected readonly revealedAgendaId = signal<string | null>(null);

  /** The work list of this person. */
  protected readonly listParams = computed(() => {
    const o = this.overview();
    return o.mine ? { people: 'mine' } : { focus: o.personId() };
  });

  private readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly sparkXAxis = {
    valueType: 'Category' as const,
    visible: false,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly sparkYAxis = {
    minimum: 0,
    maximum: 100,
    visible: false,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly sparkChartOptions: SfChartOptions = {
    height: '88px',
    legend: { visible: false },
    tooltip: {
      enable: true,
      shared: true,
      enableMarker: true,
      header: '${point.x}',
      format: '${series.name}: <b>${point.y}</b>',
    },
    enableAnimation: true,
    margin: { top: 6, right: 8, bottom: 4, left: 4 },
    motion: false,
  };
  protected readonly spark = computed(() => {
    const trend = this.overview().view().trend;
    const points = [
      ...trend.map((row) => ({ x: row.month, y: row.index })),
      { x: 'ปัจจุบัน', y: this.overview().view().index },
    ];
    const series: SfChartSeriesConfig[] = [
      {
        type: 'SplineArea',
        dataSource: points,
        xName: 'x',
        yName: 'y',
        name: 'ดัชนี',
        fill: '#7c3aed',
        opacity: 0.35,
        width: 2.5,

        // Markers give every month a clickable point (opens the drill list).
        marker: { visible: true, width: 7, height: 7, fill: '#7c3aed', border: { width: 0 } },
      },
      {
        type: 'Line',
        dataSource: points.map((point) => ({ x: point.x, y: 75 })),
        xName: 'x',
        yName: 'y',
        name: 'เป้า 75',
        fill: '#f59e0b',
        width: 1.5,
        dashArray: '4,4',
      },
    ];
    return { series, count: points.length };
  });

  protected readonly donutOptions = computed<SfDonutChartOptions>(() => ({
    height: '188px',
    innerRadius: '69%',
    radius: '92%',
    centerLabel: this.overview().view().indexLabel,
    centerSubLabel: 'ดัชนีคะแนน',
    palettes: this.overview().donutData().map((d) => d.color),
    legend: { visible: false },
    enableSmartLabels: false,
    tooltip: { enable: true, format: '${point.x}: <b>${point.y} ใบ</b>' },
    motion: 'none',
  }));

  /** Activity Timeline (5 เหตุการณ์ล่าสุดจากใบงานจริงของคนนี้) */
  protected readonly activityFeed = computed<ActivityEventItem[]>(() => {
    const items: ActivityEventItem[] = [];

    for (const risk of this.overview().risks().slice(0, 2)) {
      items.push({
        id: `risk-${risk.ticketId}`,
        ticketId: risk.ticketId,
        timeLabel: `เสี่ยง ${risk.riskScore}`,
        title: `${risk.ticketId} · ${risk.title}`,
        sublabel: risk.reasons[0] || `สถานะ ${risk.status} · เฝ้าระวังส่งมอบ`,
        tone: 'danger',
        iconCss: 'e-icons e-warning',
      });
    }

    for (const agenda of this.overview().dueAgenda().slice(0, 2)) {
      if (items.some((x) => x.ticketId === agenda.id)) continue;
      items.push({
        id: `open-${agenda.id}`,
        ticketId: agenda.id,
        timeLabel: agenda.dueKey ? agenda.dueKey.slice(5) : 'เปิดอยู่',
        title: `${agenda.id} · ${agenda.title}`,
        sublabel: `${workflowStatusLabel(agenda.status)} · ถัดไป: ${agenda.nextAction}`,
        tone: agenda.priorityLevel === 'medium' ? 'info' : 'violet',
        iconCss: agenda.priorityLevel === 'medium' ? 'e-icons e-check-box' : 'e-icons e-clock',
      });
    }

    for (const closed of this.overview().recentClosedWork().slice(0, 3)) {
      if (items.length >= 5) break;
      items.push({
        id: `closed-${closed.id}`,
        ticketId: closed.id,
        timeLabel: closed.score != null ? `ได้ ${Math.round(closed.score)} คะแนน` : 'ปิดงานแล้ว',
        title: `ปิดงาน ${closed.id} · ${closed.title}`,
        sublabel: `ใช้ ${closed.actualMd} / Est ${closed.estimateMd} MD · รีวิว ${closed.reviewRounds} รอบ`,
        tone: 'emerald',
        iconCss: 'e-icons e-check',
      });
    }

    return items.slice(0, 5);
  });

  protected activityTone(tone: ActivityEventItem['tone']): DeliveryTimelineTone {
    if (tone === 'emerald') return 'done';
    if (tone === 'danger') return 'warning';
    if (tone === 'violet' || tone === 'primary') return 'current';
    return 'info';
  }

  protected readonly activityTimelineItems = computed(() =>
    this.activityFeed().map((ev) => {
      const tone = this.activityTone(ev.tone);
      return {
        content: ev.title,
        oppositeContent: ev.timeLabel,
        dotCss: ev.iconCss,
        cssClass: `delivery-timeline__item is-${tone}`,
      };
    }),
  );

  protected openTicket(id: string, event?: Event): void {
    event?.stopPropagation();
    if (id) this.ticketDetail.open(id);
  }

  protected toggleAgendaChecklist(id: string, event: Event): void {
    event.stopPropagation();
    this.revealedAgendaId.update((cur) => (cur === id ? null : id));
  }

  protected checklistProgress(item: { checklist: DeliveryCheckItem[] }): string {
    const done = item.checklist.filter((check) => check.done).length;
    return `${done}/${item.checklist.length}`;
  }
}
