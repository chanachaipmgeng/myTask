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
