import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '../../src/auth/auth.guard';
import { AuthUser } from '../../src/auth/auth.types';
import { VisibilityScopeService } from '../../src/auth/visibility-scope.service';

const people = [
  { id: 'admin', nickname: 'Admin', teamId: 'rd', access: 'admin', active: true },
  { id: 'rd-1', nickname: 'RD 1', teamId: 'rd', access: 'member', active: true },
  { id: 'qa-1', nickname: 'QA 1', teamId: 'qa', access: 'member', active: true },
  { id: 'ac-1', nickname: 'AC 1', teamId: 'ac', access: 'member', active: true },
];

function scopeService(): VisibilityScopeService {
  const svc = new VisibilityScopeService({} as never);
  // Seed the org cache so resolve() never touches the database.
  (svc as unknown as { scopeDataCache: { set(key: string, value: unknown): void } }).scopeDataCache.set('org-scope', {
    allPeople: people,
    visibility: { matrix: [{ sourceTeamId: 'rd', targetTeamId: 'qa' }], userOverrides: {} },
  });
  return svc;
}

const admin = (teamScope?: 'home'): AuthUser =>
  ({ person: people[0], access: 'admin', ...(teamScope ? { teamScope } : {}) }) as unknown as AuthUser;

test('admin without the home scope sees the whole org', async () => {
  const ctx = await scopeService().resolve(admin());
  assert.equal(ctx.isAdmin, true);
  assert.equal(ctx.allowedTeams, null);
  assert.equal(ctx.resolveTeamAssignees(''), null);
  assert.equal(ctx.resolveTeamAssignees('ac')?.join(','), 'ac-1');
});

test('admin with the home scope sees only their own and matrix teams', async () => {
  const ctx = await scopeService().resolve(admin('home'));
  assert.equal(ctx.isAdmin, false);
  assert.deepEqual([...(ctx.allowedTeams ?? [])].sort(), ['qa', 'rd']);
  assert.deepEqual([...(ctx.resolveTeamAssignees('') ?? [])].sort(), ['admin', 'qa-1', 'rd-1']);
  assert.throws(() => ctx.resolveTeamAssignees('ac'), ForbiddenException);
  assert.equal(ctx.canAccessTicket({ id: 'T1', assigneeId: 'ac-1' } as never), false);
});

test('the home scope never widens a lead', async () => {
  const lead = { person: { ...people[1], access: 'lead' }, access: 'lead', teamScope: 'home' } as unknown as AuthUser;
  const ctx = await scopeService().resolve(lead);
  assert.deepEqual([...(ctx.allowedTeams ?? [])].sort(), ['qa', 'rd']);
});

test('the guard applies X-Team-Scope: home to reads only', async () => {
  const user = admin();
  const guard = new AuthGuard(
    { userFromRequest: async () => user } as never,
    { getAllAndOverride: () => undefined } as unknown as Reflector,
  );
  const run = async (method: string, header?: string) => {
    const req = { method, path: '/api/work-items', headers: header ? { 'x-team-scope': header } : {}, cookies: {} } as never;
    await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }), getHandler: () => null, getClass: () => null } as never);
    return (req as { authUser?: AuthUser }).authUser?.teamScope;
  };
  assert.equal(await run('GET', 'home'), 'home');
  assert.equal(await run('GET'), undefined);
  assert.equal(await run('PATCH', 'home'), undefined);
  assert.equal(await run('GET', 'all'), undefined);
});
