import { Injectable, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';
import { ShellNotice } from './shell-notice';

const DRAFT_KEY = 'manday.ticketDetail.commentDrafts';
const MAX_DRAFTS = 30;

/** Quick action the drawer can open with: `people` = pick who does the work and who holds the ticket. */
export type TicketDrawerAction = 'people';

function readDrafts(): Map<string, string> {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(DRAFT_KEY) : null;
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return new Map();
    return new Map(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
      ),
    );
  } catch {
    return new Map();
  }
}

/** Shell-level ticket detail opener — one right drawer shared across all pages. */
@Injectable({ providedIn: 'root' })
export class TicketDetailService {
  private readonly notice = inject(ShellNotice);
  private readonly openId = signal<string | null>(null);
  /** What the drawer should be ready to do once it has loaded; taken once by the quick actions. */
  private startWith: TicketDrawerAction | null = null;
  readonly ticketId = this.openId.asReadonly();
  /** Unsent comment per ticket, kept for this browser tab (sessionStorage). */
  private readonly drafts = readDrafts();

  constructor() {
    // The drawer belongs to the page it was opened from; leaving the page closes it.
    // An unsent comment is kept so it comes back when the same ticket is opened again.
    inject(Router)
      .events.pipe(filter((event): event is NavigationStart => event instanceof NavigationStart))
      .subscribe(() => {
        const id = this.openId();
        if (id && this.commentDraft(id).trim()) this.notice.info('เก็บร่างคอมเมนต์ไว้แล้ว');
        this.close();
      });
  }

  open(ticketId: string, startWith: TicketDrawerAction | null = null): void {
    const id = ticketId.trim();
    if (!id) return;
    this.startWith = startWith;
    this.openId.set(id);
  }

  takeStartAction(): TicketDrawerAction | null {
    const action = this.startWith;
    this.startWith = null;
    return action;
  }

  close(): void {
    this.openId.set(null);
  }

  /** Unsent comment typed for this ticket ('' when none). */
  commentDraft(ticketId: string): string {
    return this.drafts.get(ticketId) ?? '';
  }

  /** Keeps (or clears, when blank) the unsent comment for this ticket. */
  setCommentDraft(ticketId: string, text: string): void {
    const id = ticketId.trim();
    if (!id) return;
    this.drafts.delete(id);
    if (text.trim()) {
      this.drafts.set(id, text);
      while (this.drafts.size > MAX_DRAFTS) {
        const oldest = this.drafts.keys().next().value;
        if (oldest === undefined) break;
        this.drafts.delete(oldest);
      }
    }
    this.persistDrafts();
  }

  private persistDrafts(): void {
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (this.drafts.size === 0) sessionStorage.removeItem(DRAFT_KEY);
      else sessionStorage.setItem(DRAFT_KEY, JSON.stringify(Object.fromEntries(this.drafts)));
    } catch {
      /* private mode / quota: the in-memory copy still works */
    }
  }
}
