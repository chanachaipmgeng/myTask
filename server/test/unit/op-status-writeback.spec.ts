import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  opStatusCandidatesForStage,
  pickAllowedOpStatus,
  type MasterStatus,
} from '../../../shared/domain/master-registry';
import type { WorkflowStatus } from '../../../shared/domain/models';
import { allowedStatusIdsFromSchema } from '../../src/integrations/openproject/op-status';

function status(
  opStatusId: number | null,
  name: string,
  stageBucket: WorkflowStatus,
  sortOrder: number,
  active = true,
): MasterStatus {
  return {
    id: `st-${name}`,
    opStatusId,
    name,
    color: null,
    isClosed: false,
    stageBucket,
    isFairCutoff: false,
    isReopenTrigger: false,
    active,
    sortOrder,
    source: 'openproject',
  };
}

const registry: MasterStatus[] = [
  status(12, 'Completed/Closed', 'Done', 90),
  status(10, '*Tested and Implement', 'Done', 70),
  status(7, 'Work in Progress', 'In Progress', 20),
  status(2, 'Delayed', 'In Progress', 100),
  status(1, 'Open', 'Backlog', 10),
  status(99, 'Old In Progress', 'In Progress', 5, false),
  status(null, 'Local only', 'Code Review', 1),
];

describe('opStatusCandidatesForStage', () => {
  it('orders a stage by registry sort order and skips inactive statuses', () => {
    assert.deepEqual(opStatusCandidatesForStage(registry, 'In Progress'), [
      { id: 7, name: 'Work in Progress' },
      { id: 2, name: 'Delayed' },
    ]);
    assert.deepEqual(
      opStatusCandidatesForStage(registry, 'Done').map((c) => c.id),
      [10, 12],
    );
  });

  it('returns nothing for a stage without an OpenProject status', () => {
    assert.deepEqual(opStatusCandidatesForStage(registry, 'Code Review'), []);
  });
});

describe('pickAllowedOpStatus', () => {
  const done = opStatusCandidatesForStage(registry, 'Done');

  it('takes the first candidate the workflow allows', () => {
    assert.equal(pickAllowedOpStatus(done, new Set([12, 1]))?.id, 12);
    assert.equal(pickAllowedOpStatus(done, new Set([10, 12]))?.id, 10);
  });

  it('returns null when the workflow allows none of them', () => {
    assert.equal(pickAllowedOpStatus(done, new Set([1, 7])), null);
  });

  it('falls back to the first candidate when the allowed list is unknown', () => {
    assert.equal(pickAllowedOpStatus(done, null)?.id, 10);
    assert.equal(pickAllowedOpStatus([], null), null);
  });
});

describe('allowedStatusIdsFromSchema', () => {
  it('reads embedded allowed values', () => {
    const ids = allowedStatusIdsFromSchema({
      status: { _embedded: { allowedValues: [{ id: 1 }, { id: 7 }, { id: 8 }] } },
    });
    assert.deepEqual([...(ids ?? [])], [1, 7, 8]);
  });

  it('falls back to allowed value links', () => {
    const ids = allowedStatusIdsFromSchema({
      status: { _links: { allowedValues: [{ href: '/api/v3/statuses/9' }, { href: '/api/v3/statuses/11' }] } },
    });
    assert.deepEqual([...(ids ?? [])], [9, 11]);
  });

  it('returns null when the schema lists no statuses', () => {
    assert.equal(allowedStatusIdsFromSchema({}), null);
    assert.equal(allowedStatusIdsFromSchema({ status: { writable: true } }), null);
  });
});
