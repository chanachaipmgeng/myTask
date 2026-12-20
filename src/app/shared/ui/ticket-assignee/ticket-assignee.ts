import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ScorecardService } from '../../../core/scorecard.service';
import { PersonAvatarComponent, type PersonAvatarSize } from '../person-avatar/person-avatar';

/**
 * รูปผู้รับใบงานจากรหัสใบ — ใช้ในรายการที่มีแค่ ticketId (แจ้งเตือน, คอขวด, ผลค้นหา ฯลฯ)
 * ส่ง `assigneeId` มาเองได้ถ้ามีอยู่แล้ว · ใบที่ยังไม่มอบหมายแสดงวงเทา「ยังไม่ระบุ」
 */
@Component({
  selector: 'app-ticket-assignee',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonAvatarComponent],
  template: `
    @if (known()) {
      <app-person-avatar
        [personId]="personId()"
        [name]="personName()"
        [size]="size()"
        [showName]="showName()"
        [linkToWorkspace]="link()"
      />
    }
  `,
  host: { class: 'ticket-assignee', '[attr.title]': '"ผู้รับ: " + personName()' },
})
export class TicketAssigneeComponent {
  private readonly scorecard = inject(ScorecardService);

  readonly ticketId = input<string | null | undefined>(null);
  /** ข้ามการค้นจากรหัสใบเมื่อรู้ผู้รับอยู่แล้ว */
  readonly assigneeId = input<string | null | undefined>(undefined);
  readonly size = input<PersonAvatarSize>('xs');
  readonly showName = input(false);
  /** ปิดเมื่อวางในปุ่ม/ลิงก์อื่น (ห้ามซ้อน <a> ใน <button>) */
  readonly link = input(false);

  private readonly resolvedId = computed(() => {
    const given = this.assigneeId();
    if (given !== undefined) return given ?? '';
    const id = this.ticketId();
    return id ? (this.scorecard.ticketById().get(id)?.assigneeId ?? '') : '';
  });

  /** ไม่รู้จักใบนี้เลย (ไม่อยู่ในข้อมูลที่โหลด) → ไม่แสดงอะไร */
  protected readonly known = computed(() => {
    if (this.assigneeId() !== undefined) return true;
    const id = this.ticketId();
    return !!id && this.scorecard.ticketById().has(id);
  });

  protected readonly personId = computed(() => this.resolvedId());
  protected readonly personName = computed(() => {
    const id = this.resolvedId();
    if (!id) return 'ยังไม่ระบุ';
    const p = this.scorecard.peopleById().get(id);
    return p?.nickname || p?.fullName || id;
  });
}
