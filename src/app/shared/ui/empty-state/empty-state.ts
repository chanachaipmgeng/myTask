import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';

@Component({
  selector: 'app-empty-state',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SfButtonComponent],
  template: `
    @if (variant() === 'banner') {
      <div class="dsn" [class.dsn--warn]="tone() === 'warning'" role="status">
        <span class="dsn__icon e-icons" [class.e-warning]="tone() === 'warning'" [class.e-circle-info]="tone() !== 'warning'" aria-hidden="true"></span>
        <div class="dsn__body">
          <p class="dsn__title">{{ title() }}</p>
          @if (detail()) {
            <p class="dsn__detail">{{ detail() }}</p>
          }
        </div>
        @if (actionLabel() && actionRoute()) {
          <a class="e-btn e-outline e-small dsn__action" [routerLink]="actionRoute()" [queryParams]="actionQuery()">
            {{ actionLabel() }}
          </a>
        }
      </div>
    } @else {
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
    }
  `,
  styles: `
    :host { display: block; }
    .dsn {
      display: flex;
      align-items: center;
      gap: 0.875rem;
      padding: 0.875rem 1rem;
      border-radius: var(--radius-card, 18px);
      border: 1px dashed color-mix(in srgb, var(--info, #0284c7) 45%, transparent);
      background: color-mix(in srgb, var(--info, #0284c7) 7%, transparent);
    }
    .dsn--warn {
      border-color: color-mix(in srgb, var(--warning, #d97706) 50%, transparent);
      background: color-mix(in srgb, var(--warning, #d97706) 8%, transparent);
    }
    .dsn__icon { font-size: 1.25rem; color: var(--info, #0284c7); flex: none; }
    .dsn--warn .dsn__icon { color: var(--warning, #d97706); }
    .dsn__body { flex: 1; min-width: 0; }
    .dsn__title { margin: 0; font-weight: 700; font-size: 0.95rem; }
    .dsn__detail { margin: 0.2rem 0 0; font-size: 0.82rem; opacity: 0.8; line-height: 1.5; }
    .dsn__action { flex: none; white-space: nowrap; }
    @media (max-width: 640px) {
      .dsn { flex-wrap: wrap; }
      .dsn__action { width: 100%; justify-content: center; min-height: 36px; }
    }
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
  readonly variant = input<'card' | 'banner'>('card');
  readonly tone = input<'info' | 'warning'>('info');
  readonly actionLabel = input<string>('');
  readonly actionRoute = input<string | null>(null);
  readonly actionQuery = input<Record<string, string> | null>(null);
  readonly actionClick = output<void>();
}
