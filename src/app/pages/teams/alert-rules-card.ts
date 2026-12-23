import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AlertRules, alertRules, canEditAdmin, setAlertRules } from '../../core/admin-settings';
import { ApiClient } from '../../core/api-client';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfNumberComponent } from '../../shared/sf/sf-number/sf-number';
import { SectionCardComponent } from '../../shared/ui';
import { FormFieldComponent } from '../../shared/ui/form-field/form-field';

/** What the system warns about by itself and what it posts to Teams. Admins edit it, others read it. */
@Component({
  selector: 'app-alert-rules-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormFieldComponent, SectionCardComponent, SfCheckboxComponent, SfDropdownComponent, SfNumberComponent],
  templateUrl: './alert-rules-card.html',
})
export class AlertRulesCardComponent {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);

  protected readonly rules = alertRules;
  protected readonly canEdit = canEditAdmin;
  protected readonly digestHourOptions = Array.from({ length: 24 }, (_, h) => ({
    text: `${String(h).padStart(2, '0')}:05 น.`,
    value: String(h),
  }));

  protected onDigestHour(value: string): void {
    const hour = Number(value);
    if (Number.isInteger(hour)) this.change({ digestHour: hour });
  }

  protected onOverrunLimit(value: number | null): void {
    if (typeof value === 'number' && Number.isFinite(value)) this.change({ overrunLimit: value });
  }

  protected change(patch: Partial<AlertRules>): void {
    if (!setAlertRules({ ...alertRules(), ...patch }) || !this.scorecard.usingApi()) return;
    this.api.saveSettings({ alertRules: alertRules() }).then(
      () => this.notice.success('บันทึกกฎแจ้งเตือนแล้ว'),
      () => this.notice.error('บันทึกกฎแจ้งเตือนไม่สำเร็จ'),
    );
  }
}
