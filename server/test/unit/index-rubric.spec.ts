import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { assertRubricEditable } from '../../src/api/rubrics.controller';
import {
  isReadOnlyRubric,
  rdIndexParamsFromWeights,
  withLiveIndexParams,
} from '../../../shared/domain/index-rubric';
import { DEFAULT_RUBRICS } from '../../../shared/domain/rubrics';
import {
  DEFAULT_TRACK_WEIGHTS,
  INDEX_TARGET,
  SPIKE_RATIO_MAX,
  SPIKE_RATIO_MIN,
  type TrackWeights,
} from '../../../shared/domain/scoring';

describe('P22-2 one source for the R&D index weights', () => {
  it('default RUB-IDX-RD equals what scoring really uses (weights + constants)', () => {
    assert.deepEqual(rdIndexParamsFromWeights(DEFAULT_TRACK_WEIGHTS), DEFAULT_RUBRICS['RUB-IDX-RD'].params);
  });

  it('maps research weights and the scoring constants', () => {
    const weights: TrackWeights = {
      ...DEFAULT_TRACK_WEIGHTS,
      research: { dod: 0.5, spike: 0.2, outcome: 0.2, review: 0.1 },
    };
    assert.deepEqual(rdIndexParamsFromWeights(weights), {
      dod_weight: 0.5,
      spike_weight: 0.2,
      quota_weight: 0.2,
      quality_weight: 0.1,
      target_score: INDEX_TARGET,
      spike_band_min: SPIKE_RATIO_MIN * 100,
      spike_band_max: SPIKE_RATIO_MAX * 100,
    });
  });

  it('the rubric list shows live weights, leaving other rubrics alone', () => {
    const stale = { ...DEFAULT_RUBRICS['RUB-IDX-RD'], params: { ...DEFAULT_RUBRICS['RUB-IDX-RD'].params, dod_weight: 0.9 } };
    const tick = DEFAULT_RUBRICS['RUB-TICK-STD'];
    const weights: TrackWeights = { ...DEFAULT_TRACK_WEIGHTS, research: { dod: 0.45, spike: 0.25, outcome: 0.15, review: 0.15 } };
    const [idx, other] = withLiveIndexParams([stale, tick], weights);
    assert.equal((idx.params as Record<string, number>)['dod_weight'], 0.45);
    assert.equal((idx.params as Record<string, number>)['quota_weight'], 0.15);
    assert.equal(other, tick);
  });

  it('PERSON_INDEX / RUB-IDX-* rubrics are read-only, others are not', () => {
    assert.equal(isReadOnlyRubric({ rubric_id: 'RUB-IDX-RD', category: 'PERSON_INDEX' }), true);
    assert.equal(isReadOnlyRubric({ rubric_id: 'RUB-IDX-IMP' }), true);
    assert.equal(isReadOnlyRubric({ rubric_id: 'RUB-CUSTOM', category: 'PERSON_INDEX' }), true);
    assert.equal(isReadOnlyRubric({ rubric_id: 'RUB-TICK-STD', category: 'TICKET_SCORE' }), false);
    assert.equal(isReadOnlyRubric({ rubric_id: 'RUB-SIZE-M', category: 'SIZING' }), false);
  });

  it('the rubric API refuses to edit or create an index rubric', () => {
    assert.throws(() => assertRubricEditable('RUB-IDX-RD', 'PERSON_INDEX'), BadRequestException);
    assert.throws(() => assertRubricEditable('RUB-NEW', 'PERSON_INDEX'), /โควตา & น้ำหนัก/);
    assert.doesNotThrow(() => assertRubricEditable('RUB-SIZE-M', 'SIZING'));
  });
});
