import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_RUBRICS, RubricDefinition } from '../../../shared/domain/rubrics';
import { rubricFingerprint, scoreOptionsFromRubrics } from '../../../shared/domain/score-ledger';
import {
  DEFAULT_TICKET_SCORE_WEIGHTS,
  scoreTicket,
  ticketScoreWeights,
  validateTicketScoringParams,
} from '../../../shared/domain/scoring';
import { REFERENCE_BUG_ID, SEED_TICKETS } from '../../../shared/seed';

function withTickStd(params: Record<string, unknown>, isActive = true): RubricDefinition[] {
  return Object.values(DEFAULT_RUBRICS).map((r) =>
    r.rubric_id === 'RUB-TICK-STD' ? { ...r, is_active: isActive, params } : r,
  );
}

const CUSTOM = { ontime_weight: 30, accuracy_weight: 30, review_weight: 20, reopen_weight: 20, reopen_penalty: 5 };

describe('RUB-TICK-STD weights drive scoreTicket', () => {
  const reference = SEED_TICKETS.find((t) => t.id === REFERENCE_BUG_ID)!;

  it('default rubrics keep the 40/20/20/20 scores unchanged', () => {
    const options = scoreOptionsFromRubrics(Object.values(DEFAULT_RUBRICS));
    for (const ticket of SEED_TICKETS) {
      const a = scoreTicket(ticket);
      const b = scoreTicket(ticket, options);
      assert.equal(b.total, a.total, ticket.id);
      assert.deepEqual(b.max, DEFAULT_TICKET_SCORE_WEIGHTS);
    }
  });

  it('a perfect ticket still totals 100 with custom weights', () => {
    const score = scoreTicket(reference, scoreOptionsFromRubrics(withTickStd(CUSTOM)));
    assert.equal(score.total, 100);
    assert.equal(score.week, 30);
    assert.equal(score.accuracy, 30);
    assert.equal(score.max.week, 30);
  });

  it('partial tiers scale with the weight and the reopen penalty applies', () => {
    const options = scoreOptionsFromRubrics(withTickStd(CUSTOM));
    const late = scoreTicket({ ...reference, weekOffset: 1, reopenCount: 1, reviewRounds: 3 }, options);
    assert.equal(late.week, 15);
    assert.equal(late.review, 10);
    assert.equal(late.reopen, 15);
  });

  it('exempt tickets get the full custom week and accuracy weight', () => {
    const options = scoreOptionsFromRubrics(withTickStd(CUSTOM));
    const exempt = scoreTicket({ ...reference, varianceCode: 'REQ', weekOffset: 3, actualMd: 99 }, options);
    assert.equal(exempt.week, 30);
    assert.equal(exempt.accuracy, 30);
  });

  it('falls back to defaults when weights do not sum to 100 or the rubric is inactive', () => {
    const bad = withTickStd({ ...CUSTOM, ontime_weight: 50 });
    assert.deepEqual(ticketScoreWeights(scoreOptionsFromRubrics(bad)?.rubrics), DEFAULT_TICKET_SCORE_WEIGHTS);
    const inactive = withTickStd(CUSTOM, false);
    assert.deepEqual(ticketScoreWeights(scoreOptionsFromRubrics(inactive)?.rubrics), DEFAULT_TICKET_SCORE_WEIGHTS);
  });

  it('validateTicketScoringParams rejects bad sums, negatives and oversized penalties', () => {
    assert.equal(validateTicketScoringParams(CUSTOM), null);
    assert.match(validateTicketScoringParams({ ...CUSTOM, review_weight: 25 }) ?? '', /100/);
    assert.notEqual(validateTicketScoringParams({ ...CUSTOM, ontime_weight: -10, accuracy_weight: 70 }), null);
    assert.notEqual(validateTicketScoringParams({ ...CUSTOM, reopen_penalty: 25 }), null);
  });

  it('examples and keywords on a size rubric do not change the rubric fingerprint', () => {
    const base = Object.values(DEFAULT_RUBRICS);
    const withExamples = base.map((r) =>
      r.rubric_id === 'RUB-SIZE-S'
        ? { ...r, params: { ...r.params, examples: [{ title: 'แก้ข้อความปุ่ม' }], keywords: ['typo'] } }
        : r,
    );
    assert.equal(rubricFingerprint(withExamples), rubricFingerprint(base));
  });
});
