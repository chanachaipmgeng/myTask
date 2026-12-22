import { Injectable, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  CLOSED_LIST_MAX,
  ClosedTicketList,
  closedWindowStart,
  mergeClosedTickets,
  partialWindowMonth,
} from '../../../shared/domain/closed-window';
import { ApiClient } from './api-client';
import type { Ticket } from './models';
import { todayInBangkok } from './workflow';
import { ScorecardService } from './scorecard.service';

export interface ClosedTicketsRemote extends ClosedTicketList {
  key: string;
  truncated: boolean;
}

/** How long a loaded list serves the next page before it is asked for again. */
const REUSE_MS = 5 * 60_000;

/** The last closed list loaded, so moving between team pages does not download it each time. */
@Injectable({ providedIn: 'root' })
class ClosedTicketsMemo {
  private last: { list: ClosedTicketsRemote; at: number } | null = null;

  find(ids: readonly string[]): ClosedTicketsRemote | null {
    const hit = this.last;
    return hit && Date.now() - hit.at < REUSE_MS && ids.every((id) => hit.list.people.has(id)) ? hit.list : null;
  }

  keep(list: ClosedTicketsRemote): void {
    this.last = { list, at: Date.now() };
  }
}

export type ClosedTicketsState = 'idle' | 'loading' | 'ready' | 'error';

export interface ClosedTicketsSource {
  /** The app's tickets plus the server's closed list (see {@link createClosedTicketsSource}). */
  readonly tickets: Signal<readonly Ticket[]>;
  readonly remote: Signal<ClosedTicketsRemote | null>;
  readonly state: Signal<ClosedTicketsState>;
  /** True while the closed list for the people on screen is still on its way. */
  readonly pending: Signal<boolean>;
  /** YYYY-MM of the month the window starts in (only partly loaded), or '' without one. */
  readonly partialMonth: Signal<string>;
  /** Which closed tickets the numbers cover, in Thai. */
  readonly windowHint: Signal<string>;
}

/** Retries after a failed load (a timeout or a network blip), 30 s apart. */
const MAX_RETRIES = 3;
const RETRY_MS = 30_000;

/**
 * Closed tickets closed since 1 January (the score window) for the people on screen. The bootstrap list stops
 * at 2,500 rows with open work first, so it holds only a fraction of a team's closed tickets; team
 * pages ask the server (`GET /api/cockpit/closed-tickets`) and merge.
 *
 * The app's copy wins (it is live: closed, reopened or edited during the visit); the server list
 * fills in the closed tickets the app never loaded. The app's own closed tickets older than the
 * window are dropped (the signed-in user's reach back 365 days) so every person is counted over
 * the same window. A list already loaded for a wider set of people is reused when the page
 * narrows (one person picked from the team), and is not applied to people it does not cover.
 * Call in an injection context (a component field or constructor).
 */
export function createClosedTicketsSource(peopleIds: () => readonly string[]): ClosedTicketsSource {
  const scorecard = inject(ScorecardService);
  const api = inject(ApiClient, { optional: true });
  const memo = inject(ClosedTicketsMemo);

  const remote = signal<ClosedTicketsRemote | null>(null);
  const state = signal<ClosedTicketsState>('idle');
  const retryTick = signal(0);
  const ids = computed(() => [...new Set(peopleIds())].sort(), {
    equal: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  });
  let seq = 0;
  let retries = 0;

  const covers = (r: ClosedTicketsRemote | null, list: readonly string[]): r is ClosedTicketsRemote =>
    !!r && list.every((id) => r.people.has(id));
  /** The loaded list, when it covers everyone on screen. */
  const usable = computed(() => {
    const r = remote();
    return covers(r, ids()) ? r : null;
  });

  async function load(list: readonly string[]): Promise<void> {
    if (state() === 'ready' && covers(remote(), list)) return;
    if (!api) {
      state.set('error');
      return;
    }
    const mine = ++seq;
    const known = memo.find(list);
    if (known) {
      remote.set(known);
      state.set('ready');
      return;
    }
    state.set('loading');
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (mine !== seq) return;
    try {
      // A long list of ids makes a long URL; past that, ask for everyone visible and filter here.
      const res = await api.getCockpitClosedTickets(list.length <= 120 ? list : []);
      if (mine !== seq) return;
      const people = new Set(list);
      const loaded: ClosedTicketsRemote = {
        key: list.join(','),
        people,
        tickets: (res.tickets ?? []).filter((t) => people.has(t.assigneeId)),
        truncated: !!res.truncated,
        windowStart: res.closedSince ?? closedWindowStart(todayInBangkok()),
      };
      remote.set(loaded);
      memo.keep(loaded);
      state.set('ready');
      retries = 0;
    } catch (err) {
      if (mine !== seq) return;
      console.warn('closed tickets unavailable', err);
      state.set('error');
      if (retries < MAX_RETRIES) {
        retries += 1;
        setTimeout(() => retryTick.update((n) => n + 1), RETRY_MS);
      }
    }
  }

  effect(() => {
    retryTick();
    const list = ids();
    if (!scorecard.apiReady() || list.length === 0) return;
    untracked(() => void load(list));
  });

  const tickets = computed<readonly Ticket[]>(() => {
    const all = scorecard.tickets();
    const r = usable();
    return r ? mergeClosedTickets(all, r) : all;
  });

  const pending = computed(
    () => api !== null && ids().length > 0 && !usable() && (state() === 'idle' || state() === 'loading'),
  );

  const windowHint = computed(() => {
    if (!api) return 'ใบปิดทั้งหมดที่มี';
    if (ids().length === 0) return 'ยังไม่มีคนในขอบเขต';
    if (pending()) return 'กำลังโหลดใบปิด…';
    const r = usable();
    if (!r) return 'ใบปิดเฉพาะที่โหลดได้ ตัวเลขอาจไม่ครบ';
    return r.truncated ? `ใบปิดในปีนี้ (${CLOSED_LIST_MAX.toLocaleString('th-TH')} ใบแรก)` : 'ใบปิดในปีนี้';
  });

  return {
    tickets,
    remote: usable,
    state: state.asReadonly(),
    pending,
    partialMonth: computed(() => partialWindowMonth(usable()?.windowStart ?? '')),
    windowHint,
  };
}
