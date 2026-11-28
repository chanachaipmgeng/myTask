import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { opinionStarsOrNull } from '../../../shared/domain/opinion-stars';
import { computeQualityAuditSummary } from '../../../shared/domain/multi-team';
import { scorePerson, scoreTicket } from '../../../shared/domain/scoring';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';

describe('opinion stars', () => {
  it('keeps only whole stars from 1 to 5', () => {
    assert.equal(opinionStarsOrNull(1), 1);
    assert.equal(opinionStarsOrNull(5), 5);
    assert.equal(opinionStarsOrNull('3'), 3);
    assert.equal(opinionStarsOrNull(0), null);
    assert.equal(opinionStarsOrNull(6), null);
    assert.equal(opinionStarsOrNull(1.5), null);
    assert.equal(opinionStarsOrNull(''), null);
    assert.equal(opinionStarsOrNull(null), null);
    assert.equal(opinionStarsOrNull(undefined), null);
  });

  it('does not change calculated ticket or person indexes', () => {
    const ticket = SEED_TICKETS.find((item) => item.closed);
    assert.ok(ticket);
    const plain = scoreTicket(ticket);
    const starred = scoreTicket({ ...ticket, qaReadinessStars: 1 });
    assert.equal(starred.total, plain.total);
    assert.equal(starred.week, plain.week);
    assert.equal(starred.accuracy, plain.accuracy);

    const person = SEED_PEOPLE.find((item) => item.id === ticket.assigneeId) ?? SEED_PEOPLE[0];
    const owned = SEED_TICKETS.filter((item) => item.assigneeId === person.id);
    const before = scorePerson(person, owned).developmentIndex;
    const after = scorePerson(
      person,
      owned.map((item) => ({ ...item, qaReadinessStars: item.id === ticket.id ? 2 : item.qaReadinessStars })),
    ).developmentIndex;
    assert.equal(after, before);
  });

  it('shows QA readiness stars on the quality ticket row', () => {
    const base = SEED_TICKETS.find((item) => item.id === 'IMP-OPEN');
    assert.ok(base);
    const report = computeQualityAuditSummary(
      [{ ...base, qaReadinessStars: 4, workflowStatus: 'In Progress', closed: false }],
      [...SEED_PEOPLE],
    );
    const row = report.dodChecklist.find((item) => item.ticketId === 'IMP-OPEN');
    assert.equal(row?.qaReadinessStars, 4);
  });
});
