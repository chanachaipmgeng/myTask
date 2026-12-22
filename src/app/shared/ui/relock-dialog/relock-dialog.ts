import { ChangeDetectionStrategy, Component, input, output, signal, viewChild } from '@angular/core';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';
import { FormFieldComponent } from '../form-field/form-field';

/** Admin-only step before replacing the stored scores of a locked period: asks for the reason. */
@Component({
  selector: 'app-relock-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ConfirmDialogComponent, FormFieldComponent, SfTextBoxComponent],
  template: `
    <app-confirm-dialog
      dialogId="relockPeriodDialog"
      header="แทนที่คะแนนที่ล็อกไว้"
      [message]="message()"
      confirmLabel="แทนที่คะแนน"
      confirmCssClass="e-warning"
      width="480px"
      [confirmDisabled]="!reason().trim()"
      (confirmed)="confirmed.emit(reason().trim())"
    >
      <app-form-field label="เหตุผล (จำเป็น)" hint="เก็บในประวัติ Audit พร้อมดัชนีเดิมของทุกคน">
        <!-- A new textbox per opening, so the last reason is never sent again by accident. -->
        @for (round of [openings()]; track round) {
          <app-sf-textbox
            [multiline]="true"
            [rows]="2"
            placeholder="เช่น แก้เวลาใช้จริงที่ลงผิดก่อนปิดงวด"
            (valueInput)="reason.set($event)"
            (valueChange)="reason.set($event)"
          />
        }
      </app-form-field>
    </app-confirm-dialog>
  `,
})
export class RelockDialogComponent {
  readonly periodText = input.required<string>();
  readonly confirmed = output<string>();
  protected readonly reason = signal('');
  protected readonly openings = signal(0);
  private readonly dialog = viewChild.required(ConfirmDialogComponent);

  protected message(): string {
    return `งวด ${this.periodText()} ล็อกไว้แล้ว ถ้าแทนที่ คะแนนของทุกคนในงวดนี้จะเป็นค่าที่คำนวณตอนนี้ รวมใบที่ถูกแก้หรือเปิดซ้ำหลังล็อก`;
  }

  open(): void {
    this.reason.set('');
    this.openings.update((n) => n + 1);
    this.dialog().open();
  }
}
