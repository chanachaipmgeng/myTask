/**
 * In-app notifications and the bell (P22-3 parts 3-4).
 */
import type { TicketAlert } from './alerts';
import type { WorkflowStatus } from './models';

export type NotificationKind = 'dispute-opened' | 'dispute-resolved' | 'rubric-change' | 'qa-bounce';

export const NOTIFICATION_KIND_LABEL: Record<NotificationKind, string> = {
  'dispute-opened': 'ขอทบทวนคะแนน',
  'dispute-resolved': 'ผลการขอทบทวนคะแนน',
  'rubric-change': 'คำขอแก้เกณฑ์รออนุมัติ',
  'qa-bounce': 'ตีกลับจาก QA',
};

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string | null;
  ticketId: string | null;
  createdAt: string;
  readAt: string | null;
}

const QA_STAGES: readonly string[] = ['Ready for QA', 'In QA'];
const BOUNCE_TARGETS: readonly string[] = ['In Progress', 'Reopened'];

/** A ticket sent back from QA to development. */
export function isQaBounce(from: WorkflowStatus | string | null | undefined, to: WorkflowStatus | string | null | undefined): boolean {
  return QA_STAGES.includes(String(from ?? '')) && BOUNCE_TARGETS.includes(String(to ?? ''));
}

export type BellScope = 'mine' | 'team' | 'all';

export interface BellScopeContext {
  meId: string;
  /** My main team plus teams I lead. */
  myTeamIds: ReadonlySet<string>;
  personTeam: (personId: string) => string | null | undefined;
  /** Ticket id → people the ticket belongs to (assignee, programmer, current holder). */
  ticketPeople: (ticketId: string) => readonly string[];
}

/** Ticket alerts shown in the bell for a scope. */
export function scopeAlerts<T extends Pick<TicketAlert, 'ticketId'>>(alerts: readonly T[], scope: BellScope, ctx: BellScopeContext): T[] {
  if (scope === 'all') return [...alerts];
  return alerts.filter((alert) => {
    const people = ctx.ticketPeople(alert.ticketId).filter(Boolean);
    if (scope === 'mine') return people.includes(ctx.meId);
    return people.some((p) => {
      const team = ctx.personTeam(p);
      return Boolean(team && ctx.myTeamIds.has(team));
    });
  });
}

/** Default scope: members see their own work, leads and admins their team. */
export function defaultBellScope(access: string | null | undefined, hasTeam: boolean): BellScope {
  if (access === 'member') return 'mine';
  return hasTeam ? 'team' : 'all';
}

/** The scopes a role may pick. Members only see their own tickets. */
export function bellScopesFor(access: string | null | undefined): BellScope[] {
  return access === 'member' ? ['mine'] : ['mine', 'team', 'all'];
}
