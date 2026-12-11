import { ChangeDetectionStrategy, Component, ViewChild, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import {
  FEEDBACK_KIND_LABEL,
  FEEDBACK_KINDS,
  FeedbackKind,
  normalizeFeedbackMessage,
  normalizeFeedbackRoute,
} from '../../../../../shared/domain/feedback';
import { ApiClient } from '../../../core/api-client';
import { ShellNotice } from '../../../core/shell-notice';
import { SfDialogComponent } from '../../sf/sf-dialog/sf-dialog';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { FilterChipsComponent } from '../filter-chips/filter-chips';
import { FormFieldComponent } from '../form-field/form-field';

@Component({
  selector: 'app-feedback-compose',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, SfDialogComponent, SfTextBoxComponent, FilterChipsComponent, FormFieldComponent],
  templateUrl: './feedback-compose.html',
})
export class FeedbackComposeComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  @ViewChild(SfDialogComponent) private dialog?: SfDialogComponent;

  protected readonly kindOptions = FEEDBACK_KINDS.map((id) => ({ id, label: FEEDBACK_KIND_LABEL[id] }));
  protected readonly kind = signal<FeedbackKind>('problem');
  protected readonly route = signal('/');
  protected readonly message = signal('');
  protected readonly sending = signal(false);
  protected readonly formKey = signal(0);

  open(url: string): void {
    this.kind.set('problem');
    this.route.set(normalizeFeedbackRoute(url) ?? '/');
    this.message.set('');
    this.formKey.update((value) => value + 1);
    this.dialog?.open();
  }

  protected close(): void {
    this.dialog?.close();
  }

  protected onKind(value: string): void {
    if (value === 'problem' || value === 'suggestion' || value === 'question') {
      this.kind.set(value);
    }
  }

  protected async submit(): Promise<void> {
    if (this.sending()) return;
    const message = normalizeFeedbackMessage(this.message());
    if (!message) {
      this.notice.warning('พิมพ์ข้อความก่อนส่ง');
      return;
    }
    const route = normalizeFeedbackRoute(this.route());
    if (!route) {
      this.notice.warning('ไม่พบหน้าที่เปิดอยู่');
      return;
    }
    this.sending.set(true);
    try {
      await this.api.createUserFeedback({ kind: this.kind(), message, route });
      this.notice.success('ส่งความเห็นแล้ว ขอบคุณที่ช่วยปรับปรุงระบบ');
      this.close();
    } catch (error) {
      const text = error instanceof Error ? error.message : 'ส่งความเห็นไม่สำเร็จ';
      this.notice.error(text);
    } finally {
      this.sending.set(false);
    }
  }
}
