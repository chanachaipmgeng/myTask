import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IntegrationsController } from '../../src/api/integrations.controller';
import type { Db } from '../../src/db/db.service';
import type { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import type { VisibilityScopeService } from '../../src/auth/visibility-scope.service';
import type { AppConfig } from '../../src/config';

function makeController(writeback: boolean) {
  let clientRequested = 0;
  const sync = {
    getClient: async () => {
      clientRequested += 1;
      return null;
    },
  } as unknown as OpenProjectSyncService;
  const scope = {
    resolve: async () => ({
      access: 'lead',
      isAdmin: false,
      selfId: 'lead-1',
      allowedTeams: null,
      assertCanAccessPerson: () => undefined,
    }),
  } as unknown as VisibilityScopeService;
  const config = { openproject: { writeback } } as unknown as AppConfig;
  const controller = new IntegrationsController({} as Db, sync, scope, config);
  return { controller, clientRequests: () => clientRequested };
}

const body = { projectId: '171', branchName: 'feature/x', subject: 'Test from branch' } as any;
const req = { authUser: { person: { id: 'lead-1' }, access: 'lead' } } as any;

describe('create-from-branch writeback switch', () => {
  it('refuses without calling myProject when writeback is off', async () => {
    const { controller, clientRequests } = makeController(false);
    const res = (await controller.createTicketFromBranch(body, req)) as {
      ok: boolean;
      writebackDisabled?: boolean;
      message?: string;
    };
    assert.equal(res.ok, false);
    assert.equal(res.writebackDisabled, true);
    assert.match(res.message ?? '', /OPENPROJECT_WRITEBACK=false/);
    assert.equal(clientRequests(), 0);
  });

  it('goes on to myProject when writeback is on', async () => {
    const { controller, clientRequests } = makeController(true);
    const res = (await controller.createTicketFromBranch(body, req)) as { ok: boolean; writebackDisabled?: boolean };
    assert.equal(res.ok, false); // no client configured in this test
    assert.equal(res.writebackDisabled, undefined);
    assert.equal(clientRequests(), 1);
  });
});
