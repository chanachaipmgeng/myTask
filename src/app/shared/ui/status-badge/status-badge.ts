import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { PROJECT_STAGE_COLUMNS } from '../../../../../shared/domain/project-work';
import { BadgeTone, badgeToneClass, resolveBadgeTone, workflowStatusToneMap } from '../badge';

/** Workflow statuses read the same as the board columns (Backlog → งานรอจัด …). */
const WORKFLOW_STATUS_LABEL = new Map<string, string>([
  ...PROJECT_STAGE_COLUMNS.map((c) => [c.status, c.label] as [string, string]),
  ['Blocked', 'ติดบล็อก'],
]);

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span [class]="cssClass">{{ displayLabel }}</span>`,
  styles: [
    `
      :host {
        display: inline-flex;
        max-width: 100%;
      }
      span {
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `,
  ],
})
export class StatusBadgeComponent {
  @Input() label = '';
  @Input() tone: BadgeTone = 'info';
  @Input() pill = true;
  /** ถ้าส่ง value + toneMap จะคำนวณ tone อัตโนมัติ */
  @Input() value: string | boolean | null = null;
  @Input() toneMap: Record<string, BadgeTone> | null = null;

  protected get resolvedTone(): BadgeTone {
    if (this.value != null || this.toneMap) {
      return resolveBadgeTone(this.value, this.toneMap, this.tone);
    }
    return this.tone;
  }

  protected get cssClass(): string {
    return badgeToneClass(this.resolvedTone, this.pill);
  }

  protected get displayLabel(): string {
    if (this.label) {
      return this.label;
    }
    if (this.value == null) {
      return '';
    }
    const raw = String(this.value);
    return this.toneMap === workflowStatusToneMap ? (WORKFLOW_STATUS_LABEL.get(raw) ?? raw) : raw;
  }
}
