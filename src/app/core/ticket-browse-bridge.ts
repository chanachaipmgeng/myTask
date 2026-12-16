import { DestroyRef, Injectable, signal } from '@angular/core';
import { TicketBrowseState } from './ticket-browse-state';

/**
 * ต่อสถานะ「เฉพาะฉัน / ของทีม / เลือกคน」ของหน้าที่เปิดอยู่เข้ากับแถบตัวกรองหลัก
 * สถานะยังเป็นของหน้า (ตายไปพร้อมหน้า) — ไม่เขียน person ลง Global/URL และไม่ตามข้าม hub
 */
@Injectable({ providedIn: 'root' })
export class TicketBrowseBridge {
  private readonly current = signal<TicketBrowseState | null>(null);
  readonly state = this.current.asReadonly();

  attach(state: TicketBrowseState, destroyRef: DestroyRef): void {
    this.current.set(state);
    destroyRef.onDestroy(() => {
      // หน้าใหม่อาจต่อเข้ามาก่อนหน้าเก่าถูกทำลาย — ปลดเฉพาะเมื่อยังเป็นของเราอยู่
      if (this.current() === state) {
        this.current.set(null);
      }
    });
  }
}
