import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveTeamWorkspaceAccess } from '../../../shared/domain/workspace-scope';

describe('team workspace access (/org/teams/:teamId)', () => {
  const known = ['implement', 'rd'];

  it('opens a known team for a viewer without team limits', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, null), 'ok');
  });

  it('reports an unknown or empty id as not found, for any viewer', () => {
    assert.equal(resolveTeamWorkspaceAccess('nope', known, null), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('nope', known, ['implement']), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('  ', known, null), 'not-found');
  });

  it('keeps a lead out of a team that exists but is outside their scope', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, ['implement']), 'out-of-scope');
    assert.equal(resolveTeamWorkspaceAccess('implement', known, ['implement']), 'ok');
  });

  it('treats an allowed team without active members as existing', () => {
    assert.equal(resolveTeamWorkspaceAccess('staging', known, ['implement', 'staging']), 'ok');
  });
});
