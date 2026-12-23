import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Person, Ticket } from '../../../shared/domain/models';
import { buildPeopleRoster } from '../../../shared/domain/people-roster';
import { personDashboard } from '../../../shared/domain/person-dashboard';
import { DEFAULT_TRACK_WEIGHTS, type TrackWeights, scorePerson } from '../../../shared/domain/scoring';

const dev = (track: Person['track'] = 'RD') =>
  ({ id: 'a', nickname: 'a', fullName: 'a', track, level: 'Mid', plannedMd: 4, role: '', access: 'member' }) as Person;

let seq = 0;
const ticket = (type: Ticket['type'], over: Partial<Ticket> = {}): Ticket => ({
  id: `T${++seq}`,
  track: 'RD',
  type,
  module: 'Core',
  size: 'M',
  estimateMd: 1,
  actualMd: 1,
  weekOffset: 0,
  reviewRounds: 0,
  blocker: false,
  reopenCount: 0,
  varianceCode: 'NONE',
  closed: true,
  dodPassed: true,
  inTimeBox: false,
  childTicketsSized: false,
  unplanned: false,
  assigneeId: 'a',
  closedOn: '2026-12-10',
  workingDaysLeft: null,
  note: '',
  ...over,
});
const goodSpike = () => ticket('Spike', { inTimeBox: true, childTicketsSized: true });
/** Closed two weeks late: 60 of 100, so a part that is mixed up shows. */
const late = { weekOffset: 2 };
const near = (actual: number, expected: number, what: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, expected ${expected}`);
const r = DEFAULT_TRACK_WEIGHTS.research;

describe('R&D index leaves out the parts a person had no work for', () => {
  it('everyone with all four parts keeps the score they had', () => {
    const s = scorePerson(dev(), [ticket('Feature', late), ticket('Bug-Fix'), goodSpike()]);
    near(
      s.developmentIndex,
      r.dod * s.dodWeightedScore + r.spike * s.spikeQuality + r.outcome * s.outcomeIndexPct + r.review * s.reviewReopenQuality,
      'index',
    );
    assert.deepEqual(s.research, { ...r, allClosed: false });
  });

  it('without a Spike to measure, its share goes to the other parts', () => {
    const s = scorePerson(dev(), [ticket('Feature', late), ticket('Bug-Fix')]);
    near(s.developmentIndex, (r.dod * s.dodWeightedScore + r.outcome * 100 + r.review * 100) / (1 - r.spike), 'index');
    near(s.research!.dod + s.research!.spike + s.research!.outcome + s.research!.review, 1, 'weights add up');
    assert.equal(s.research!.spike, 0);
    // A Spike with neither field filled in says nothing about its quality.
    const unmeasured = scorePerson(dev(), [ticket('Feature', late), ticket('Bug-Fix'), ticket('Spike')]);
    assert.equal(unmeasured.research!.spike, 0);
  });

  it('a Spike that was measured and fell short still counts', () => {
    const s = scorePerson(dev(), [ticket('Feature'), ticket('Spike', { inTimeBox: true })]);
    assert.deepEqual([s.spikeQuality, s.research!.spike], [0, r.spike]);
    near(s.developmentIndex, 75, 'index');
  });

  it('with only bugs closed, the DoD part is the score of everything closed and the accepted MD part is left out', () => {
    const s = scorePerson(dev(), [ticket('Bug-Fix', late), ticket('Bug-Fix', late), ticket('Feature', { closed: false, closedOn: null })]);
    assert.ok(s.weightedScore > 0 && s.weightedScore < 100);
    near(s.developmentIndex, (r.dod * s.weightedScore + r.review * 100) / (r.dod + r.review), 'index');
    assert.deepEqual([s.research!.outcome, s.research!.allClosed], [0, true]);
  });

  it('a closed Feature that did not pass DoD is not excused', () => {
    const s = scorePerson(dev(), [ticket('Feature', { dodPassed: false }), ticket('Bug-Fix')]);
    assert.equal(s.research!.allClosed, false);
    near(s.developmentIndex, (r.review * 100) / (1 - r.spike), 'index');
  });

  it('nothing closed is still 0', () => {
    assert.equal(scorePerson(dev(), [ticket('Feature', { closed: false, closedOn: null })]).developmentIndex, 0);
    assert.equal(scorePerson(dev(), []).developmentIndex, 0);
  });

  it('works from the weights an admin set, also when the parts left weigh nothing', () => {
    const weights = (research: TrackWeights['research']): TrackWeights => ({ ...DEFAULT_TRACK_WEIGHTS, research });
    const own = [ticket('Feature', late)];
    const half = scorePerson(dev(), own, weights({ dod: 0.5, spike: 0.5, outcome: 0, review: 0 }));
    near(half.developmentIndex, half.dodWeightedScore, 'index');
    assert.equal(scorePerson(dev(), own, weights({ dod: 0, spike: 1, outcome: 0, review: 0 })).developmentIndex, 0);
  });

  it('other tracks are scored as before and carry no R&D weights', () => {
    for (const track of ['Implement', 'QA', 'UXBA', 'SUP', 'INFRA'] as const) {
      assert.equal('research' in scorePerson(dev(track), [ticket('Bug-Fix')]), false, track);
    }
  });
});

describe('the pages show the R&D weights that were used', () => {
  const kpi = (view: ReturnType<typeof personDashboard>, id: string) => view.kpis.find((k) => k.id === id)!;
  const weightOf = (criterion: string) => Number(/น้ำหนัก ([\d.]+)%/.exec(criterion)?.[1] ?? 0) / 100;

  it('the weights on the page rebuild the index', () => {
    for (const own of [
      [ticket('Feature', late), goodSpike()],
      [ticket('Feature', late), ticket('Bug-Fix')],
      [ticket('Bug-Fix', late)],
    ]) {
      const s = scorePerson(dev(), own);
      const view = personDashboard(dev(), own, { asOf: '2026-12-24' });
      const rebuilt =
        weightOf(kpi(view, 'dod').criterion) * (s.research!.allClosed ? s.weightedScore : s.dodWeightedScore) +
        weightOf(kpi(view, 'spike').criterion) * s.spikeQuality +
        weightOf(kpi(view, 'outcome').criterion) * s.outcomeIndexPct +
        weightOf(kpi(view, 'review').criterion) * s.reviewReopenQuality;
      assert.ok(Math.abs(rebuilt - s.developmentIndex) < 0.15, `${rebuilt} vs ${s.developmentIndex}`);
    }
  });

  it('a part that is not counted shows a dash and why, in the cards and in the formula', () => {
    const view = personDashboard(dev(), [ticket('Bug-Fix', late)], { asOf: '2026-12-24' });
    for (const id of ['spike', 'outcome']) {
      assert.equal(kpi(view, id).value, '—', id);
      assert.match(kpi(view, id).criterion, /^ไม่นับ/, id);
    }
    assert.match(view.formula, /ไม่นับ/);
    assert.doesNotMatch(view.calculation, /Spike|รับเข้า/);
    const full = personDashboard(dev(), [ticket('Feature'), goodSpike()], { asOf: '2026-12-24' });
    assert.match(full.formula, /DoD 40% \+ คุณภาพ Spike 25% \+ .* 20% \+ .* 15%$/);
    assert.equal(kpi(full, 'spike').value, '100.0');
  });

  it('the people table shows the ticket score the index used', () => {
    const own = [ticket('Bug-Fix', late)];
    const row = buildPeopleRoster([dev()], own)[0]!;
    assert.ok(Math.abs(row.weighted - scorePerson(dev(), own).weightedScore) < 0.05, String(row.weighted));
  });
});
