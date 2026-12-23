import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { canAssignWork } from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { AssigneeChangeService } from '../../../core/assignee-change.service';
import { ShellNotice } from '../../../core/shell-notice';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { interruptEdits } from '../../../../../shared/domain/interrupts';
import type { Ticket } from '../../../../../shared/domain/models';
import type { OpFieldEdits } from '../../../../../shared/domain/op-fields';
import type { TicketStatusOptionsResponse } from '../../../../../shared/domain/ticket-writes';
import { PROJECT_STAGE_COLUMNS } from '../../../../../shared/domain/project-work';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { AssigneeButtonComponent } from '../assignee-button/assignee-button';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';
import { DateOnlyPipe } from '../date-format';
import { FormFieldComponent } from '../form-field/form-field';
import { TicketOpFieldsEditorComponent } from '../ticket-op-fields-editor/ticket-op-fields-editor';
import { TicketTimeFormComponent } from '../ticket-time-form/ticket-time-form';

type Panel = 'status' | 'time' | 'dates' | 'interrupt' | 'people';

/** Everyday changes on a myProject ticket, saved to myProject from the top of the ticket drawer. */
@Component({
  selector: 'app-ticket-quick-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    ConfirmDialogComponent,
    DateOnlyPipe,
    FormFieldComponent,
    SfButtonComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
    TicketOpFieldsEditorComponent,
    TicketTimeFormComponent,
  ],
  templateUrl: './ticket-quick-actions.html',
  styleUrl: './ticket-quick-actions.scss',
})
export class TicketQuickActionsComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly assignee = inject(AssigneeChangeService);

  readonly ticket = input.required<Ticket>();
  /** Emitted after a successful save so the drawer can reload the ticket. */
  readonly saved = output<void>();

  private readonly statusDialog = viewChild<ConfirmDialogComponent>('statusDlg');
  private readonly interruptDialog = viewChild<ConfirmDialogComponent>('interruptDlg');

  protected readonly canPlan = canAssignWork;
  /** Same people the server accepts: leads and above, or someone working on the ticket. */
  protected readonly canWork = computed(() => {
    const t = this.ticket();
    const self = this.workspace.selfPersonId();
    return (
      canAssignWork() ||
      (!!self && [t.assigneeId, t.programmerId, t.currentAssigneeId, t.qaAssigneeId].includes(self))
    );
  });

  protected readonly panel = signal<Panel | null>(
    inject(TicketDetailService).takeStartAction() === 'people' && canAssignWork() ? 'people' : null,
  );
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly dateKeys = ['startDate', 'dueDate', 'policyDate'] as const;
  protected readonly ownerKeys = ['programmer', 'assignee'] as const;

  protected readonly statusOptions = signal<TicketStatusOptionsResponse | null>(null);
  protected readonly statusId = signal<string | null>(null);
  protected readonly statusItems = computed(() =>
    (this.statusOptions()?.choices ?? []).map((c) => ({
      text: c.name,
      value: String(c.id),
      stage: PROJECT_STAGE_COLUMNS.find((col) => col.status === c.stage)?.label ?? 'ยังไม่ได้จับคู่ขั้นงาน',
    })),
  );
  protected readonly pickedStatus = computed(
    () => this.statusOptions()?.choices.find((c) => String(c.id) === this.statusId()) ?? null,
  );
  protected readonly statusMessage = computed(
    () => `${this.ticket().id} จะเปลี่ยนจาก "${this.ticket().opStatus ?? '-'}" เป็น "${this.pickedStatus()?.name ?? '-'}" บน myProject`,
  );

  protected readonly interruptText = signal('');
  protected readonly interruptPlan = computed(() => interruptEdits(this.interruptText(), this.ticket().opId ?? 0));
  private readonly pendingInterrupt = signal<OpFieldEdits | null>(null);
  protected readonly interruptMessage = signal('');

  protected toggle(panel: Panel): void {
    this.error.set('');
    if (this.panel() === panel) {
      this.panel.set(null);
      return;
    }
    this.panel.set(panel);
    if (panel === 'status') void this.loadStatuses();
    if (panel === 'interrupt') this.interruptText.set((this.ticket().interruptedBy ?? []).join(', '));
  }

  protected close(): void {
    this.panel.set(null);
  }

  protected onSaved(): void {
    this.panel.set(null);
    this.saved.emit();
  }

  private async loadStatuses(): Promise<void> {
    this.statusOptions.set(null);
    this.statusId.set(null);
    try {
      const res = await this.api.getOpStatusOptions(this.ticket().id);
      this.statusOptions.set(res);
      if (!res.ok) this.error.set(res.message ?? 'โหลดสถานะไม่สำเร็จ');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  protected askStatus(): void {
    if (this.pickedStatus()) this.statusDialog()?.open();
  }

  protected async saveStatus(): Promise<void> {
    const picked = this.pickedStatus();
    if (!picked || this.busy()) return;
    await this.run(async () => {
      const res = await this.api.changeOpStatus(this.ticket().id, picked.id);
      if (!res.ok) return res.message ?? 'เปลี่ยนสถานะไม่สำเร็จ';
      this.notice.success(`${this.ticket().id} เป็น "${picked.name}" แล้ว`, 'เปลี่ยนสถานะแล้ว');
      return null;
    });
  }

  protected askInterrupt(): void {
    const plan = this.interruptPlan();
    if (!plan.ok) {
      this.error.set(plan.message);
      return;
    }
    this.error.set('');
    this.pendingInterrupt.set(plan.edits);
    this.interruptMessage.set(`บันทึกว่า ${this.ticket().id} ถูก ${plan.ids.join(', ')} แทรก ลงใน myProject`);
    this.interruptDialog()?.open();
  }

  protected askClearInterrupt(): void {
    this.error.set('');
    this.pendingInterrupt.set({ effectFromImmediate: false, immediateId: null });
    this.interruptMessage.set(`ล้างข้อมูลงานด่วนแทรกของ ${this.ticket().id} ใน myProject`);
    this.interruptDialog()?.open();
  }

  protected async saveInterrupt(): Promise<void> {
    const edits = this.pendingInterrupt();
    if (!edits || this.busy()) return;
    await this.run(async () => {
      const res = await this.api.saveOpFields(this.ticket().id, edits);
      if (!res.ok) return res.errors?.length ? res.errors.join(' · ') : (res.message ?? 'บันทึกไม่สำเร็จ');
      this.notice.success(edits.effectFromImmediate ? 'บันทึกงานด่วนแทรกแล้ว' : 'ล้างข้อมูลงานด่วนแทรกแล้ว', this.ticket().id);
      return null;
    });
  }

  /** Runs one save: shows the returned message when it failed, closes the panel and reloads when it worked. */
  private async run(save: () => Promise<string | null>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const failed = await save();
      if (failed) this.error.set(failed);
      else this.onSaved();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.busy.set(false);
    }
  }
}
