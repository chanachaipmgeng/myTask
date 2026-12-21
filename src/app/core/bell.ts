import { Injectable, computed, effect, inject, signal } from '@angular/core';
import type { TicketAlert } from '../../../shared/domain/alerts';
import type { AppNotification, BellScope, BellScopeContext, NotificationKind } from '../../../shared/domain/notifications';
import { NOTIFICATION_KIND_LABEL, bellScopesFor, defaultBellScope, scopeAlerts } from '../../../shared/domain/notifications';
import { ApiClient } from './api-client';
import { ScorecardService } from './scorecard.service';
import { currentSession } from './session';

const SCOPE_KEY = 'manday.bell.scope';
const POLL_MS = 120_000;
const MAX_MARK = 20_000;

/** Labels of the ticket-alert groups, most urgent first (Record → a new alert kind fails to compile here). */
export const ALERT_KIND_LABEL: Record<TicketAlert['kind'], string> = {
  'policy-breach': 'เกิน Policy Date',
  deadline: 'เกิน / ใกล้กำหนดส่ง',
  overrun: 'เวลาจริงจะเกินประมาณการ',
  'policy-alert': 'ถึงวัน Alert SLA',
};
const ALERT_KIND_ORDER = Object.keys(ALERT_KIND_LABEL) as TicketAlert['kind'][];

/** One line of a digest group: every message about one ticket, or one ticket's alert of that kind. */
export interface BellDigestRow {
  key: string;
  ticketId: string | null;
  title: string;
  detail: string;
  /** Newest message time; alerts are live states without a time. */
  time: string | null;
  notes: AppNotification[];
  alert: TicketAlert | null;
  /** Other alert kinds hitting the same ticket (labels). */
  alsoOn: string[];
  unread: number;
}

/** A digest group: one kind of message or ticket alert. */
export interface BellDigestGroup {
  key: string;
  source: 'message' | 'alert';
  kind: NotificationKind | TicketAlert['kind'];
  label: string;
  total: number;
  unread: number;
  newest: string | null;
  rows: BellDigestRow[];
}

/**
 * Groups the bell into a digest: messages by kind (then by ticket, newest first) and ticket alerts
 * by kind (most urgent kind first, unread rows first).
 */
export function buildBellDigest(
  notes: readonly AppNotification[],
  alerts: readonly TicketAlert[],
  isAlertRead: (id: string) => boolean,
): BellDigestGroup[] {
  const messageGroups = new Map<NotificationKind, Map<string, AppNotification[]>>();
  for (const note of notes) {
    const byTicket = messageGroups.get(note.kind) ?? new Map<string, AppNotification[]>();
    const key = note.ticketId || `note:${note.id}`;
    byTicket.set(key, [...(byTicket.get(key) ?? []), note]);
    messageGroups.set(note.kind, byTicket);
  }
  const messages: BellDigestGroup[] = [...messageGroups.entries()].map(([kind, byTicket]) => {
    const rows = [...byTicket.entries()]
      .map(([key, list]): BellDigestRow => {
        const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        const latest = sorted[0]!;
        return {
          key,
          ticketId: latest.ticketId,
          title: latest.title,
          detail: latest.body,
          time: latest.createdAt,
          notes: sorted,
          alert: null,
          alsoOn: [],
          unread: sorted.filter((n) => !n.readAt).length,
        };
      })
      .sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''));
    return {
      key: `message:${kind}`,
      source: 'message',
      kind,
      label: NOTIFICATION_KIND_LABEL[kind] ?? kind,
      total: rows.reduce((sum, row) => sum + row.notes.length, 0),
      unread: rows.reduce((sum, row) => sum + row.unread, 0),
      newest: rows[0]?.time ?? null,
      rows,
    };
  });
  messages.sort((a, b) => (b.newest ?? '').localeCompare(a.newest ?? ''));

  const kindsByTicket = new Map<string, TicketAlert['kind'][]>();
  for (const alert of alerts) {
    kindsByTicket.set(alert.ticketId, [...(kindsByTicket.get(alert.ticketId) ?? []), alert.kind]);
  }
  const alertGroups: BellDigestGroup[] = [];
  for (const kind of ALERT_KIND_ORDER) {
    const rows = alerts
      .filter((alert) => alert.kind === kind)
      .map((alert): BellDigestRow => ({
        key: alert.id,
        ticketId: alert.ticketId || null,
        title: alert.ticketId,
        detail: alert.message,
        time: null,
        notes: [],
        alert,
        alsoOn: (kindsByTicket.get(alert.ticketId) ?? []).filter((k) => k !== kind).map((k) => ALERT_KIND_LABEL[k]),
        unread: isAlertRead(alert.id) ? 0 : 1,
      }))
      .sort((a, b) => b.unread - a.unread || b.alsoOn.length - a.alsoOn.length);
    if (!rows.length) continue;
    alertGroups.push({
      key: `alert:${kind}`,
      source: 'alert',
      kind,
      label: ALERT_KIND_LABEL[kind],
      total: rows.length,
      unread: rows.reduce((sum, row) => sum + row.unread, 0),
      newest: null,
      rows,
    });
  }
  return [...messages, ...alertGroups];
}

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
    () => Boolean(currentSession()) && this.scorecard.usingApi(),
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

  /** Unread messages + unread ticket alerts in scope (every item). */
  readonly unreadTotal = computed(() => this.unreadNotificationsState() + this.unreadAlerts());

  /** The drawer digest: messages and alerts grouped by kind (then by ticket). */
  readonly digest = computed(() => {
    const read = this.readAlertKeys();
    return buildBellDigest(this.notificationsState(), this.alerts(), (id) => read.has(id));
  });

  /**
   * Number on the bell: digest groups that still have something unread. Ticket alerts are live
   * states (no time), so "last 7 days" cannot apply to them; a group count stays small and tells
   * people how many kinds of thing need a look, instead of 1,000+ items nobody reads.
   */
  readonly unreadGroups = computed(() => {
    const groups = this.digest().filter((group) => group.unread > 0).length;
    const loadedUnreadMessages = this.notificationsState().filter((n) => !n.readAt).length;
    const olderUnreadMessages = this.unreadNotificationsState() > loadedUnreadMessages;
    const hasMessageGroup = this.digest().some((group) => group.source === 'message' && group.unread > 0);
    return groups + (olderUnreadMessages && !hasMessageGroup ? 1 : 0);
  });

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

  /** Marks every unread item of one digest group as read (one request per source). */
  async markGroupRead(group: BellDigestGroup): Promise<void> {
    const read = this.readAlertKeys();
    const noteIds = group.rows.flatMap((row) => row.notes.filter((n) => !n.readAt).map((n) => n.id));
    const alertKeys = group.rows
      .map((row) => row.alert?.id)
      .filter((id): id is string => Boolean(id) && !read.has(id!))
      .slice(0, MAX_MARK);
    if (noteIds.length) {
      const ids = new Set(noteIds);
      const now = new Date().toISOString();
      this.notificationsState.update((list) => list.map((n) => (ids.has(n.id) && !n.readAt ? { ...n, readAt: now } : n)));
      this.unreadNotificationsState.update((n) => Math.max(0, n - noteIds.length));
    }
    if (alertKeys.length) this.readAlertKeys.update((set) => new Set([...set, ...alertKeys]));
    if (!this.online()) return;
    try {
      await Promise.all([
        noteIds.length ? this.api.markNotificationsRead({ ids: noteIds }) : Promise.resolve(null),
        alertKeys.length ? this.api.markAlertsRead(alertKeys) : Promise.resolve(null),
      ]);
    } catch {
      /* best-effort; the next refresh corrects it */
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
