import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { currentViewer } from '../../core/admin-settings';
import { currentSession } from '../../core/session';
import { PersonViewComponent } from '../person-view/person-view';

/** A selected person's workspace. The shared person view does the rendering. */
@Component({
  selector: 'app-person-workspace-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonViewComponent],
  template: `
    <app-person-view
      [personId]="personId()"
      [mine]="mine()"
      [home]="false"
      [tickets]="closedSource.tickets()"
      [closedPending]="closedSource.pending()"
      [closedSource]="closedSource"
    />
  `,
})
export class PersonWorkspaceDetailPage {
  private readonly route = inject(ActivatedRoute);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => {
    const id = this.personId();
    return id ? [id] : [];
  });

  private readonly routePersonId = toSignal(
    this.route.paramMap.pipe(map((params) => (params.get('personId') ?? '').trim())),
    { initialValue: (this.route.snapshot.paramMap.get('personId') ?? '').trim() },
  );

  protected readonly personId = computed(() => this.routePersonId() || '');

  /** Viewing yourself keeps owner wording and the held-ticket request used on /me. */
  protected readonly mine = computed(() => {
    const self = currentSession()?.person.id ?? currentViewer().id;
    return !!self && this.personId() === self;
  });
}
