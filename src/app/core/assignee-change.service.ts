import { Injectable, computed, signal } from '@angular/core';
import { effectiveRole, openprojectWriteback } from './admin-settings';

/** Opens the one «เปลี่ยน Assignee» dialog from anywhere a ticket is shown, and tells pages when it saved. */
@Injectable({ providedIn: 'root' })
export class AssigneeChangeService {
  private readonly openId = signal<string | null>(null);
  readonly ticketId = this.openId.asReadonly();
  private readonly saveCount = signal(0);
  /** Goes up after every save, so lists read from the server know they are out of date. */
  readonly saves = this.saveCount.asReadonly();

  /** Same roles the server accepts. Whether a member belongs to the project is only known by myProject. */
  readonly available = computed(() => openprojectWriteback() && effectiveRole() !== 'executive');

  canChange(ticketId: string): boolean {
    return this.available() && /^OP-\d+$/.test(ticketId);
  }

  open(ticketId: string): void {
    this.openId.set(ticketId);
  }

  close(): void {
    this.openId.set(null);
  }

  markSaved(): void {
    this.saveCount.update((n) => n + 1);
  }
}
