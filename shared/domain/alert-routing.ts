/**
 * Where a Teams alert goes (P22-3 part 1).
 *
 * Order for a ticket:
 *   1. the team an admin routed its project to (project_alert_routes)
 *   2. the project's only assigned team (/admin/projects), when exactly one is set
 *   3. the assignee's team
 * A team is only used when it has its own webhook; otherwise the alert goes to the central
 * webhook (connections 'teams' / TEAMS_WEBHOOK_URL), which is how every alert was sent before.
 */

export const CENTRAL_DESTINATION = 'central';

export interface AlertRoutingTicket {
  id: string;
  assigneeId?: string | null;
  opProject?: string | null;
}

export interface AlertRoutingContext {
  /** OpenProject project id (string) → team id, from project_alert_routes. */
  projectRoutes: ReadonlyMap<string, string>;
  /** OpenProject project id (string) → teams assigned on /admin/projects. */
  projectTeams?: ReadonlyMap<string, readonly string[]>;
  /** Person id → team id. */
  personTeam: (personId: string) => string | null | undefined;
  /** Teams that have their own webhook. */
  teamsWithWebhook: ReadonlySet<string>;
}

export type AlertRouteVia = 'project-route' | 'project-team' | 'assignee-team' | 'none';

export interface AlertRoute {
  /** Team id, or CENTRAL_DESTINATION. */
  destination: string;
  /** The team the ticket belongs to, even when that team has no webhook yet. */
  teamId: string | null;
  via: AlertRouteVia;
}

export function resolveAlertTeam(
  ticket: AlertRoutingTicket,
  ctx: Omit<AlertRoutingContext, 'teamsWithWebhook'>,
): { teamId: string | null; via: AlertRouteVia } {
  const project = String(ticket.opProject ?? '').trim();
  if (project) {
    const routed = ctx.projectRoutes.get(project);
    if (routed) return { teamId: routed, via: 'project-route' };
    const assigned = ctx.projectTeams?.get(project) ?? [];
    if (assigned.length === 1 && assigned[0]) return { teamId: assigned[0], via: 'project-team' };
  }
  const assignee = String(ticket.assigneeId ?? '').trim();
  const team = assignee ? String(ctx.personTeam(assignee) ?? '').trim() : '';
  if (team) return { teamId: team, via: 'assignee-team' };
  return { teamId: null, via: 'none' };
}

export function routeAlert(ticket: AlertRoutingTicket, ctx: AlertRoutingContext): AlertRoute {
  const { teamId, via } = resolveAlertTeam(ticket, ctx);
  const destination = teamId && ctx.teamsWithWebhook.has(teamId) ? teamId : CENTRAL_DESTINATION;
  return { destination, teamId, via };
}

/** Groups items by destination, keeping the first-seen order of destinations and items. */
export function groupByDestination<T extends { destination: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(item.destination);
    if (list) list.push(item);
    else groups.set(item.destination, [item]);
  }
  return groups;
}
