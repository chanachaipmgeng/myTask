import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cronIntervalMs,
  incrementalSince,
  isSyncStale,
  SYNC_OVERLAP_MS,
  updatedWindowEnd,
} from '../../src/integrations/openproject/sync-window';

describe('incrementalSince', () => {
  it('starts from when the last run started, minus the overlap', () => {
    const since = incrementalSince({
      started_at: '2026-12-08T05:15:00.000Z',
      finished_at: '2026-12-08T05:15:40.000Z',
    });
    assert.equal(since?.toISOString(), new Date(Date.parse('2026-12-08T05:15:00.000Z') - SYNC_OVERLAP_MS).toISOString());
    assert.equal(since?.toISOString(), '2026-12-08T05:05:00.000Z');
  });

  it('accepts Date values and falls back to finished_at', () => {
    assert.equal(
      incrementalSince({ started_at: null, finished_at: new Date('2026-12-08T06:00:00Z') }, 0)?.toISOString(),
      '2026-12-08T06:00:00.000Z',
    );
  });

  it('returns null without a previous run', () => {
    assert.equal(incrementalSince(null), null);
    assert.equal(incrementalSince({ started_at: 'not a date', finished_at: null }), null);
  });
});

describe('updatedWindowEnd', () => {
  it('ends a day after now so updates stamped by a faster OpenProject clock are kept', () => {
    assert.equal(updatedWindowEnd(new Date('2026-12-08T05:29:23Z')), '2026-12-09T05:29:23.000Z');
  });
});

describe('cronIntervalMs', () => {
  it('reads the gap between two runs', () => {
    assert.equal(cronIntervalMs('*/15 * * * *'), 15 * 60_000);
    assert.equal(cronIntervalMs('0 * * * *'), 60 * 60_000);
  });

  it('falls back to 15 minutes for an invalid expression', () => {
    assert.equal(cronIntervalMs('not a cron'), 15 * 60_000);
  });
});

describe('isSyncStale', () => {
  const interval = 15 * 60_000;
  const now = new Date('2026-12-08T05:50:00Z');

  it('is fresh while the last run started within interval plus grace', () => {
    assert.equal(isSyncStale('2026-12-08T05:45:00Z', now, interval), false);
    assert.equal(isSyncStale('2026-12-08T05:34:00Z', now, interval), false);
  });

  it('is stale once a tick was missed', () => {
    // last run 05:30, the 05:45 tick never happened
    assert.equal(isSyncStale('2026-12-08T05:30:00Z', now, interval), true);
  });

  it('is stale without any run', () => {
    assert.equal(isSyncStale(null, now, interval), true);
  });
});
