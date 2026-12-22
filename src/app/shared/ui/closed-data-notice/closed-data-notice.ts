import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CLOSED_LIST_MAX } from '../../../../../shared/domain/closed-window';
import type { ClosedTicketsSource } from '../../../core/closed-tickets-source';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';

/** Says so when the closed tickets behind a page's numbers are still loading or incomplete. */
@Component({
  selector: 'app-closed-data-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfMessageComponent],
  template: `
    @if (message(); as m) {
      <app-sf-message [severity]="m.severity" [content]="m.text" />
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class ClosedDataNoticeComponent {
  readonly source = input.required<ClosedTicketsSource>();

  protected readonly message = computed(() => {
    const source = this.source();
    if (source.pending()) {
      return { severity: 'Info' as const, text: 'กำลังโหลดใบปิดของปีนี้ ตัวเลขในหน้านี้ยังไม่ครบ' };
    }
    if (source.state() === 'error') {
      return { severity: 'Warning' as const, text: 'โหลดใบปิดย้อนหลังไม่สำเร็จ ตัวเลขในหน้านี้นับเฉพาะใบที่โหลดได้' };
    }
    if (source.remote()?.truncated) {
      return { severity: 'Warning' as const, text: `ใบปิดเกิน ${CLOSED_LIST_MAX.toLocaleString('th-TH')} ใบ ตัวเลขในหน้านี้ไม่ครบ ลองเลือกทีมให้แคบลง` };
    }
    return null;
  });
}
