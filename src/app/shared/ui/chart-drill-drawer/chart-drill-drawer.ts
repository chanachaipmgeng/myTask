import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { SidebarModule } from '@syncfusion/ej2-angular-navigations';
import { ChartDrillLink, ChartDrillRow, ChartDrillService } from '../../../core/chart-drill.service';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { ViewportService } from '../../../core/viewport.service';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfPagerChange, SfPagerComponent } from '../../sf/sf-pager/sf-pager';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { SfTooltipComponent } from '../../sf/sf-tooltip/sf-tooltip';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';

export const CHART_DRILL_PAGE_SIZE = 20;

/** Rows whose id, title, second line or figure contain every word of the query. */
export function filterChartDrillRows(rows: readonly ChartDrillRow[], query: string): readonly ChartDrillRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = [row.ticketId, row.key, row.title, row.meta, row.value].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * The one drill-down drawer every chart opens (mounted once in the app shell): slides in from
 * the right like the ticket drawer, with search and paging over what the clicked point counts.
 */
@Component({
  selector: 'app-chart-drill-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonAvatarComponent, SidebarModule, SfButtonComponent, SfPagerComponent, SfTextBoxComponent, SfTooltipComponent],
  styleUrl: './chart-drill-drawer.scss',
  template: `
    @if (isOpen()) {
      <div class="cdd-backdrop" (click)="drill.close()" aria-hidden="true"></div>
    }
    <ejs-sidebar
      id="chart-drill-drawer"
      class="chart-drill-drawer"
      position="Right"
      type="Over"
      [width]="drawerWidth()"
      [isOpen]="isOpen()"
      [showBackdrop]="false"
      [closeOnDocumentClick]="false"
      [enableGestures]="false"
      [animate]="true"
    >
      <!-- Keeps the last list while the drawer slides out (current() is already null then). -->
      @if (shown(); as d) {
        <div class="cdd" role="dialog" [attr.aria-label]="d.title">
          <header class="cdd__head">
            <div class="cdd__titles">
              <p class="cdd__eyebrow">รายการเบื้องหลังกราฟ</p>
              <h2 class="cdd__title-main">{{ d.title }}</h2>
              @if (d.subtitle) {
                <p class="cdd__sub">{{ d.subtitle }}</p>
              }
            </div>
            <app-sf-tooltip content="ปิด" position="BottomCenter">
              <app-sf-button
                cssClass="e-flat e-small"
                type="button"
                iconCss="e-icons e-close"
                aria-label="ปิด"
                (click)="drill.close()"
              ></app-sf-button>
            </app-sf-tooltip>
          </header>

          @if (d.rows.length > 0) {
            <div class="cdd__tools">
              <app-sf-textbox
                placeholder="ค้นหารหัส ชื่อ หรือผู้รับผิดชอบ..."
                [value]="query()"
                [options]="{ debounceMs: 150 }"
                (valueInput)="onSearch($event)"
                (valueChange)="onSearch($event)"
              />
              <span class="cdd__count tabular-nums">
                @if (query().trim()) {
                  พบ {{ filtered().length.toLocaleString('th-TH') }} จาก {{ d.rows.length.toLocaleString('th-TH') }} รายการ
                } @else {
                  {{ d.rows.length.toLocaleString('th-TH') }} รายการ
                }
              </span>
            </div>
          }

          <div class="cdd__body" #body>
            @if (d.rows.length === 0) {
              <p class="cdd__empty">{{ d.emptyText || 'ไม่มีรายการในจุดนี้' }}</p>
            } @else if (filtered().length === 0) {
              <p class="cdd__empty">ไม่พบรายการที่ตรงกับคำค้น</p>
            } @else {
              <ul class="cdd__list">
                @for (row of pageRows(); track row.key) {
                  <li>
                    <button
                      type="button"
                      class="cdd__row"
                      [class.cdd__row--static]="!row.ticketId && !row.link"
                      [disabled]="!row.ticketId && !row.link"
                      (click)="openRow(row)"
                    >
                      @if (row.personId || row.personName) {
                        <app-person-avatar
                          class="cdd__avatar"
                          [personId]="row.personId ?? ''"
                          [name]="row.personName ?? ''"
                          [linkToWorkspace]="false"
                          size="sm"
                        />
                      }
                      <span class="cdd__main">
                        <span class="cdd__title">
                          @if (row.ticketId) {
                            <b>{{ row.ticketId }}</b>
                          }
                          {{ row.title }}
                        </span>
                        @if (row.meta) {
                          <span class="cdd__meta">{{ row.meta }}</span>
                        }
                      </span>
                      @if (row.value) {
                        <span class="cdd__value tabular-nums">{{ row.value }}</span>
                      }
                    </button>
                  </li>
                }
              </ul>
            }
          </div>

          @if (filtered().length > pageSize() || d.more) {
            <footer class="cdd__foot">
              @if (filtered().length > pageSize()) {
                <app-sf-pager
                  id="chart-drill-pager"
                  [page]="page()"
                  [pageSize]="pageSize()"
                  [total]="filtered().length"
                  [pageSizes]="false"
                  (pageChange)="onPage($event)"
                />
              }
              @if (d.more; as more) {
                <div class="cdd__more">
                  <app-sf-button cssClass="e-outline e-small" type="button" (click)="go(more)">
                    {{ more.label || 'ดูทั้งหมด' }}
                  </app-sf-button>
                </div>
              }
            </footer>
          }
        </div>
      }
    </ejs-sidebar>
  `,
})
export class ChartDrillDrawerComponent {
  protected readonly drill = inject(ChartDrillService);
  private readonly tickets = inject(TicketDetailService);
  private readonly router = inject(Router);
  private readonly viewport = inject(ViewportService);
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');

  protected readonly isOpen = computed(() => this.drill.current() !== null);
  protected readonly drawerWidth = computed(() => (this.viewport.isMobile() ? '100%' : '560px'));

  /** Last opened list, kept while the drawer closes so it does not go blank mid-animation. */
  protected readonly shown = signal(this.drill.current());
  protected readonly query = signal('');
  protected readonly page = signal(1);
  protected readonly pageSize = signal(CHART_DRILL_PAGE_SIZE);

  protected readonly filtered = computed(() => filterChartDrillRows(this.shown()?.rows ?? [], this.query()));
  protected readonly pageRows = computed(() => {
    const start = (this.page() - 1) * this.pageSize();
    return this.filtered().slice(start, start + this.pageSize());
  });

  constructor() {
    effect(() => {
      const next = this.drill.current();
      if (!next) return;
      this.shown.set(next);
      this.query.set('');
      this.page.set(1);
    });
    effect((onCleanup) => {
      if (!this.isOpen() || typeof window === 'undefined') return;
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape' || this.tickets.ticketId()) return;
        ev.preventDefault();
        this.drill.close();
      };
      window.addEventListener('keydown', onKey);
      onCleanup(() => window.removeEventListener('keydown', onKey));
    });
  }

  protected onSearch(value: string): void {
    if (value === this.query()) return;
    this.query.set(value);
    this.page.set(1);
    this.scrollTop();
  }

  protected onPage(change: SfPagerChange): void {
    this.page.set(change.page);
    this.pageSize.set(change.pageSize);
    this.scrollTop();
  }

  private scrollTop(): void {
    this.body()?.nativeElement.scrollTo({ top: 0 });
  }

  protected openRow(row: ChartDrillRow): void {
    if (row.ticketId) {
      this.drill.close();
      this.tickets.open(row.ticketId);
      return;
    }
    if (row.link) this.go(row.link);
  }

  protected go(link: ChartDrillLink): void {
    this.drill.close();
    void this.router.navigate([...link.commands], { queryParams: link.queryParams, queryParamsHandling: 'merge' });
  }
}
