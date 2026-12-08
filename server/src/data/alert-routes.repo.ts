import type { AlertRoutingContext } from '../../../shared/domain/alert-routing';
import { resolvePersonTeamId } from '../../../shared/domain/team-visibility';
import { encryptSecret } from '../common/crypto';
import type { Queryable } from '../db/db.service';
import { listPeople } from './people.repo';

/** A team as a Teams alert destination (P22-3). The webhook itself is never returned. */
export interface TeamAlertTarget {
  id: string;
  name: string;
  channel: string | null;
  hasWebhook: boolean;
}

export interface ProjectAlertRoute {
  projectId: number;
  teamId: string;
  updatedBy: string | null;
  updatedAt: string;
}

export async function listTeamAlertTargets(db: Queryable): Promise<TeamAlertTarget[]> {
  const rows = await db.query<{ id: string; name: string; teams_channel: string | null; has_webhook: boolean }>(
    `SELECT id, name, teams_channel, (teams_webhook_enc IS NOT NULL) AS has_webhook FROM teams ORDER BY name`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, channel: r.teams_channel, hasWebhook: Boolean(r.has_webhook) }));
}

/**
 * Updates a team's webhook and channel label.
 * webhookUrl: undefined keeps the stored one, null or '' removes it, any other value replaces it.
 * channel: undefined keeps it, '' removes it.
 * Returns false when the team does not exist.
 */
export async function setTeamAlertTarget(
  db: Queryable,
  teamId: string,
  input: { webhookUrl?: string | null; channel?: string | null },
  encKey: string,
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [teamId];
  if (input.webhookUrl !== undefined) {
    params.push(input.webhookUrl ? encryptSecret(input.webhookUrl, encKey) : null);
    sets.push(`teams_webhook_enc = $${params.length}`);
  }
  if (input.channel !== undefined) {
    params.push(input.channel?.trim() || null);
    sets.push(`teams_channel = $${params.length}`);
  }
  if (sets.length === 0) {
    const rows = await db.query<{ id: string }>('SELECT id FROM teams WHERE id = $1', [teamId]);
    return rows.length > 0;
  }
  const rows = await db.query<{ id: string }>(`UPDATE teams SET ${sets.join(', ')} WHERE id = $1 RETURNING id`, params);
  return rows.length > 0;
}

export async function listProjectAlertRoutes(db: Queryable): Promise<ProjectAlertRoute[]> {
  const rows = await db.query<{ project_id: number; team_id: string; updated_by: string | null; updated_at: Date }>(
    'SELECT project_id, team_id, updated_by, updated_at FROM project_alert_routes ORDER BY project_id',
  );
  return rows.map((r) => ({
    projectId: Number(r.project_id),
    teamId: r.team_id,
    updatedBy: r.updated_by,
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

/** teamId null removes the route (the project then follows its assigned team or the assignee's team). */
export async function setProjectAlertRoute(
  db: Queryable,
  projectId: number,
  teamId: string | null,
  actorId: string | null,
): Promise<void> {
  if (!teamId) {
    await db.query('DELETE FROM project_alert_routes WHERE project_id = $1', [projectId]);
    return;
  }
  await db.query(
    `INSERT INTO project_alert_routes (project_id, team_id, updated_by, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (project_id) DO UPDATE SET team_id = EXCLUDED.team_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [projectId, teamId, actorId],
  );
}

/**
 * Everything routeAlert needs, loaded once per request. catalog = settings.openprojectProjectCatalog.
 */
export async function loadAlertRouting(
  db: Queryable,
  catalog: readonly { id: number; assignedTeamIds?: string[] }[],
): Promise<{ routing: AlertRoutingContext; teams: TeamAlertTarget[] }> {
  const [teams, routes, people] = await Promise.all([
    listTeamAlertTargets(db),
    listProjectAlertRoutes(db),
    listPeople(db, false),
  ]);
  const personById = new Map(people.map((p) => [p.id, p]));
  const projectTeams = new Map<string, string[]>();
  for (const p of catalog) {
    const assigned = (p.assignedTeamIds ?? []).filter(Boolean);
    if (assigned.length) projectTeams.set(String(p.id), assigned);
  }
  return {
    teams,
    routing: {
      projectRoutes: new Map(routes.map((r) => [String(r.projectId), r.teamId])),
      projectTeams,
      personTeam: (personId: string) => {
        const person = personById.get(personId);
        return person ? resolvePersonTeamId(person) || null : null;
      },
      teamsWithWebhook: new Set(teams.filter((t) => t.hasWebhook).map((t) => t.id)),
    },
  };
}
