import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { effectiveRole } from '../../../core/admin-settings';
import {
  TICKET_BROWSE_STATUS_OPTIONS,
  TICKET_PEOPLE_SCOPE_OPTIONS,
  TicketBrowseStatus,
  TicketPeopleScope,
} from '../../../../../shared/domain/ticket-browse';
import { SfMultiSelectComponent } from '../../sf/sf-multiselect/sf-multiselect';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';

@Component({
  selector: 'app-ticket-browse-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChipsComponent, SfMultiSelectComponent],
  templateUrl: './ticket-browse-bar.html',
  styleUrl: './ticket-browse-bar.scss',
})
export class TicketBrowseBarComponent {
  readonly peopleScope = input<TicketPeopleScope>('team');
  readonly personIds = input<string[]>([]);
  readonly status = input<TicketBrowseStatus>('open');
  readonly people = input<{ text: string; value: string }[]>([]);
  readonly statusCounts = input<Record<TicketBrowseStatus, number> | null>(null);
  /** หน้าที่มีคนตายตัว (งานของฉัน / ห้องคน) ซ่อนชิปของฉัน-ของทีม-เลือกคน */
  readonly showPeopleScope = input(true);
  /** หน้าที่เป็นคิวอยู่แล้ว (งานรอจัด / จ่ายงาน / ตรวจคุณภาพ) ซ่อนชิปสถานะ */
  readonly showStatus = input(true);

  readonly peopleScopeChange = output<string>();
  readonly personIdsChange = output<string[]>();
  readonly statusChange = output<string>();

  protected readonly peopleScopeOptions: FilterChipOption[] = TICKET_PEOPLE_SCOPE_OPTIONS.map((option) => ({
    id: option.id,
    label: option.label,
  }));

  protected readonly statusOptions = computed<FilterChipOption[]>(() => {
    const counts = this.statusCounts();
    return TICKET_BROWSE_STATUS_OPTIONS.map((option) => ({
      id: option.id,
      label: option.label,
      hint: option.hint,
      count: counts ? counts[option.id] : undefined,
    }));
  });

  /** member ล็อกเป็นตัวเอง — ไม่ให้เลือกคนอื่นจากชิปนี้ */
  protected readonly peopleChipsVisible = computed(
    () => this.showPeopleScope() && effectiveRole() !== 'member',
  );
  protected readonly showPeoplePicker = computed(
    () => this.peopleChipsVisible() && this.peopleScope() === 'people',
  );
}
