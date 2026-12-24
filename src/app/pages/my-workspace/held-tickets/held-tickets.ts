import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../../shared/sf/sf-message/sf-message';
import { AssigneeButtonComponent, SectionCardComponent, StatusBadgeComponent, workflowStatusToneMap } from '../../../shared/ui';
import type { HeldTicketsState } from '../../person-overview/person-overview.state';

/** «ถือไว้ตรวจ»: tickets assigned to a person for review or testing while somebody else does the work. */
@Component({
  selector: 'app-held-tickets',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfGridComponent,
    SfMessageComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './held-tickets.html',
})
export class HeldTicketsComponent {
  readonly held = input.required<HeldTicketsState>();
  /** Whose list it is; empty for the reader's own. */
  readonly personName = input('');
  protected readonly who = computed(() => this.personName() || 'คุณ');

  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly stageTone = workflowStatusToneMap;

  protected readonly columns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัส', width: 104 },
    { field: 'title', headerText: 'ชื่องาน', width: 186, cellType: 'title-sub' },
    { field: 'status', headerText: 'สถานะ', width: 132 },
    { field: 'ownerName', headerText: 'คนทำ', width: 128, cellType: 'person', personIdField: 'ownerId' },
    // Before the due date, so it shows without scrolling beside the page's side panel.
    { field: 'handOn', headerText: 'ส่งต่อ', width: 146, allowSorting: false, allowFiltering: false },
    { field: 'dueOn', headerText: 'กำหนดส่ง', width: 108, cellType: 'date' },
  ];
  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: 'my-held-tickets-grid-v2',
      search: false,
      filtering: 'Excel',
      exportFileName: this.personName() ? 'held-tickets' : 'my-held-tickets',
    }),
  );

  protected open(id: string): void {
    this.ticketDetail.open(id);
  }
}
