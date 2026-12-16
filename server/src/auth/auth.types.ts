import { AccessRole, Person } from '../../../shared/domain/models';

export const SESSION_COOKIE = 'manday_session';

export interface AuthUser {
  person: Person;
  access: AccessRole;
  /**
   * 'home' = the client asked for the caller's own team scope (header `X-Team-Scope: home` on reads).
   * Only narrows an admin outside the admin menus; it never widens anyone's access.
   */
  teamScope?: 'home';
}

/** Request header the SPA sends on reads from non-admin pages. */
export const TEAM_SCOPE_HEADER = 'x-team-scope';

