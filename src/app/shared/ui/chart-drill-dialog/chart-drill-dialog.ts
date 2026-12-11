import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { ChartDrillLink, ChartDrillRow, ChartDrillService } from '../../../core/chart-drill.service';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { SfDialogComponent } from '../../sf/sf-dialog/sf-dialog';

/** The one drill-down dialog every chart opens (mounted once in the app shell). */
@Component({
  selector: 'app-chart-drill-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfDialogComponent, SfButtonComponent],
  styleUrl: './chart-drill-dialog.scss',
  template: `
    <app-sf-dialog
      id="chartDrillDialog"
      [header]="drill.current()?.title ?? ''"
      [visible]="drill.current() !== null"
      width="640px"
      [hasFooter]="false"
      (closed)="drill.close()"
    >
      @if (drill.current(); as d) {
        @if (d.subtitle) {
          <p class="cdd__sub">{{ d.subtitle }}</p>
        }
        @if (d.rows.length === 0) {
          <p class="cdd__empty">{{ d.emptyText || 'ไม่มีรายการในจุดนี้' }}</p>
        } @else {
          <ul class="cdd__list">
            @for (row of d.rows; track row.key) {
              <li>
                <button
                  type="button"
                  class="cdd__row"
                  [class.cdd__row--static]="!row.ticketId && !row.link"
                  [disabled]="!row.ticketId && !row.link"
                  (click)="openRow(row)"
                >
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
        @if (d.more; as more) {
          <div class="cdd__foot">
            <app-sf-button cssClass="e-outline e-small" type="button" (click)="go(more)">
              {{ more.label || 'ดูทั้งหมด' }}
            </app-sf-button>
          </div>
        }
      }
    </app-sf-dialog>
  `,
})
export class ChartDrillDialogComponent {
  protected readonly drill = inject(ChartDrillService);
  private readonly tickets = inject(TicketDetailService);
  private readonly router = inject(Router);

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
