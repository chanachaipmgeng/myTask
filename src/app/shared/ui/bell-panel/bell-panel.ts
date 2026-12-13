import { ChangeDetectionStrategy, Component, EventEmitter, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import type { TicketAlert } from '../../../../../shared/domain/alerts';
import type { AppNotification, BellScope } from '../../../../../shared/domain/notifications';
import { NOTIFICATION_KIND_LABEL } from '../../../../../shared/domain/notifications';
import { BellService } from '../../../core/bell';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { formatDateTime } from '../date-format';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';
import { SectionCardComponent } from '../section-card/section-card';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';
import { badgeToneClass, type BadgeTone } from '../badge';

const SCOPE_LABEL: Record<BellScope, string> = { mine: 'งานของฉัน', team: 'ทีมที่ดูแล', all: 'ทั้งหมด' };
const KIND_TONE: Record<AppNotification['kind'], BadgeTone> = {
  'dispute-opened': 'warning',
  'rubric-change': 'violet',
  'qa-bounce': 'danger',
};
const KIND_CLASS = Object.fromEntries(
  Object.entries(KIND_TONE).map(([kind, tone]) => [kind, badgeToneClass(tone)]),
) as Record<AppNotification['kind'], string>;

/** Body of the AppBar bell drawer (P22-3 part 4). */
@Component({
  selector: 'app-bell-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, FilterChipsComponent, SectionCardComponent, SfMessageComponent, SfTextBoxComponent, ConfirmDialogComponent],
  templateUrl: './bell-panel.html',
  styleUrl: './bell-panel.scss',
})
export class BellPanelComponent {
  protected readonly bell = inject(BellService);

  /** Ticket id to open in the detail drawer. */
  @Output() readonly openTicket = new EventEmitter<string>();
  /** In-app route to open (e.g. /quality/disputes). */
  @Output() readonly openLink = new EventEmitter<string>();

  protected readonly search = signal('');
  protected readonly renderLimit = signal(50);
  protected readonly kindLabel = NOTIFICATION_KIND_LABEL;
  protected readonly kindClass = KIND_CLASS;
  protected readonly formatTime = formatDateTime;

  protected readonly scopeOptions = computed<FilterChipOption[]>(() =>
    this.bell.scopes().map((id) => ({ id, label: SCOPE_LABEL[id] })),
  );

  protected readonly filteredAlerts = computed(() => {
    const query = this.search().trim().toLowerCase();
    const alerts = this.bell.alerts();
    if (!query) return alerts;
    return alerts.filter(
      (a) =>
        a.ticketId.toLowerCase().includes(query) ||
        a.message.toLowerCase().includes(query) ||
        a.shortLabel.toLowerCase().includes(query),
    );
  });

  protected readonly groupedAlerts = computed(() => {
    const groups = new Map<string, TicketAlert[]>();
    for (const alert of this.filteredAlerts()) {
      const key = alert.ticketId || alert.id;
      const list = groups.get(key) ?? [];
      list.push(alert);
      groups.set(key, list);
    }
    return [...groups.entries()].map(([ticketId, alerts]) => ({ ticketId, alerts }));
  });

  protected readonly visibleAlerts = computed(() => this.groupedAlerts().slice(0, this.renderLimit()));
  @ViewChild('markAllDialog') private markAllDialog?: ConfirmDialogComponent;

  protected onScope(value: string): void {
    this.renderLimit.set(50);
    this.bell.setScope(value as BellScope);
  }

  protected onSearch(value: string): void {
    this.renderLimit.set(50);
    this.search.set(value ?? '');
  }

  protected showMore(): void {
    this.renderLimit.update((n) => n + 50);
  }

  protected openNotification(item: AppNotification): void {
    void this.bell.markNotificationRead(item.id);
    if (item.link && item.link.startsWith('/') && !item.link.startsWith('//')) this.openLink.emit(item.link);
    else if (item.ticketId) this.openTicket.emit(item.ticketId);
  }

  protected openAlert(alert: TicketAlert): void {
    void this.bell.markAlertRead(alert.id);
    if (alert.ticketId) this.openTicket.emit(alert.ticketId);
  }

  protected markAlert(alert: TicketAlert): void {
    void this.bell.markAlertRead(alert.id);
  }

  protected markAll(): void {
    this.markAllDialog?.open();
  }

  protected confirmMarkAll(): void {
    void this.bell.markAllRead();
  }

  protected markGroup(alerts: TicketAlert[]): void {
    for (const alert of alerts) {
      if (!this.bell.isAlertRead(alert.id)) void this.bell.markAlertRead(alert.id);
    }
  }
}
