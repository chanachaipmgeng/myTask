import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { loggedTimeShare } from '../../../../../shared/domain/time-log';
import { todayInBangkok } from '../../../../../shared/domain/workflow';
import type { Ticket } from '../../../core/models';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';

/** Below this share the hours describe the few who log them, not the team. */
const ENOUGH_PCT = 50;

/** Warns that charts built on hours say little when few of the closed tickets have any. */
@Component({
  selector: 'app-time-coverage-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfMessageComponent],
  template: `
    @if (share(); as pct) {
      <app-sf-message
        severity="Info"
        [content]="'ลงเวลาไว้ ' + pct.value + '% ของใบที่ปิดปีนี้ กราฟและตัวเลขที่คิดจากเวลาใช้จริง (เช่น ความแม่น และเวลาจริงเทียบแผน) จึงยังไม่สะท้อนงานทั้งหมด'"
      />
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class TimeCoverageNoticeComponent {
  readonly tickets = input.required<readonly Ticket[]>();
  /** The closed tickets are still loading. */
  readonly pending = input(false);

  protected readonly share = computed(() => {
    if (this.pending()) return null;
    const value = loggedTimeShare(this.tickets(), todayInBangkok());
    return value !== null && value < ENOUGH_PCT ? { value } : null;
  });
}
