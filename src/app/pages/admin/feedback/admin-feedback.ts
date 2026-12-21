import { pageCrumb, pageName } from '../../../core/page-name';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import {
  FEEDBACK_KIND_LABEL,
  FEEDBACK_STATUS_LABEL,
  FeedbackKind,
  FeedbackStatus,
  UserFeedback,
  formatFeedbackTime,
  isSafeAppRoute,
} from '../../../../../shared/domain/feedback';
import { ApiClient } from '../../../core/api-client';
import { ShellNotice } from '../../../core/shell-notice';
import { ViewportService } from '../../../core/viewport.service';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../../shared/sf/sf-grid/sf-grid';
import { BadgeTone, DataSourceNoticeComponent, FilterChipsComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent } from '../../../shared/ui';
import { DetailDrawerComponent } from '../../../shared/ui/detail-drawer/detail-drawer';

interface FeedbackGridRow extends UserFeedback {
  kindLabel: string;
  statusLabel: string;
  createdLabel: string;
  messagePreview: string;
}

function previewFeedbackMessage(message: string): string {
  const flat = message.replace(/\s+/g, ' ').trim();
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat;
}

const KIND_TONE: Record<string, BadgeTone> = {
  ปัญหา: 'danger',
  ข้อเสนอ: 'teal',
  คำถาม: 'info',
};

const STATUS_TONE: Record<string, BadgeTone> = {
  ใหม่: 'warning',
  อ่านแล้ว: 'info',
  ปิดแล้ว: 'success',
};

@Component({
  selector: 'app-admin-feedback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    DataSourceNoticeComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    FilterChipsComponent,
    SfGridComponent,
    DetailDrawerComponent,
  ],
  templateUrl: './admin-feedback.html',
  styles: `
    .feedback-message {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      margin: 0;
    }
    .feedback-meta {
      display: grid;
      gap: 10px;
      margin-bottom: 16px;
    }
    .feedback-meta dt {
      font-size: 12px;
      color: var(--muted, #64748b);
    }
    .feedback-meta dd {
      margin: 2px 0 0;
      font-weight: 650;
    }
  `,
})
export class AdminFeedbackPage implements OnInit {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly router = inject(Router);
  private readonly viewport = inject(ViewportService);

  protected readonly columns: SfGridColumn[] = [
    { field: 'createdLabel', headerText: 'เวลา', width: 180 },
    { field: 'personName', headerText: 'คน', width: 180, cellType: 'person', personIdField: 'personId' },
    { field: 'kindLabel', headerText: 'ชนิด', width: 110, textAlign: 'Center', cellType: 'badge', toneMap: KIND_TONE },
    { field: 'statusLabel', headerText: 'สถานะ', width: 120, textAlign: 'Center', cellType: 'badge', toneMap: STATUS_TONE },
    { field: 'route', headerText: 'หน้า', width: 180 },
    { field: 'messagePreview', headerText: 'ข้อความ', width: 280 },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'admin-user-feedback-v1',
    exportFileName: 'user-feedback',
  });

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly rows = signal<UserFeedback[]>([]);

  protected readonly feedbackStats = computed(() => {
    const list = this.rows();
    return {
      total: list.length,
      newCount: list.filter((r) => r.status === 'new').length,
      readCount: list.filter((r) => r.status === 'read').length,
      closedCount: list.filter((r) => r.status === 'closed').length,
    };
  });
  protected readonly kindFilter = signal<'all' | FeedbackKind>('all');
  protected readonly statusFilter = signal<'all' | FeedbackStatus>('all');
  protected readonly selected = signal<UserFeedback | null>(null);
  protected readonly drawerOpen = signal(false);

  protected readonly drawerWidth = computed(() => (this.viewport.isMobile() ? '100vw' : '520px'));

  protected readonly kindChips = computed(() => {
    const status = this.statusFilter();
    const base = this.rows().filter((row) => status === 'all' || row.status === status);
    const count = (kind: FeedbackKind) => base.filter((row) => row.kind === kind).length;
    return [
      { id: 'all', label: 'ทุกชนิด', count: base.length },
      { id: 'problem', label: 'ปัญหา', count: count('problem') },
      { id: 'suggestion', label: 'ข้อเสนอ', count: count('suggestion') },
      { id: 'question', label: 'คำถาม', count: count('question') },
    ];
  });

  protected readonly statusChips = computed(() => {
    const kind = this.kindFilter();
    const base = this.rows().filter((row) => kind === 'all' || row.kind === kind);
    const count = (status: FeedbackStatus) => base.filter((row) => row.status === status).length;
    return [
      { id: 'all', label: 'ทุกสถานะ', count: base.length },
      { id: 'new', label: 'ใหม่', count: count('new') },
      { id: 'read', label: 'อ่านแล้ว', count: count('read') },
      { id: 'closed', label: 'ปิดแล้ว', count: count('closed') },
    ];
  });

  protected readonly filtered = computed<FeedbackGridRow[]>(() => {
    const kind = this.kindFilter();
    const status = this.statusFilter();
    return this.rows()
      .filter((row) => (kind === 'all' || row.kind === kind) && (status === 'all' || row.status === status))
      .map((row) => ({
        ...row,
        kindLabel: FEEDBACK_KIND_LABEL[row.kind],
        statusLabel: FEEDBACK_STATUS_LABEL[row.status],
        createdLabel: formatFeedbackTime(row.createdAt),
        messagePreview: previewFeedbackMessage(row.message),
      }));
  });

  ngOnInit(): void {
    void this.reload();
  }

  protected setKind(value: string): void {
    if (value === 'all' || value === 'problem' || value === 'suggestion' || value === 'question') {
      this.kindFilter.set(value);
    }
  }

  protected setStatusFilter(value: string): void {
    if (value === 'all' || value === 'new' || value === 'read' || value === 'closed') {
      this.statusFilter.set(value);
    }
  }

  protected onRowSelected(args: { data?: unknown }): void {
    const raw = Array.isArray(args.data) ? args.data[0] : args.data;
    if (!raw || typeof raw !== 'object' || !('id' in raw)) return;
    const row = raw as FeedbackGridRow;
    this.selected.set(row);
    this.drawerOpen.set(true);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  protected kindLabel(kind: FeedbackKind): string {
    return FEEDBACK_KIND_LABEL[kind];
  }

  protected statusLabel(status: FeedbackStatus): string {
    return FEEDBACK_STATUS_LABEL[status];
  }

  protected whenLabel(row: UserFeedback): string {
    return formatFeedbackTime(row.createdAt);
  }

  protected canOpenRoute(route: string): boolean {
    return isSafeAppRoute(route);
  }

  protected openRoute(route: string): void {
    if (!isSafeAppRoute(route)) return;
    this.drawerOpen.set(false);
    void this.router.navigateByUrl(route);
  }

  protected async setStatus(status: FeedbackStatus): Promise<void> {
    const current = this.selected();
    if (!current || current.status === status || this.saving()) return;
    this.saving.set(true);
    try {
      const result = await this.api.updateUserFeedbackStatus(current.id, status);
      const next = result.feedback;
      this.rows.update((list) => list.map((row) => (row.id === next.id ? next : row)));
      this.selected.set(next);
      this.notice.success(`บันทึกสถานะ ${FEEDBACK_STATUS_LABEL[status]}`);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'เปลี่ยนสถานะไม่สำเร็จ';
      this.notice.error(text);
    } finally {
      this.saving.set(false);
    }
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      const result = await this.api.listUserFeedback();
      this.rows.set(result.feedback ?? []);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'โหลดความเห็นไม่สำเร็จ';
      this.notice.error(text);
    } finally {
      this.loading.set(false);
    }
  }
}
