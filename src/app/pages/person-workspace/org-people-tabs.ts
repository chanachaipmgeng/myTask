import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';

export type OrgPeopleTab = 'people' | 'teams' | 'structure';

/** The one tab bar of「พนักงาน & ทีม」: the directory's two views and the org chart (/org/structure). */
@Component({
  selector: 'app-org-people-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TabScrollerDirective],
  template: `
    <nav class="hub-underline-tabs" appTabScroller role="tablist" aria-label="พนักงาน ทีม และโครงสร้างแผนก">
      @for (tab of tabs; track tab.id) {
        <a
          class="hub-underline-tab"
          role="tab"
          [routerLink]="tab.route"
          [queryParams]="tab.query"
          queryParamsHandling="merge"
          [class.is-active]="active() === tab.id"
          [attr.aria-selected]="active() === tab.id"
          >{{ tab.text }}</a
        >
      }
    </nav>
  `,
})
export class OrgPeopleTabsComponent {
  readonly active = input.required<OrgPeopleTab>();

  protected readonly tabs: { id: OrgPeopleTab; text: string; route: string; query: Record<string, string | null> }[] = [
    { id: 'people', text: 'พนักงาน', route: '/workspace/people', query: { view: null } },
    { id: 'teams', text: 'ทีม', route: '/workspace/people', query: { view: 'teams', mode: null } },
    { id: 'structure', text: 'โครงสร้างแผนก', route: '/org/structure', query: { view: null, mode: null } },
  ];
}
