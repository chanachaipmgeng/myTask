import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { canReviewDispute, disputeCandidates, isDisputable } from '../../../shared/domain/dispute-rules';
import type { Ticket } from '../../../shared/domain/models';
import { SEED_TICKETS } from '../../../shared/seed';
import { V2EnterpriseController } from '../../src/api/v2-enterprise.controller';

const closedSeed = SEED_TICKETS.find((t) => t.closed)!;
const ticket = (over: Partial<Ticket>): Ticket => ({ ...closedSeed, ...over });

describe('dispute rules', () => {
  it('never lets the requester review their own request', () => {
    assert.equal(canReviewDispute({ requesterId: 'a' }, 'a'), false);
    assert.equal(canReviewDispute({ requesterId: 'a' }, 'b'), true);
  });

  it('accepts only tickets that already have a score', () => {
    assert.equal(isDisputable(ticket({ closed: true })), true);
    assert.equal(isDisputable(ticket({ closed: false, closedOn: null })), false);
  });

  it('offers scored tickets only: own first, then the latest closed', () => {
    const list = disputeCandidates(
      [
        ticket({ id: 'other-new', assigneeId: 'b', closedOn: '2026-12-20' }),
        ticket({ id: 'mine-open', assigneeId: 'a', closed: false, closedOn: null }),
        ticket({ id: 'mine-old', assigneeId: 'a', closedOn: '2026-10-01' }),
        ticket({ id: 'mine-new', assigneeId: 'a', closedOn: '2026-12-01' }),
      ],
      'a',
    );
    assert.deepEqual(list.map((t) => t.id), ['mine-new', 'mine-old', 'other-new']);
  });
});

describe('dispute endpoints', () => {
  const ctx = {
    access: 'admin',
    isAdmin: true,
    selfId: 'admin1',
    assertCanAccessTicket: () => undefined,
    assertCanAccessPerson: () => undefined,
  };
  function controller(rows: (sql: string) => unknown[]) {
    const db = {
      query: async (sql: string) => rows(sql),
      tx: async () => assert.fail('nothing may be written'),
      audit: async () => assert.fail('nothing may be written'),
    };
    return new V2EnterpriseController(db as never, { resolve: async () => ctx } as never, {} as never, {} as never);
  }

  it('refuses an admin who resolves their own request', async () => {
    const api = controller((sql) =>
      /disputes/.test(sql)
        ? [{ id: 'd1', dispute_code: 'DSP-1', ticket_id: 'T-1', requester_id: 'admin1', status: 'PENDING', created_at: '2026-12-01' }]
        : [],
    );
    await assert.rejects(api.resolveDispute('d1', { status: 'APPROVED' }, {} as never), ForbiddenException);
  });

  it('refuses a request for a ticket without a score', async () => {
    const open = ticket({ id: 'T-1', closed: false, closedOn: null });
    const api = controller((sql) => (/work_items/.test(sql) ? [{ id: 'T-1', closed: false, data: open }] : []));
    await assert.rejects(
      api.createDispute({ ticketId: 'T-1', requestedFlag: 'BLK', reason: 'x', opinionStars: 3 }, {} as never),
      BadRequestException,
    );
  });
});
