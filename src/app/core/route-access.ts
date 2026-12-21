import { roleSatisfies } from '../../../shared/domain/rbac';
import { effectiveRole } from './admin-settings';
import { AccessRole } from './models';

/**
 * Who may open each route. The route guards in app.routes.ts read the same lists, so a link hidden
 * with `canOpenRoute` and the guard that would bounce it never disagree.
 * `roleSatisfies` still applies: manager passes where lead does, executive reads where lead/member do.
 */
export const ROUTE_ROLES = {
  everyone: ['admin', 'executive', 'manager', 'lead', 'member'],
  workspace: ['admin', 'lead', 'member'],
  leadOnly: ['admin', 'lead'],
  directory: ['admin', 'executive', 'manager', 'lead'],
  adminProjects: ['admin', 'executive', 'manager'],
  admin: ['admin'],
} as const satisfies Record<string, readonly AccessRole[]>;

type RouteRule = { path: string; roles: readonly AccessRole[]; selfOrManager?: boolean };

/** Most specific first: the first rule whose path matches wins. `:x` matches one segment. */
const RULES: RouteRule[] = [
  { path: '/me/privacy', roles: ROUTE_ROLES.everyone },
  { path: '/me', roles: ROUTE_ROLES.workspace },
  { path: '/workspace/people/:id', roles: ROUTE_ROLES.everyone, selfOrManager: true },
  { path: '/workspace/people', roles: ROUTE_ROLES.directory },
  { path: '/quality/audit', roles: ROUTE_ROLES.leadOnly },
  { path: '/insights/report', roles: ROUTE_ROLES.leadOnly },
  { path: '/insights', roles: ROUTE_ROLES.workspace },
  { path: '/quality', roles: ROUTE_ROLES.workspace },
  { path: '/mygit', roles: ROUTE_ROLES.workspace },
  { path: '/team', roles: ROUTE_ROLES.workspace },
  // Members are sent to /me, which already sums up their own work.
  { path: '/cockpit', roles: ROUTE_ROLES.leadOnly },
  { path: '/reports', roles: ROUTE_ROLES.leadOnly },
  { path: '/org/projects/:id', roles: ROUTE_ROLES.workspace },
  { path: '/org', roles: ROUTE_ROLES.directory },
  // Redirects to /workspace/people/:id?tab=analysis — same rule as that page, so old links answer alike.
  { path: '/people/:id', roles: ROUTE_ROLES.everyone, selfOrManager: true },
  { path: '/people', roles: ROUTE_ROLES.directory },
  { path: '/work/handoff', roles: ROUTE_ROLES.leadOnly },
  { path: '/work', roles: ROUTE_ROLES.workspace },
  { path: '/schedule', roles: ROUTE_ROLES.workspace },
  { path: '/teams', roles: ROUTE_ROLES.directory },
  { path: '/integrations', roles: ROUTE_ROLES.admin },
  { path: '/admin/projects', roles: ROUTE_ROLES.adminProjects },
  { path: '/admin', roles: ROUTE_ROLES.admin },
];

function matches(rule: string, path: string): { ok: boolean; param?: string } {
  const r = rule.split('/').filter(Boolean);
  const p = path.split('/').filter(Boolean);
  if (p.length < r.length) return { ok: false };
  let param: string | undefined;
  for (let i = 0; i < r.length; i++) {
    if (r[i].startsWith(':')) param = p[i];
    else if (r[i] !== p[i]) return { ok: false };
  }
  // A ":id" rule matches exactly that depth; a plain rule also covers its children.
  if (rule.includes(':') && p.length !== r.length) return { ok: false };
  return { ok: true, param };
}

/**
 * Whether `role` can open `url` (path, query ignored). For per-person pages pass `selfId`:
 * a member opens only their own; lead and above open anyone.
 */
export function canOpenRoute(url: string, role: AccessRole, selfId?: string): boolean {
  const path = (url.split('?')[0] || '/').replace(/\/$/, '') || '/';
  for (const rule of RULES) {
    const m = matches(rule.path, path);
    if (!m.ok) continue;
    if (!roleSatisfies(rule.roles, role)) return false;
    if (rule.selfOrManager && role === 'member') return !!selfId && m.param === selfId;
    return true;
  }
  return true;
}

/** `canOpenRoute` for the signed-in viewer's current role. Call inside a computed/template to stay reactive. */
export function canOpen(url: string, selfId?: string): boolean {
  return canOpenRoute(url, effectiveRole(), selfId);
}
