import { ChangeDetectionStrategy, Component, ViewChild, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import {
  ApiClient,
  OutboxFilter,
  OutboxMessage,
  OutboxSummary,
  WebhookDelivery,
} from '../../../core/api-client';
import { canEditAdmin } from '../../../core/admin-settings';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../../shared/sf/sf-message/sf-message';
import { ConfirmDialogComponent } from '../../../shared/ui/confirm-dialog/confirm-dialog';
import { formatDateTime } from '../../../shared/ui/date-format';
import {
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  SectionCardComponent,
} from '../../../shared/ui';
import type { BadgeTone } from '../../../shared/ui/badge';

/** Thai label for an outbox `source` (who queued the message). */
export function outboxSourceLabel(source: string): string {
  if (source === 'teams.digest') return 'สรุปรายวัน';
  if (source === 'teams.alerts') return 'ส่งแจ้งเตือน (ปุ่ม)';
  if (source === 'handoff.ping') return 'Ping งานค้าง';
  if (source === 'ai.briefing') return 'AI Briefing';
  if (source === 'event.dispute') return 'ขอทบทวนคะแนน';
  if (source === 'event.rubric') return 'คำขอแก้เกณฑ์';
  if (source === 'event.qa-bounce') return 'ตีกลับจาก QA';
  if (source.startsWith('ops.')) return `แจ้งเตือนระบบ · ${source.slice(4)}`;
  return source;
}

const OUTBOX_STATUS_LABEL: Record<OutboxMessage['status'], string> = {
  pending: 'รอส่งซ้ำ',
  dead: 'ส่งไม่สำเร็จ',
  sent: 'ส่งแล้ว',
};
const WEBHOOK_STATUS_LABEL: Record<WebhookDelivery['status'], string> = {
  received: 'รับแล้ว',
  processed: 'ประมวลผลแล้ว',
  ignored: 'ข้าม (ซ้ำ/ไม่เกี่ยว)',
  failed: 'ล้มเหลว',
};
const STATUS_TONE: Record<string, BadgeTone> = {
  รอส่งซ้ำ: 'warning',
  ส่งไม่สำเร็จ: 'danger',
  ส่งแล้ว: 'success',
  รับแล้ว: 'info',
  ประมวลผลแล้ว: 'success',
  'ข้าม (ซ้ำ/ไม่เกี่ยว)': 'secondary',
  ล้มเหลว: 'danger',
};

/**
 * Admin view of message delivery (Enterprise P2 #17 screen): Teams messages waiting in the
 * outbox or given up, with retry, and the latest inbound GitLab webhooks.
 */
@Component({
  selector: 'app-ops-delivery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    SectionCardComponent,
    SfGridComponent,
    SfMessageComponent,
  ],
  templateUrl: './ops-delivery.html',
})
export class OpsDeliveryComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly scorecard = inject(ScorecardService);

  @ViewChild('retryAllDialog') private retryAllDialog?: ConfirmDialogComponent;

  protected readonly canEdit = canEditAdmin;
  protected readonly summary = signal<OutboxSummary | null>(null);
  protected readonly messages = signal<OutboxMessage[]>([]);
  protected readonly deliveries = signal<WebhookDelivery[]>([]);
  protected readonly filter = signal<OutboxFilter>('open');
  protected readonly loading = signal(true);
  protected readonly busyId = signal<number | null>(null);
  protected readonly retryingAll = signal(false);
  protected readonly loadError = signal('');

  protected readonly filterOptions = computed<FilterChipOption[]>(() => {
    const s = this.summary()?.outbox;
    return [
      { id: 'open', label: 'ค้างอยู่', count: s ? s.pending + s.dead : null },
      { id: 'pending', label: 'รอส่งซ้ำ', count: s?.pending ?? null },
      { id: 'dead', label: 'ส่งไม่สำเร็จ', count: s?.dead ?? null },
      { id: 'sent', label: 'ส่งแล้ว (ล่าสุด)' },
    ];
  });

  private readonly teamName = computed(() => {
    const names = new Map(this.scorecard.teams().map((t) => [t.id, t.name]));
    return (id: string | null) => (id ? (names.get(id) ?? id) : 'ช่องกลาง');
  });

  protected readonly outboxRows = computed(() => {
    const name = this.teamName();
    return this.messages().map((m) => ({
      ...m,
      statusLabel: OUTBOX_STATUS_LABEL[m.status] ?? m.status,
      sourceLabel: outboxSourceLabel(m.source),
      destination: name(m.teamId),
      when: formatDateTime(m.status === 'sent' ? m.sentAt : m.createdAt),
      next: m.status === 'pending' ? formatDateTime(m.nextAttemptAt) : '—',
      error: m.lastError ?? '—',
    }));
  });

  protected readonly webhookRows = computed(() =>
    this.deliveries().map((d) => ({
      ...d,
      statusLabel: WEBHOOK_STATUS_LABEL[d.status] ?? d.status,
      when: formatDateTime(d.receivedAt),
      eventLabel: d.event ?? '—',
      error: d.error ?? '—',
    })),
  );

  protected readonly oldestPending = computed(() => {
    const at = this.summary()?.outbox.oldestPendingAt;
    return at ? formatDateTime(at) : '';
  });

  protected readonly outboxColumns: SfGridColumn[] = [
    { field: 'id', headerText: '#', width: 80, textAlign: 'Right' },
    { field: 'when', headerText: 'เวลา', width: 150 },
    { field: 'statusLabel', headerText: 'สถานะ', width: 130, cellType: 'badge', toneMap: STATUS_TONE },
    { field: 'sourceLabel', headerText: 'ประเภท', width: 170 },
    { field: 'destination', headerText: 'ปลายทาง', width: 170 },
    { field: 'attempts', headerText: 'ครั้งที่ลอง', width: 100, textAlign: 'Right' },
    { field: 'next', headerText: 'ลองครั้งถัดไป', width: 150 },
    { field: 'error', headerText: 'ข้อผิดพลาดล่าสุด', width: 260 },
    { field: 'preview', headerText: 'ข้อความ', width: 320 },
    { field: 'action', headerText: '', width: 110, templateKey: 'action', allowSorting: false },
  ];
  protected readonly outboxGridOptions: SfGridOptions = listGridOptions({
    id: 'ops-outbox-grid-v1',
    height: '360px',
    pageSize: 25,
  });

  protected readonly webhookColumns: SfGridColumn[] = [
    { field: 'when', headerText: 'รับเมื่อ', width: 150 },
    { field: 'source', headerText: 'แหล่ง', width: 100 },
    { field: 'eventLabel', headerText: 'เหตุการณ์', width: 180 },
    { field: 'statusLabel', headerText: 'สถานะ', width: 160, cellType: 'badge', toneMap: STATUS_TONE },
    { field: 'deliveryId', headerText: 'Delivery ID', width: 260, cellType: 'code' },
    { field: 'error', headerText: 'ข้อผิดพลาด', width: 260 },
  ];
  protected readonly webhookGridOptions: SfGridOptions = listGridOptions({
    id: 'ops-webhook-grid-v1',
    height: '300px',
    pageSize: 25,
  });

  constructor() {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const [summary, outbox, webhooks] = await Promise.all([
        this.api.getOutboxSummary(),
        this.api.listOutbox(this.filter()),
        this.api.listWebhookDeliveries(),
      ]);
      this.summary.set(summary);
      this.messages.set(outbox.messages ?? []);
      this.deliveries.set(webhooks.deliveries ?? []);
    } catch (err) {
      this.loadError.set(err instanceof Error ? err.message : 'โหลดคิวส่งข้อความไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }

  protected async setFilter(id: string): Promise<void> {
    if (id !== 'open' && id !== 'pending' && id !== 'dead' && id !== 'sent') return;
    this.filter.set(id);
    try {
      const outbox = await this.api.listOutbox(id);
      this.messages.set(outbox.messages ?? []);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'โหลดรายการไม่สำเร็จ');
    }
  }

  protected canRetry(row: { status: string }): boolean {
    return this.canEdit() && (row.status === 'dead' || row.status === 'pending');
  }

  protected async retry(row: { id: number }): Promise<void> {
    if (!this.canEdit() || this.busyId() !== null) return;
    this.busyId.set(row.id);
    try {
      await this.api.retryOutboxMessage(row.id);
      this.notice.success(`ใส่ข้อความ #${row.id} กลับเข้าคิวแล้ว ระบบจะส่งภายใน 1 นาที`);
      await this.refresh();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ส่งซ้ำไม่สำเร็จ');
    } finally {
      this.busyId.set(null);
    }
  }

  protected askRetryAll(): void {
    this.retryAllDialog?.open();
  }

  protected async retryAll(): Promise<void> {
    if (!this.canEdit() || this.retryingAll()) return;
    this.retryingAll.set(true);
    try {
      const res = await this.api.retryDeadOutbox();
      this.notice.success(
        res.requeued > 0 ? `ใส่กลับเข้าคิว ${res.requeued} ข้อความ ระบบจะทยอยส่งภายใน 1 นาที` : 'ไม่มีข้อความที่ส่งไม่สำเร็จ',
      );
      await this.refresh();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ส่งซ้ำไม่สำเร็จ');
    } finally {
      this.retryingAll.set(false);
    }
  }
}
