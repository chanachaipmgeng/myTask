import { ChangeDetectionStrategy, Component, EventEmitter, Output, ViewChild, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import type { BellScope } from '../../../../../shared/domain/notifications';
import { BellService, type BellDigestGroup, type BellDigestRow } from '../../../core/bell';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { formatDateTime } from '../date-format';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';
import { badgeToneClass, type BadgeTone } from '../badge';

const SCOPE_LABEL: Record<BellScope, string> = { mine: 'งานของฉัน', team: 'ทีมที่ดูแล', all: 'ทั้งหมด' };
const GROUP_TONE: Record<BellDigestGroup['kind'], BadgeTone> = {
  'dispute-opened': 'warning',
  'dispute-resolved': 'info',
  'rubric-change': 'violet',
  'qa-bounce': 'danger',
  'policy-breach': 'danger',
  deadline: 'warning',
  overrun: 'coral',
  'policy-alert': 'info',
};
const ROW_STEP = 30;

/** Body of the AppBar bell drawer: a digest grouped by kind, then by ticket (P22-3 part 4). */
import { TicketAssigneeComponent } from '../ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-bell-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TicketAssigneeComponent, SfButtonComponent, FilterChipsComponent, SfMessageComponent, SfTextBoxComponent, ConfirmDialogComponent],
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
  /** Expanded group keys (groups start collapsed). */
  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  /** Rows shown per expanded group. */
  private readonly rowLimits = signal<ReadonlyMap<string, number>>(new Map());
  protected readonly formatTime = formatDateTime;

  protected readonly scopeOptions = computed<FilterChipOption[]>(() =>
    this.bell.scopes().map((id) => ({ id, label: SCOPE_LABEL[id] })),
  );

  /** Digest groups, narrowed to matching rows while searching. */
  protected readonly groups = computed<BellDigestGroup[]>(() => {
    const query = this.search().trim().toLowerCase();
    const digest = this.bell.digest();
    if (!query) return digest;
    const hit = (row: BellDigestRow) =>
      [row.ticketId ?? '', row.title, row.detail, ...row.notes.map((n) => n.body)].some((text) =>
        text.toLowerCase().includes(query),
      );
    return digest
      .map((group) => {
        const rows = group.rows.filter(hit);
        return {
          ...group,
          rows,
          total: group.source === 'message' ? rows.reduce((sum, row) => sum + row.notes.length, 0) : rows.length,
          unread: rows.reduce((sum, row) => sum + row.unread, 0),
        };
      })
      .filter((group) => group.rows.length > 0);
  });

  protected readonly searching = computed(() => this.search().trim() !== '');

  @ViewChild('markAllDialog') private markAllDialog?: ConfirmDialogComponent;

  protected toneClass(group: BellDigestGroup): string {
    return badgeToneClass(GROUP_TONE[group.kind] ?? 'secondary');
  }

  protected isExpanded(group: BellDigestGroup): boolean {
    return this.searching() || this.expanded().has(group.key);
  }

  protected toggle(group: BellDigestGroup): void {
    this.expanded.update((set) => {
      const next = new Set(set);
      if (next.has(group.key)) next.delete(group.key);
      else next.add(group.key);
      return next;
    });
  }

  protected visibleRows(group: BellDigestGroup): BellDigestRow[] {
    return group.rows.slice(0, this.rowLimits().get(group.key) ?? ROW_STEP);
  }

  protected showMore(group: BellDigestGroup): void {
    this.rowLimits.update((map) => new Map(map).set(group.key, (map.get(group.key) ?? ROW_STEP) + ROW_STEP));
  }

  protected onScope(value: string): void {
    this.rowLimits.set(new Map());
    this.bell.setScope(value as BellScope);
  }

  protected onSearch(value: string): void {
    this.rowLimits.set(new Map());
    this.search.set(value ?? '');
  }

  /** In-app page the row's newest message points to ('' when it has none). */
  protected linkOf(row: BellDigestRow): string {
    const link = row.notes[0]?.link ?? '';
    return link.startsWith('/') && !link.startsWith('//') ? link : '';
  }

  protected openRow(row: BellDigestRow): void {
    this.markRow(row);
    const link = this.linkOf(row);
    if (link) this.openLink.emit(link);
    else if (row.ticketId) this.openTicket.emit(row.ticketId);
  }

  /** The row's own「เปิดใบงาน」button: always the ticket detail, even when the row links to a page. */
  protected openTicketOf(row: BellDigestRow): void {
    if (!row.ticketId) return;
    this.markRow(row);
    this.openTicket.emit(row.ticketId);
  }

  protected markRow(row: BellDigestRow): void {
    for (const note of row.notes) {
      if (!note.readAt) void this.bell.markNotificationRead(note.id);
    }
    if (row.alert) void this.bell.markAlertRead(row.alert.id);
  }

  protected markGroup(group: BellDigestGroup): void {
    void this.bell.markGroupRead(group);
  }

  protected markAll(): void {
    this.markAllDialog?.open();
  }

  protected confirmMarkAll(): void {
    void this.bell.markAllRead();
  }
}
