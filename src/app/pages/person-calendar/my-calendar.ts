import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { currentViewer } from '../../core/admin-settings';
import { pageName } from '../../core/page-name';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { PageHeadComponent, ScopeLinkComponent } from '../../shared/ui';
import { PersonCalendarComponent } from './person-calendar';

/** /me/time — the signed-in person's own calendar, where they log their hours. */
@Component({
  selector: 'app-my-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeadComponent, PersonCalendarComponent, ScopeLinkComponent],
  template: `
    <section class="flex flex-col gap-2.5 min-w-0 pb-16">
      <app-page-head
        [title]="pageName('me-time')"
        description="ชั่วโมงที่ลง วันลา วันหยุดบริษัท และใบงานที่ครบกำหนด รวมอยู่ในปฏิทินเดียว"
      >
        <div actions class="flex flex-wrap items-center gap-2">
          <app-scope-link />
        </div>
      </app-page-head>
      <app-person-calendar [personId]="selfId()" [tickets]="tickets()" />
    </section>
  `,
})
export class MyCalendarPage {
  protected readonly pageName = pageName;
  protected readonly selfId = computed(() => currentSession()?.person.id ?? currentViewer().id);
  /** The app keeps the user's own closed tickets for 365 days, so nothing more has to be loaded. */
  protected readonly tickets = inject(ScorecardService).tickets;
}
