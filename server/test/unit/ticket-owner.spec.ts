import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Ticket } from '../../../shared/domain/models';
import {
  assignedTo,
  missesProgrammer,
  takesProgrammer,
  unassigned,
  waitsForProgrammer,
} from '../../../shared/domain/ticket-owner';

function ticket(over: Partial<Ticket> = {}): Ticket {
  return {
    id: 'OP-1',
    source: 'openproject',
    opId: 1,
    opType: 'DEV-Bugs Fix',
    opStatus: 'Open',
    workflowStatus: 'Backlog',
    closed: false,
    assigneeId: 'head',
    currentAssigneeId: 'head',
    ...over,
  } as Ticket;
}

describe('takesProgrammer', () => {
  it('covers the development types of myProject only', () => {
    assert.equal(takesProgrammer(ticket()), true);
    assert.equal(takesProgrammer(ticket({ opType: 'DEV-(STD)Customization' })), true);
    assert.equal(takesProgrammer(ticket({ opType: 'RD-Wish List' })), true);
    assert.equal(takesProgrammer(ticket({ opType: 'CS-Service Request' })), false);
    assert.equal(takesProgrammer(ticket({ opType: null as never })), false);
    assert.equal(takesProgrammer(ticket({ source: 'local' })), false);
  });
});

describe('missesProgrammer', () => {
  it('is true until the Programmer is filled in, whoever holds the ticket', () => {
    assert.equal(missesProgrammer(ticket()), true);
    assert.equal(missesProgrammer(ticket({ programmerId: 'dev', assigneeId: 'dev' })), false);
  });

  it('leaves rejected and cancelled tickets alone: nobody did the work', () => {
    for (const opStatus of ['Rejected/Not Applicable', 'Rejected/Cancelled', 'Cancelled']) {
      assert.equal(missesProgrammer(ticket({ opStatus, closed: true })), false);
    }
  });
});

describe('waitsForProgrammer', () => {
  it('is a ticket somebody holds that nobody has been picked to do yet', () => {
    assert.equal(waitsForProgrammer(ticket()), true);
    assert.equal(waitsForProgrammer(ticket({ assigneeId: '', currentAssigneeId: undefined })), false);
    assert.equal(waitsForProgrammer(ticket({ closed: true })), false);
    assert.equal(waitsForProgrammer(ticket({ opType: 'CS-Service Request' })), false);
  });
});

describe('assignedTo / unassigned', () => {
  it('makes the person the Programmer too, so passing the ticket on does not move the score', () => {
    const queued = ticket({ assigneeId: '', currentAssigneeId: undefined });
    const given = assignedTo(queued, 'dev');
    assert.deepEqual([given.assigneeId, given.programmerId, given.currentAssigneeId], ['dev', 'dev', 'dev']);
    const back = unassigned(given);
    assert.deepEqual([back.assigneeId, back.programmerId, back.currentAssigneeId], ['', undefined, undefined]);
  });

  it('sets only the assignee on types without a Programmer', () => {
    const given = assignedTo(ticket({ opType: 'CS-Service Request', assigneeId: '' }), 'sup');
    assert.deepEqual([given.assigneeId, given.programmerId], ['sup', undefined]);
  });
});
