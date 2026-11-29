import type { TimelineItemModel } from '@syncfusion/ej2-angular-layouts';
import type { DeliveryTimelineItem } from '../../../shared/domain/delivery-timeline';

export * from '../../../shared/domain/delivery-timeline';

/** แปลง milestone ส่งมอบเป็นรายการของ `app-sf-timeline` ให้บอร์ดกับ drawer ใช้ชุดเดียวกัน */
export function toDeliveryTimelineModels(steps: readonly DeliveryTimelineItem[]): TimelineItemModel[] {
  return steps.map((step) => ({
    content: step.title,
    oppositeContent: step.atLabel,
    dotCss: `e-icons ${step.dotCss}`,
    cssClass: `delivery-timeline__item is-${step.tone}`,
    disabled: step.tone === 'pending',
  }));
}
