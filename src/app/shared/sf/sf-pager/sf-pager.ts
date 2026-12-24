import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { SfButtonComponent } from '../sf-button/sf-button';
import { PagerModule } from '@syncfusion/ej2-angular-grids';
import { ViewportService } from '../../../core/viewport.service';
import { LIST_PAGE_SIZES } from '../sf-grid/sf-grid';

export interface SfPagerChange {
  page: number;
  pageSize: number;
}

/**
 * Template has no pager wrapper. The Scorecard pager stays for `page`,
 * `pageSize`, `total`, and `pageChange`, including the mobile previous/next buttons.
 */
let nextPagerId = 1;

@Component({
  selector: 'app-sf-pager',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, PagerModule],
  template: `
    @if (viewport.isMobile()) {
      <div class="sf-pager-mobile" role="navigation" aria-label="เปลี่ยนหน้า">
        <app-sf-button
          cssClass="e-outline e-small"
          type="button"
          [disabled]="page() <= 1"
          (click)="goPage(page() - 1)"
        >
          « หน้าก่อน
        </app-sf-button>
        <span class="sf-pager-mobile__info tabular-nums">
          หน้า {{ page() }} / {{ totalPagesCount() }}
        </span>
        <app-sf-button
          cssClass="e-outline e-small"
          type="button"
          [disabled]="page() >= totalPagesCount()"
          (click)="goPage(page() + 1)"
        >
          หน้าถัดไป »
        </app-sf-button>
      </div>
    } @else {
      <ejs-pager
        [id]="resolvedId()"
        [currentPage]="page()"
        [pageSize]="pageSize()"
        [pageCount]="pageCount()"
        [totalRecordsCount]="total()"
        [pageSizes]="resolvedPageSizes()"
        [enablePagerMessage]="true"
        (click)="onClick($event)"
        (dropDownChanged)="onPageSizeDropdown($event)"
      />
    }
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
    .sf-pager-mobile {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      padding: 0.25rem 0;
    }
    .sf-pager-mobile__info {
      font-size: 0.8125rem;
      font-weight: 600;
      opacity: 0.85;
    }
  `,
})
export class SfPagerComponent {
  protected readonly viewport = inject(ViewportService);
  private readonly autoId = `sf-pager-${nextPagerId++}`;

  readonly id = input<string>('');
  readonly page = input<number>(1);
  readonly pageSize = input<number>(12);
  readonly total = input<number>(0);
  readonly pageCount = input<number>(5);
  readonly pageSizes = input<boolean | number[]>(true);

  readonly pageChange = output<SfPagerChange>();

  protected readonly resolvedId = computed(() => this.id() || this.autoId);

  protected readonly totalPagesCount = computed(() =>
    Math.max(1, Math.ceil(this.total() / Math.max(1, this.pageSize()))),
  );

  protected readonly resolvedPageSizes = computed(() => {
    const raw = this.pageSizes();
    if (raw === false) return false;
    const sizes = Array.isArray(raw) ? [...raw] : [...LIST_PAGE_SIZES];
    const pageSize = this.pageSize();
    if (!sizes.includes(pageSize)) sizes.push(pageSize);
    return sizes.sort((a, b) => a - b);
  });

  protected goPage(next: number): void {
    const clamped = Math.min(this.totalPagesCount(), Math.max(1, next));
    if (clamped !== this.page()) {
      this.pageChange.emit({ page: clamped, pageSize: this.pageSize() });
    }
  }

  protected onClick(args: { name?: string; currentPage?: number }): void {
    if (args?.name !== 'click') return;
    const nextPage = Math.max(1, Number(args.currentPage) || 1);
    this.pageChange.emit({ page: nextPage, pageSize: this.pageSize() });
  }

  protected onPageSizeDropdown(args: { pageSize?: number }): void {
    const nextSize = Math.max(1, Number(args?.pageSize) || this.pageSize());
    this.pageChange.emit({ page: 1, pageSize: nextSize });
  }
}
