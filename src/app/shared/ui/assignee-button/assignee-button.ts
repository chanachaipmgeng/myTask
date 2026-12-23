import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { AssigneeChangeService } from '../../../core/assignee-change.service';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';

/** «เปลี่ยน Assignee» on a ticket; draws nothing when the ticket cannot be handed on from here. */
@Component({
  selector: 'app-assignee-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent],
  template: `
    @if (change.canChange(ticketId())) {
      <app-sf-button
        type="button"
        cssClass="e-small e-outline e-primary"
        [iconCss]="iconOnly() ? 'e-icons e-user' : ''"
        [title]="iconOnly() ? 'เปลี่ยน Assignee' : null"
        [attr.aria-label]="iconOnly() ? 'เปลี่ยน Assignee ของ ' + ticketId() : null"
        (click)="open($event)"
        >{{ iconOnly() ? '' : 'เปลี่ยน Assignee' }}</app-sf-button
      >
    }
  `,
})
export class AssigneeButtonComponent {
  protected readonly change = inject(AssigneeChangeService);

  readonly ticketId = input.required<string>();
  /** For table rows that already have a labelled button. */
  readonly iconOnly = input(false);

  /** The row or card behind the button opens the ticket. */
  protected open(event: Event): void {
    event.stopPropagation();
    this.change.open(this.ticketId());
  }
}
