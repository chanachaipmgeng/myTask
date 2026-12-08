import test from 'node:test';
import assert from 'node:assert/strict';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import { roleSatisfies } from '../../../shared/domain/rbac';
import { AuthGuard, ROLES_KEY } from '../../src/auth/auth.guard';
import type { AccessRole } from '../../../shared/domain/models';

test('roleSatisfies: listed roles pass; manager works as lead; executive reads lead/member pages', () => {
  const leadPage: AccessRole[] = ['admin', 'lead'];
  const memberPage: AccessRole[] = ['admin', 'lead', 'member'];
  const adminOnly: AccessRole[] = ['admin'];

  assert.equal(roleSatisfies(leadPage, 'lead'), true);
  assert.equal(roleSatisfies(leadPage, 'member'), false);

  assert.equal(roleSatisfies(leadPage, 'manager', 'write'), true);
  assert.equal(roleSatisfies(memberPage, 'manager', 'write'), true);
  assert.equal(roleSatisfies(adminOnly, 'manager'), false);

  assert.equal(roleSatisfies(memberPage, 'executive', 'read'), true);
  assert.equal(roleSatisfies(leadPage, 'executive', 'read'), true);
  assert.equal(roleSatisfies(memberPage, 'executive', 'write'), false);
  assert.equal(roleSatisfies(adminOnly, 'executive'), false);

  // Lists that already name executive keep their meaning, writes included.
  assert.equal(roleSatisfies(['admin', 'executive', 'manager'], 'executive', 'write'), true);
  assert.equal(roleSatisfies(undefined, 'member'), true);
});

function guardFor(access: AccessRole, roles: AccessRole[]) {
  const reflector = {
    getAllAndOverride: (key: string) => (key === ROLES_KEY ? roles : false),
  } as unknown as Reflector;
  const auth = {
    userFromRequest: async () => ({ person: { id: 'p1' }, access }),
  };
  return new AuthGuard(auth as never, reflector);
}

function contextFor(method: string) {
  const req = { method, path: '/api/x', cookies: { manday_session: 't' } };
  return {
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
}

test('AuthGuard lets an executive read but not write a member endpoint; manager may write a lead endpoint', async () => {
  assert.equal(await guardFor('executive', ['admin', 'lead', 'member']).canActivate(contextFor('GET')), true);
  await assert.rejects(
    guardFor('executive', ['admin', 'lead', 'member']).canActivate(contextFor('POST')),
    ForbiddenException,
  );
  assert.equal(await guardFor('manager', ['admin', 'lead']).canActivate(contextFor('PATCH')), true);
  await assert.rejects(guardFor('member', ['admin', 'lead']).canActivate(contextFor('GET')), ForbiddenException);
});
