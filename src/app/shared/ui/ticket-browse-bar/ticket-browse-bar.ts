import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TICKET_BROWSE_STATUS_OPTIONS, TicketBrowseStatus } from '../../../../../shared/domain/ticket-browse';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';

@Component({
  selector: 'app-ticket-browse-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChipsComponent],
  templateUrl: './ticket-browse-bar.html',
  styleUrl: './ticket-browse-bar.scss',
})
/**
 * ชิปสถานะใบงานของหน้า — 「เฉพาะฉัน / ของทีม / เลือกคน」ย้ายไปแถบตัวกรองหลักแล้ว
 * (app-global-person-filter ผ่าน TicketBrowseBridge)
 */
export class TicketBrowseBarComponent {
  readonly status = input<TicketBrowseStatus>('open');
  readonly statusCounts = input<Record<TicketBrowseStatus, number> | null>(null);

  readonly statusChange = output<string>();

  protected readonly statusOptions = computed<FilterChipOption[]>(() => {
    const counts = this.statusCounts();
    return TICKET_BROWSE_STATUS_OPTIONS.map((option) => ({
      id: option.id,
      label: option.label,
      hint: option.hint,
      count: counts ? counts[option.id] : undefined,
    }));
  });
}
