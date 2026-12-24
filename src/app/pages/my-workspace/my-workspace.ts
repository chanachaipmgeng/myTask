import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { currentViewer } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { PersonViewComponent } from '../person-view/person-view';

/** The signed-in person's first page: the shared person view, in owner mode. */
@Component({
  selector: 'app-my-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonViewComponent],
  template: `
    <app-person-view
      [personId]="selfId()"
      [mine]="true"
      [home]="true"
      [tickets]="scorecard.tickets()"
    />
  `,
})
export class MyWorkspacePage {
  protected readonly scorecard = inject(ScorecardService);
  protected readonly selfId = computed(() => currentSession()?.person.id ?? currentViewer().id);
}
