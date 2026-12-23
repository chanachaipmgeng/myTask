import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AccessRole } from '../../../shared/domain/models';
import { roleSatisfies } from '../../../shared/domain/rbac';
import { AuthService } from './auth.service';
import { AuthUser, SESSION_COOKIE, TEAM_SCOPE_HEADER } from './auth.types';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: AccessRole[]) => SetMetadata(ROLES_KEY, roles);
export const PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export type AuthedRequest = Request & { authUser?: AuthUser };

/** Reads only: an admin browsing a non-admin page sees their own teams, writes keep full rights. */
function withTeamScope(user: AuthUser, req: Request): AuthUser {
  const method = String(req.method ?? 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD' ? withHomeScope(user, req) : user;
}

/** Narrows an admin to their own teams when the request asks for it (header `X-Team-Scope: home`). */
export function withHomeScope(user: AuthUser, req: Request): AuthUser {
  const raw = req.headers?.[TEAM_SCOPE_HEADER];
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  return value === 'home' ? { ...user, teamScope: 'home' } : user;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (isPublic && (req.path === '/api/health/live' || req.path === '/api/health')) {
      return true;
    }
    const token = readSession(req);
    const user = await this.auth.userFromRequest(token);
    if (user) {
      req.authUser = withTeamScope(user, req);
    }
    if (isPublic) {
      return true;
    }
    if (!user) {
      throw new UnauthorizedException('login required');
    }
    const roles = this.reflector.getAllAndOverride<AccessRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const method = String(req.method ?? 'GET').toUpperCase();
    const intent = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? 'read' : 'write';
    if (roles && roles.length > 0 && !roleSatisfies(roles, user.access, intent)) {
      throw new ForbiddenException('insufficient role');
    }
    return true;
  }
}

export function readSession(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, string> | undefined;
  return cookies?.[SESSION_COOKIE];
}
