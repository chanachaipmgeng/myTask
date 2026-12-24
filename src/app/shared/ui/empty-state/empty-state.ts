import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';

@Component({
  selector: 'app-empty-state',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SfButtonComponent],
  template: `
    <div class="app-empty-state">
      <div class="app-empty-state__icon" aria-hidden="true">
        <span [class]="iconCss()"></span>
      </div>
      <h3 class="app-empty-state__title">{{ title() }}</h3>
      @if (detail()) {
        <p class="app-empty-state__detail">{{ detail() }}</p>
      }
      @if (actionLabel()) {
        <div class="app-empty-state__actions">
          @if (actionRoute()) {
            <app-sf-button cssClass="e-primary e-small" type="button" [routerLink]="actionRoute()">
              {{ actionLabel() }}
            </app-sf-button>
          } @else {
            <app-sf-button cssClass="e-primary e-small" type="button" (click)="actionClick.emit()">
              {{ actionLabel() }}
            </app-sf-button>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .app-empty-state {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 2.25rem 1.25rem;
      gap: 0.5rem;
    }
    .app-empty-state__icon {
      width: 44px;
      height: 44px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--primary, #2746b3) 12%, transparent);
      color: var(--primary, #3b60dc);
      font-size: 1.2rem;
      margin-bottom: 0.25rem;
    }
    .app-empty-state__title {
      margin: 0;
      font-size: 0.95rem;
      font-weight: 700;
    }
    .app-empty-state__detail {
      margin: 0;
      max-width: 460px;
      font-size: 0.82rem;
      color: var(--text-muted, #64748b);
    }
    .app-empty-state__actions {
      margin-top: 0.5rem;
    }
  `,
})
export class EmptyStateComponent {
  readonly title = input.required<string>();
  readonly detail = input<string>('');
  readonly iconCss = input<string>('e-icons e-circle-info');
  readonly actionLabel = input<string>('');
  readonly actionRoute = input<string | null>(null);
  readonly actionClick = output<void>();
}
