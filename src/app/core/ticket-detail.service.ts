import { Injectable, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

/** Shell-level ticket detail opener — one right drawer shared across all pages. */
@Injectable({ providedIn: 'root' })
export class TicketDetailService {
  private readonly openId = signal<string | null>(null);
  readonly ticketId = this.openId.asReadonly();

  constructor() {
    // The drawer belongs to the page it was opened from; leaving the page closes it.
    inject(Router)
      .events.pipe(filter((event): event is NavigationStart => event instanceof NavigationStart))
      .subscribe(() => this.close());
  }

  open(ticketId: string): void {
    const id = ticketId.trim();
    if (!id) return;
    this.openId.set(id);
  }

  close(): void {
    this.openId.set(null);
  }
}
