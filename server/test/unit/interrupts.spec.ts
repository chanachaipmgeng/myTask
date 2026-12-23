import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { interruptedByFrom, interruptedByLabel } from '../../../shared/domain/interrupts';
import { Ticket } from '../../../shared/domain/models';
import { scoreTicket } from '../../../shared/domain/scoring';
import { workListRows } from '../../../shared/domain/work-views';

describe('interruptedByFrom: urgent tickets named in myProject', () => {
  it('reads every ticket number people type, however they separate them', () => {
    assert.deepEqual(interruptedByFrom(true, '74049/74046', 1), ['OP-74049', 'OP-74046']);
    assert.deepEqual(interruptedByFrom(true, ' 73971/73921/ ', 1), ['OP-73971', 'OP-73921']);
    assert.deepEqual(interruptedByFrom(true, '#16289, 16297\n16300', 1), ['OP-16289', 'OP-16297', 'OP-16300']);
  });

  it('lists a ticket once and never the ticket itself', () => {
    assert.deepEqual(interruptedByFrom(true, '74049/74049/73962', 73962), ['OP-74049']);
  });

  it('keeps an empty list when the box is ticked but nobody wrote which ticket', () => {
    assert.deepEqual(interruptedByFrom(true, null, 1), []);
    assert.deepEqual(interruptedByFrom(true, 'ลูกค้าแจ้งด่วน', 1), []);
  });

  it('is named in the work list and leaves the score as it is', () => {
    const late = {
      id: 'OP-1', opId: 1, track: 'RD', type: 'Feature', module: 'X', size: 'M', estimateMd: 1, actualMd: 1, weekOffset: 1,
      reviewRounds: 1, blocker: false, reopenCount: 0, varianceCode: 'NONE', closed: true, closedOn: '2026-12-21', assigneeId: 'a',
      workflowStatus: 'Done',
    } as unknown as Ticket;
    const interrupted = { ...late, interruptedBy: ['OP-2', 'OP-3'] };
    assert.deepEqual(workListRows([interrupted, late], []).map((r) => r.interruptedByLabel), ['OP-2, OP-3', '']);
    assert.equal(interruptedByLabel({ interruptedBy: [] }), 'ไม่ได้ระบุใบ');
    assert.deepEqual(scoreTicket(interrupted), scoreTicket(late));
  });

  it('says nothing when the box is not ticked', () => {
    assert.equal(interruptedByFrom(false, '74049', 1), undefined);
    assert.equal(interruptedByFrom(null, null, 1), undefined);
  });
});
