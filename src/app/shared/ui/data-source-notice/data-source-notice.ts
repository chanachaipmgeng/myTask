import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Shown in place of a row of zero KPIs when the data source behind a page has nothing yet
 * (GitLab not synced, no time logged in myProject, no tickets of a type). It says why the page
 * is empty and, where there is one, where to fix it.
 */
@Component({
  selector: 'app-data-source-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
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
  `,
})
export class DataSourceNoticeComponent {
  readonly title = input.required<string>();
  readonly detail = input('');
  readonly tone = input<'info' | 'warning'>('info');
  readonly actionLabel = input('');
  readonly actionRoute = input('');
  readonly actionQuery = input<Record<string, string> | null>(null);
}
