import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { ThemeService } from '../../core/theme.service';
import {
  MotionGlowTone,
  MotionInput,
  MotionWrapperComponent,
} from '../motion/motion-wrapper';
import { BentoSpotlightDirective } from '../motion/bento-spotlight.directive';
import { SfSparklineComponent } from '../sf/sf-sparkline/sf-sparkline';
import { BadgeTone, badgeToneClass } from '../ui/badge';
import { CountUpDirective } from '../ui/count-up';

export type { BadgeTone as KpiBadgeTone } from '../ui/badge';
export type KpiAccent = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'teal' | 'violet' | 'coral';
/** `loading` and `failed` hide the number: a 0 on screen must mean a real 0. */
export type KpiState = 'ready' | 'loading' | 'failed';
export type KpiLayout = 'stack' | 'icon-start' | 'icon-end';
export type KpiTrendDirection = 'up' | 'down' | 'flat';
export type KpiSparklineType = 'Line' | 'Area' | 'Column' | 'WinLoss';
export type KpiSparklinePoint = { x: string | number; y: number };
export type KpiSparklineData = number[] | readonly KpiSparklinePoint[];

const ACCENT_SPARK: Record<KpiAccent, string> = {
  default: '#4c68e5',
  success: '#10b981',
  warning: '#f59e0b',
  danger: '#f43f5e',
  info: '#0ea5e9',
  teal: '#14b8a6',
  violet: '#8b5cf6',
  coral: '#f97316',
};

let nextKpiSparkUid = 1;

import { SfTooltipComponent } from '../sf/sf-tooltip/sf-tooltip';

@Component({
  selector: 'app-kpi-stat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfTooltipComponent, CountUpDirective, MotionWrapperComponent, BentoSpotlightDirective, SfSparklineComponent],
  templateUrl: './kpi-stat-card.html',
  styleUrl: './kpi-stat-card.scss',
})
export class KpiStatCardComponent {
  protected readonly theme = inject(ThemeService);
  private readonly uid = nextKpiSparkUid++;
  private cachedRawSpark: KpiSparklineData | null | undefined = undefined;
  private cachedSparkPoints: KpiSparklinePoint[] = [];

  @Input() title = '';
  @Input() value: string | number = '';
  @Input() hint = '';
  @Input() state: KpiState = 'ready';
  @Input() badge = '';
  @Input() badgeTone: BadgeTone = 'info';
  @Input() iconCss = '';
  @Input() progress: number | null = null;
  @Input() progressColor = '';
  @Input() accent: KpiAccent = 'default';
  @Input() layout: KpiLayout = 'stack';
  @Input() trendValue = '';
  @Input() trendDirection: KpiTrendDirection = 'flat';
  @Input() trendLabel = '';
  @Input() sparklineData: KpiSparklineData | null = null;
  @Input() sparklineType: KpiSparklineType = 'Area';
  @Input() sparklineId = '';
  @Input() motion: MotionInput = 'scale-glass';
  /** Makes the card a button (e.g. opens the list of tickets the number counts). */
  @Input() clickable = false;
  @Input() clickLabel = 'ดูรายการ';
  /** The card is the page's current filter (cards that replace a chip row). Pass null when the card is not a filter. */
  @Input() active: boolean | null = null;
  @Output() readonly activate = new EventEmitter<void>();

  protected shownValue(): string | number {
    return this.state === 'loading' ? '…' : this.state === 'failed' ? '—' : this.value;
  }

  protected shownHint(): string {
    if (this.state === 'loading') return 'กำลังโหลดข้อมูล';
    if (this.state === 'failed') return 'โหลดข้อมูลไม่สำเร็จ ลองรีเฟรชหน้า';
    return this.trendLabel || this.hint;
  }

  protected shownAccent(): KpiAccent {
    return this.state === 'ready' ? this.accent : 'default';
  }

  protected canClick(): boolean {
    return this.clickable && this.state === 'ready';
  }

  /** Long text values (「ยังไม่ได้ตั้งค่า」, 「ธ.ค. 2026 (เดือนนี้)」) use a smaller size so they stay on one line. */
  protected isLongValue(): boolean {
    return this.state === 'ready' && typeof this.value === 'string' && this.value.trim().length > 10;
  }

  protected onActivate(event?: Event): void {
    if (!this.canClick()) return;
    event?.preventDefault();
    this.activate.emit();
  }

  protected mappedGlowTone(): MotionGlowTone {
    switch (this.shownAccent()) {
      case 'success':
      case 'teal':
        return 'good';
      case 'warning':
      case 'coral':
        return 'warning';
      case 'danger':
        return 'danger';
      case 'violet':
        return 'ai';
      case 'info':
        return 'primary';
      default:
        return 'none';
    }
  }

  protected badgeClass(): string {
    return badgeToneClass(this.badgeTone);
  }

  protected fillColor(): string {
    if (this.progressColor) {
      return this.progressColor;
    }
    if (this.accent !== 'default') {
      return ACCENT_SPARK[this.accent] ?? this.theme.progressFill();
    }
    return this.theme.progressFill();
  }

  protected sparkFill(): string {
    if (this.trendDirection === 'up') {
      return '#34d399';
    }
    if (this.trendDirection === 'down') {
      return '#fb7185';
    }
    return ACCENT_SPARK[this.accent] ?? ACCENT_SPARK.default;
  }

  protected trendChipClass(): string {
    const tone =
      this.trendDirection === 'up' ? 'success' : this.trendDirection === 'down' ? 'danger' : 'secondary';
    return badgeToneClass(tone);
  }

  protected sparkPoints(): KpiSparklinePoint[] {
    const raw = this.sparklineData;
    if (raw === this.cachedRawSpark) {
      return this.cachedSparkPoints;
    }
    this.cachedRawSpark = raw;
    if (!raw || (Array.isArray(raw) && raw.length === 0)) {
      this.cachedSparkPoints = [];
      return this.cachedSparkPoints;
    }
    if (typeof raw[0] === 'number') {
      this.cachedSparkPoints = (raw as number[]).map((y, i) => ({ x: i + 1, y }));
      return this.cachedSparkPoints;
    }
    this.cachedSparkPoints = [...(raw as readonly KpiSparklinePoint[])];
    return this.cachedSparkPoints;
  }

  protected hasSparkline(): boolean {
    return this.sparkPoints().length > 0;
  }

  protected resolvedSparkId(): string {
    if (this.sparklineId) {
      return this.sparklineId;
    }
    const slug = this.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
    return `kpi-spark-${slug || 'stat'}-${this.uid}`;
  }
}
