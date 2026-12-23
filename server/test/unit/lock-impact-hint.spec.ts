import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lockImpactHint } from '../../../shared/domain/kpi-snapshot';
import { scorePerson, scoreTicket } from '../../../shared/domain/scoring';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';

const base = SEED_TICKETS.find((item) => item.id === 'IMP-OPEN')!;
const person = SEED_PEOPLE.find((p) => p.id === base.assigneeId)!;
const unlogged = { ...base, id: 'NO-TIME', closed: true, closedOn: '2026-12-15', varianceCode: 'NONE' as const, estimateMd: 1, actualMd: 0 };

describe('Lock warning for closed tickets without logged time', () => {
  it('describes what the score formula really does with them', () => {
    const score = scoreTicket(unlogged);
    assert.equal(score.accuracy, score.max.accuracy);
    assert.equal(scorePerson(person, [unlogged]).closedMd, 0);

    const hint = lockImpactHint('2026-12', 655);
    assert.match(hint, /งวด 2026-12 จำนวน 655 ใบ/);
    assert.match(hint, /ความแม่นเต็ม/);
    assert.match(hint, /MD เป็น 0/);
    assert.doesNotMatch(hint, /ความแม่น[^ ]*จะว่าง/);
  });

  it('gives no warning when every closed ticket has time', () => {
    assert.match(lockImpactHint('2026-12', 0), /มี Actual MD ครบ/);
  });
});
