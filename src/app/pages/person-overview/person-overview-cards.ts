import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { KpiStatCardComponent } from '../../shared/ui';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import type { PersonOverview } from './person-overview.state';

/** What to act on first and the four numbers of one person's work. */
@Component({
  selector: 'app-person-overview-cards',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KpiStatCardComponent, SfButtonComponent],
  templateUrl: './person-overview-cards.html',
  styles: `
    :host {
      display: block;
    }

    .me-action-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .me-action-strip__label {
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--ink-2);
      margin-right: 4px;
    }
  `,
})
export class PersonOverviewCardsComponent {
  readonly overview = input.required<PersonOverview>();
  /** «ถือไว้ตรวจ»: the page shows the list where it keeps it. */
  readonly heldClick = output<void>();
}
