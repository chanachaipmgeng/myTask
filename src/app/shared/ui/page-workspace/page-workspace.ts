import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { AsideNavItem, WorkspaceAsidebarComponent } from '../workspace-asidebar/workspace-asidebar';

/**
 * Standard Page Workspace shell enforcing consistent hierarchy:
 * [head] -> [kpi] -> [tabs] -> [notices] -> [main] + optional sticky/collapsible [aside].
 */
@Component({
  selector: 'app-page-workspace',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [WorkspaceAsidebarComponent],
  template: `
    <section class="pw-shell">
      <div class="pw-head"><ng-content select="[head]" /></div>
      <div class="pw-kpi"><ng-content select="[kpi]" /></div>
      <div class="pw-tabs"><ng-content select="[tabs]" /></div>
      <div class="pw-notices"><ng-content select="[notices]" /></div>
      <app-workspace-asidebar
        [mode]="asideMode()"
        [asideTitle]="asideTitle()"
        [asideSubtitle]="asideSubtitle()"
        [asideWidth]="asideWidth()"
        [chromeOffset]="chromeOffset()"
        [lockViewport]="lockViewport()"
        [collapsible]="collapsible()"
        [defaultCollapsed]="defaultCollapsed()"
        [persistKey]="persistKey()"
        [navItems]="navItems()"
        [activeNavId]="activeNavId()"
        [(asideCollapsed)]="asideCollapsed"
        (activeNavChange)="activeNavChange.emit($event)"
      >
        <ng-content select="[main]" ngProjectAs="[main]" />
        <ng-content />
        <ng-content select="[aside]" ngProjectAs="[aside]" />
        <ng-content select="[asideActions]" ngProjectAs="[asideActions]" />
        <ng-content select="[asideFooter]" ngProjectAs="[asideFooter]" />
      </app-workspace-asidebar>
    </section>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }

    .pw-shell {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
      padding-bottom: 4rem;
    }

    .pw-head:empty,
    .pw-kpi:empty,
    .pw-tabs:empty,
    .pw-notices:empty,
    .pw-head:has(> :only-child:empty),
    .pw-kpi:has(> :only-child:empty),
    .pw-tabs:has(> :only-child:empty),
    .pw-notices:has(> :only-child:empty) {
      display: none;
    }

    .pw-main {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
  `,
})
export class PageWorkspaceComponent {
  readonly asideMode = input<'right' | 'left-nav' | 'none'>('right');
  readonly asideTitle = input<string>('');
  readonly asideSubtitle = input<string>('');
  readonly asideWidth = input<string>('320px');
  readonly chromeOffset = input<string>('148px');
  readonly lockViewport = input<boolean>(false);
  readonly collapsible = input<boolean>(true);
  readonly defaultCollapsed = input<boolean>(false);
  readonly persistKey = input<string>('');

  readonly navItems = input<AsideNavItem[]>([]);
  readonly activeNavId = input<string>('');
  readonly activeNavChange = output<string>();

  readonly asideCollapsed = model<boolean>(false);
}
