import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { TicketAssigneeResponse } from '../../../../../shared/domain/ticket-owner';
import { WORKFLOW_STATUS_LABEL_TH } from '../../../../../shared/domain/project-work';
import { ApiClient } from '../../../core/api-client';
import { AssigneeChangeService } from '../../../core/assignee-change.service';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfDialogComponent } from '../../sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';
import { FormFieldComponent } from '../form-field/form-field';

/** Hands a ticket on to another member of its myProject project. One dialog in the shell, shared by every page. */
@Component({
  selector: 'app-assignee-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormFieldComponent, SfButtonComponent, SfDialogComponent, SfDropdownComponent, SfMessageComponent],
  templateUrl: './assignee-dialog.html',
})
export class AssigneeDialogComponent {
  protected readonly change = inject(AssigneeChangeService);
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly scorecard = inject(ScorecardService);

  protected readonly info = signal<TicketAssigneeResponse | null>(null);
  protected readonly picked = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  protected readonly holder = computed(() => {
    const info = this.info();
    if (!info || info.currentId === null) return 'ยังไม่มี';
    return info.people.find((p) => p.id === info.currentId)?.name ?? 'ยังไม่มี';
  });
  protected readonly choices = computed(() => {
    const info = this.info();
    return (info?.people ?? []).filter((p) => p.id !== info?.currentId).map((p) => ({ text: p.name, value: String(p.id) }));
  });
  protected readonly statusLabel = computed(() => {
    const raw = (this.info()?.status ?? '').replace(/^\*+/, '').trim();
    return (WORKFLOW_STATUS_LABEL_TH as Record<string, string>)[raw] ?? (raw || '—');
  });

  constructor() {
    effect(() => {
      const id = this.change.ticketId();
      untracked(() => {
        this.info.set(null);
        this.picked.set(null);
        this.error.set('');
        if (id) void this.load(id);
      });
    });
  }

  private async load(id: string): Promise<void> {
    let info: TicketAssigneeResponse | null = null;
    let error = '';
    try {
      info = await this.api.getTicketAssignee(id);
      if (!info.ok) error = info.message ?? 'โหลดรายชื่อไม่สำเร็จ';
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    // Closed, or opened for another ticket, while the names were loading.
    if (this.change.ticketId() !== id) return;
    this.info.set(info);
    this.error.set(error);
  }

  protected async save(): Promise<void> {
    const id = this.change.ticketId();
    const picked = this.picked();
    if (!id || !picked || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const res = await this.api.changeTicketAssignee(id, Number(picked));
      if (!res.ok) {
        this.error.set(res.message ?? 'เปลี่ยน Assignee ไม่สำเร็จ');
        return;
      }
      this.notice.success(`${id} อยู่ที่ ${res.assigneeName} แล้ว`, 'เปลี่ยน Assignee แล้ว');
      this.change.close();
      this.change.markSaved();
      void this.scorecard.reloadFromApi();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.busy.set(false);
    }
  }
}
