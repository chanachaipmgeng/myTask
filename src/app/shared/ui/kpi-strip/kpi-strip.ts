import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-kpi-strip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="grid gap-3.5 items-stretch"
      [class.grid-cols-1]="cols() === 1"
      [class.sm:grid-cols-2]="cols() >= 2"
      [class.lg:grid-cols-3]="cols() === 3"
      [class.lg:grid-cols-4]="cols() === 4"
      [class.xl:grid-cols-5]="cols() === 5"
    >
      <ng-content />
    </div>
  `,
  styles: [`
    :host {
      display: block;
      width: 100%;
    }
  `],
})
export class KpiStripComponent {
  readonly cols = input<number>(4);
}
