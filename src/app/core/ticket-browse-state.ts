import { Injectable, signal } from '@angular/core';
import {
  TicketBrowseQuery,
  TicketBrowseStatus,
  TicketPeopleScope,
  parseTicketBrowseStatus,
  parseTicketPeopleScope,
} from './ticket-browse';

/** สถานะตัวกรองดูใบงานของหน้านั้น — ไม่ persist ทีม/สาย และไม่เขียน Global Filter */
@Injectable()
export class TicketBrowseState {
  readonly peopleScope = signal<TicketPeopleScope>('team');
  readonly personIds = signal<string[]>([]);
  readonly status = signal<TicketBrowseStatus>('open');

  setPeopleScope(value: string): void {
    const parsed = parseTicketPeopleScope(value);
    if (parsed) {
      this.peopleScope.set(parsed);
    }
  }

  setPersonIds(ids: readonly string[] | null | undefined): void {
    const next = Array.isArray(ids) ? ids.map((id) => String(id)).filter((id) => id.length > 0) : [];
    this.personIds.set(next);
  }

  setStatus(value: string): void {
    const parsed = parseTicketBrowseStatus(value);
    if (parsed) {
      this.status.set(parsed);
    }
  }

  /**
   * คนที่หน้าภาพรวม (/team, /cockpit) ต้องกรองเพิ่มจากตัวกรองหลัก
   * null = ไม่กรองเพิ่ม (ของทีม หรือเลือกคนแต่ยังไม่ได้เลือกใคร)
   */
  narrowPersonIds(selfId: string): ReadonlySet<string> | null {
    const scope = this.peopleScope();
    if (scope === 'mine') {
      return new Set(selfId ? [selfId] : []);
    }
    if (scope === 'people') {
      const ids = this.personIds();
      return ids.length ? new Set(ids) : null;
    }
    return null;
  }

  snapshot(selfId: string, teamId: string): TicketBrowseQuery {
    return {
      peopleScope: this.peopleScope(),
      personIds: this.personIds(),
      status: this.status(),
      selfId,
      teamId,
    };
  }
}
