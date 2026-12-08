import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { AppNotification, BellScope, BellScopeContext } from '../../../shared/domain/notifications';
import { bellScopesFor, defaultBellScope, scopeAlerts } from '../../../shared/domain/notifications';
import { ApiClient } from './api-client';
import { ScorecardService } from './scorecard.service';
import { currentSession } from './session';

const SCOPE_KEY = 'manday.bell.scope';
const POLL_MS = 120_000;
const MAX_MARK = 20_000;

function readStoredScope(): BellScope | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SCOPE_KEY) : null;
    return raw === 'mine' || raw === 'team' || raw === 'all' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * The AppBar bell (P22-3 part 4): messages sent to me (score review requests, rubric changes
 * waiting for approval, tickets sent back from QA) plus the ticket alerts for my work or the
 * teams I look after, with read state kept on the server per person.
 */
@Injectable({ providedIn: 'root' })
export class BellService {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);

  private readonly notificationsState = signal<AppNotification[]>([]);
  private readonly unreadNotificationsState = signal(0);
  private readonly readAlertKeys = signal<ReadonlySet<string>>(new Set());
  private readonly storedScope = signal<BellScope | null>(readStoredScope());
  private loadedFor: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly notifications = this.notificationsState.asReadonly();
  readonly unreadNotifications = this.unreadNotificationsState.asReadonly();

  private readonly online = computed(
    () => Boolean(currentSession()) && this.scorecard.usingApi() && !this.scorecard.mockMode(),
  );

  private readonly context = computed<BellScopeContext | null>(() => {
    const me = currentSession()?.person;
    if (!me) return null;
    const roster = this.scorecard.roster();
    const teamOf = new Map(roster.map((p) => [p.id, p.teamId ?? null] as const));
    const myTeamIds = new Set<string>();
    const myTeam = teamOf.get(me.id) ?? me.teamId ?? null;
    if (myTeam) myTeamIds.add(myTeam);
    for (const team of this.scorecard.teams()) {
      if (team.leadId === me.id) myTeamIds.add(team.id);
    }
    const ticketPeople = new Map<string, string[]>();
    for (const t of this.scorecard.tickets()) {
      ticketPeople.set(
        t.id,
        [t.assigneeId, t.programmerId, t.currentAssigneeId].filter((x): x is string => Boolean(x)),
      );
    }
    return {
      meId: me.id,
      myTeamIds,
      personTeam: (id) => teamOf.get(id) ?? null,
      ticketPeople: (id) => ticketPeople.get(id) ?? [],
    };
  });

  readonly scopes = computed(() => bellScopesFor(currentSession()?.access));

  readonly scope = computed<BellScope>(() => {
    const allowed = this.scopes();
    const stored = this.storedScope();
    if (stored && allowed.includes(stored)) return stored;
    const hasTeam = (this.context()?.myTeamIds.size ?? 0) > 0;
    const fallback = defaultBellScope(currentSession()?.access, hasTeam);
    return allowed.includes(fallback) ? fallback : allowed[0]!;
  });

  /** Ticket alerts in the chosen scope. */
  readonly alerts = computed(() => {
    const ctx = this.context();
    const all = this.scorecard.alerts();
    return ctx ? scopeAlerts(all, this.scope(), ctx) : all;
  });

  readonly unreadAlerts = computed(() => {
    const read = this.readAlertKeys();
    return this.alerts().filter((a) => !read.has(a.id)).length;
  });

  /** Number on the bell: unread messages + unread ticket alerts in scope. */
  readonly unreadTotal = computed(() => this.unreadNotificationsState() + this.unreadAlerts());

  constructor() {
    effect(() => {
      const me = currentSession()?.person.id ?? null;
      if (!this.online() || !me) {
        this.stopPolling();
        return;
      }
      if (this.loadedFor !== me) {
        this.loadedFor = me;
        this.notificationsState.set([]);
        this.unreadNotificationsState.set(0);
        this.readAlertKeys.set(new Set());
        void this.refresh(true);
      }
      this.startPolling();
    });
  }

  isAlertRead(id: string): boolean {
    return this.readAlertKeys().has(id);
  }

  setScope(scope: BellScope): void {
    if (!this.scopes().includes(scope)) return;
    this.storedScope.set(scope);
    try {
      localStorage.setItem(SCOPE_KEY, scope);
    } catch {
      /* private mode */
    }
  }

  /** Reloads messages (and alert read state when `withReads`). Never throws. */
  async refresh(withReads = false): Promise<void> {
    if (!this.online()) return;
    try {
      const [list, reads] = await Promise.all([
        this.api.listNotifications(50),
        withReads ? this.api.getAlertReads() : Promise.resolve(null),
      ]);
      this.notificationsState.set(list.items ?? []);
      this.unreadNotificationsState.set(Number(list.unread) || 0);
      if (reads) this.readAlertKeys.set(new Set(reads.keys ?? []));
    } catch {
      /* the bell is best-effort */
    }
  }

  async markNotificationRead(id: number): Promise<void> {
    const item = this.notificationsState().find((n) => n.id === id);
    if (!item || item.readAt) return;
    const now = new Date().toISOString();
    this.notificationsState.update((list) => list.map((n) => (n.id === id ? { ...n, readAt: now } : n)));
    this.unreadNotificationsState.update((n) => Math.max(0, n - 1));
    try {
      await this.api.markNotificationsRead({ ids: [id] });
    } catch {
      /* next refresh corrects it */
    }
  }

  async markAlertRead(id: string): Promise<void> {
    if (this.readAlertKeys().has(id)) return;
    this.readAlertKeys.update((set) => new Set([...set, id]));
    try {
      await this.api.markAlertsRead([id]);
    } catch {
      /* best-effort */
    }
  }

  /** Marks every message and every ticket alert in the current scope as read. */
  async markAllRead(): Promise<void> {
    const read = this.readAlertKeys();
    const keys = this.alerts()
      .map((a) => a.id)
      .filter((id) => !read.has(id))
      .slice(0, MAX_MARK);
    const now = new Date().toISOString();
    this.notificationsState.update((list) => list.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    this.unreadNotificationsState.set(0);
    if (keys.length) this.readAlertKeys.update((set) => new Set([...set, ...keys]));
    if (!this.online()) return;
    try {
      await Promise.all([
        this.api.markNotificationsRead({ all: true }),
        keys.length ? this.api.markAlertsRead(keys) : Promise.resolve(null),
      ]);
    } catch {
      /* best-effort */
    }
  }

  private startPolling(): void {
    if (this.timer || typeof window === 'undefined') return;
    this.timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this.refresh(false);
    }, POLL_MS);
  }

  private stopPolling(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.loadedFor = null;
  }
}
