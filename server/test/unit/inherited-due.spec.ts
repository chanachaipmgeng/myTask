import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Ticket } from '../../../shared/domain/models';
import {
  DEFAULT_OPENPROJECT_MAPPING,
  mapWorkPackage,
  type OpWorkPackage,
} from '../../src/integrations/openproject/openproject.mapper';

/**
 * A sub-ticket opened in myProject takes over its parent's due date, which may be long past.
 * Nobody promised that day: the Policy Date people fill in afterwards is the promise.
 */
describe('a due date from before the ticket was opened', () => {
  const wp = (over: Partial<OpWorkPackage> = {}, status = 'In progress'): OpWorkPackage => ({
    id: 73734,
    subject: 'Leave report',
    estimatedTime: 'PT6H',
    dueDate: '2025-05-28',
    createdAt: '2026-12-08T03:00:00Z',
    updatedAt: '2026-12-08T03:00:00Z',
    _links: {
      status: { href: '/api/v3/statuses/1', title: status },
      type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
      project: { href: '/api/v3/projects/hrm', title: 'HRM' },
      assignee: { href: '/api/v3/users/10', title: 'Itsara' },
    },
    ...over,
  });
  const map = (ticket: OpWorkPackage, existing?: Ticket) =>
    mapWorkPackage(ticket, {
      mapping: DEFAULT_OPENPROJECT_MAPPING,
      hoursPerMd: 6,
      personByOpUser: new Map([[10, 'itsara']]),
      spentHours: new Map(),
      today: '2026-12-22',
      existing,
    });
  const dates = (t: Ticket) => [t.firstDueOn ?? null, t.dueOn];
  const policy = { customField185: '2026-12-18' };
  const sent = { customField44: '2026-12-17' };

  it('gives way to the Policy Date, so work sent by then is on time', () => {
    const ticket = map(wp({ ...policy, ...sent }, 'Closed'));
    assert.deepEqual([...dates(ticket), ticket.weekOffset], ['2026-12-18', '2026-12-18', 0]);
  });

  it('is not locked while the Policy Date is still empty; the first one filled in is', () => {
    const opened = map(wp());
    assert.deepEqual(dates(opened), [null, '2025-05-28']);
    const filled = map(wp(policy), opened);
    assert.deepEqual(dates(filled), ['2026-12-18', '2026-12-18']);
    const moved = map(wp({ customField185: '2026-12-25' }), filled);
    assert.equal(moved.firstDueOn, '2026-12-18');
  });

  it('is locked when the ticket closes and nobody ever filled in a Policy Date', () => {
    const closed = map(wp(sent, 'Closed'), map(wp()));
    assert.deepEqual([closed.firstDueOn, closed.weekOffset > 0], ['2025-05-28', true]);
  });

  it('never replaces a first due date that is already locked', () => {
    const stored = { ...map(wp(policy)), firstDueOn: '2025-05-28' };
    assert.equal(map(wp({ ...policy, ...sent }, 'Closed'), stored).firstDueOn, '2025-05-28');
  });

  it('stays when the Policy Date is from before the opening day as well', () => {
    assert.deepEqual(dates(map(wp({ customField185: '2026-12-01' }))), ['2025-05-28', '2025-05-28']);
  });

  it('leaves a due date on or after the opening day alone', () => {
    assert.deepEqual(dates(map(wp({ dueDate: '2026-12-08', ...policy }))), ['2026-12-08', '2026-12-08']);
    assert.deepEqual(dates(map(wp({ dueDate: '2026-12-30', ...policy }))), ['2026-12-30', '2026-12-30']);
  });

  it('counts the opening day in Bangkok time', () => {
    // 01:00 on 8 Dec in Bangkok is still 7 Dec in UTC.
    const early = wp({ createdAt: '2026-12-07T18:00:00Z', dueDate: '2026-12-07', ...policy });
    assert.equal(map(early).firstDueOn, '2026-12-18');
  });
});
