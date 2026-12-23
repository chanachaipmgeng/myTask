import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { effectiveRole } from '../../../core/admin-settings';
import { otherScopePage } from '../../../core/navigation';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';

/**
 * Page-header link from「ของฉัน」to the team's page and back. The two are separate menu entries, so this is
 * a link that says where it goes, not a switch inside the page. Shows nothing without a page to go to.
 */
@Component({
  selector: 'app-scope-link',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent],
  template: `
    @if (target(); as to) {
      <app-sf-button
        cssClass="e-outline e-small"
        [title]="'ไปหน้า ' + to.pageName"
        [routerLink]="to.route"
        [queryParams]="to.queryParams"
        queryParamsHandling="merge"
      >
        {{ to.text }} →
      </app-sf-button>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class ScopeLinkComponent {
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly target = computed(() => otherScopePage(this.url(), effectiveRole()));
}
