import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { ApiClient } from '../../../core/api-client';
import { ShellNotice } from '../../../core/shell-notice';
import type { TimeEntryOptionsResponse } from '../../../../../shared/domain/ticket-writes';
import { todayInBangkok } from '../../../../../shared/domain/workflow';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfDatePickerComponent } from '../../sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfNumberComponent } from '../../sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { FormFieldComponent } from '../form-field/form-field';

/** Logs hours on one ticket in myProject, under the name of the person signed in. */
@Component({
  selector: 'app-ticket-time-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormFieldComponent,
    SfButtonComponent,
    SfDatePickerComponent,
    SfDropdownComponent,
    SfNumberComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './ticket-time-form.html',
  styleUrl: './ticket-time-form.scss',
})
export class TicketTimeFormComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  readonly ticketId = input.required<string>();
  /** The day the hours were worked, when the page around the form already knows it. */
  readonly day = input('');
  /** Emitted after the hours are saved so the drawer can reload the ticket. */
  readonly saved = output<void>();

  protected readonly options = signal<TimeEntryOptionsResponse | null>(null);
  protected readonly error = signal('');
  protected readonly saving = signal(false);
  protected readonly hours = signal(1);
  protected readonly spentOn = linkedSignal(() => this.day() || todayInBangkok());
  protected readonly comment = signal('');
  protected readonly activityId = signal<string | null>(null);
  protected readonly activityItems = computed(() =>
    (this.options()?.activities ?? []).map((a) => ({ text: a.name, value: String(a.id) })),
  );
  protected readonly canSave = computed(
    () => !this.saving() && !!this.options()?.loggedAs && this.hours() > 0 && this.hours() <= 24 && !!this.spentOn(),
  );

  constructor() {
    queueMicrotask(() => void this.load());
  }

  private async load(): Promise<void> {
    try {
      const res = await this.api.getTimeEntryOptions(this.ticketId());
      this.options.set(res);
      this.activityId.set(res.defaultActivityId ? String(res.defaultActivityId) : null);
      if (!res.ok) this.error.set(res.message ?? 'โหลดประเภทงานไม่สำเร็จ');
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    }
  }

  protected async submit(): Promise<void> {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const hours = this.hours();
      const res = await this.api.createTimeEntry(this.ticketId(), {
        hours,
        spentOn: this.spentOn(),
        comment: this.comment().trim() || undefined,
        activityId: Number(this.activityId()) || undefined,
      });
      if (!res.ok) {
        this.error.set(res.message ?? 'ลงเวลาไม่สำเร็จ');
        return;
      }
      this.notice.success(`ลง ${hours} ชม. ในชื่อ ${this.options()?.loggedAs} แล้ว`, 'ลงเวลาแล้ว');
      this.comment.set('');
      this.saved.emit();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : String(err));
    } finally {
      this.saving.set(false);
    }
  }
}
