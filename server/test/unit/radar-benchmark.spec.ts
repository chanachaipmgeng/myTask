import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Track } from '../../../shared/domain/models';
import { testResultText } from '../../../shared/domain/op-fields';
import { radarBenchmark } from '../../../shared/domain/person-dashboard';

const row = (track: Track, closedCount: number, planRawPct: number, weighted = 80, sidePct = 0) => ({
  track,
  closedCount,
  planRawPct,
  weighted,
  sidePct,
});

describe('Radar benchmark: people of the same track who closed work', () => {
  it('leaves out people who closed nothing', () => {
    const rows = [row('RD', 5, 90, 84), row('RD', 3, 70, 80), row('RD', 1, 80, 82), row('RD', 0, 0, 0), row('RD', 0, 0, 0)];
    assert.deepEqual(radarBenchmark(rows, 'RD'), { people: 3, quota: 80, ticketScore: 82, side: 0 });
  });

  it('leaves out other tracks, which record their MD in another way', () => {
    const rows = [row('RD', 5, 90), row('RND', 5, 70), row('RD', 2, 80), row('Implement', 40, 1), row('SUP', 90, 0)];
    assert.equal(radarBenchmark(rows, 'RND')!.quota, 80);
  });

  it('counts at most 100 per person, as the line of the person does', () => {
    const rows = [row('RD', 5, 300), row('RD', 5, 50), row('RD', 5, 60)];
    assert.equal(radarBenchmark(rows, 'RD')!.quota, 70);
  });

  it('has no benchmark with fewer than three people, which would show the score of one colleague', () => {
    assert.equal(radarBenchmark([row('RD', 4, 60), row('RD', 4, 60), row('RD', 0, 0), row('QA', 4, 60)], 'RD'), null);
  });
});

describe('Test result of a ticket as text', () => {
  it('keeps the wording of myProject', () => {
    assert.equal(testResultText('ทดสอบตามเทสเคส'), 'ทดสอบตามเทสเคส');
  });

  it('never shows the raw value of a tick box', () => {
    assert.equal(testResultText('true'), 'ผ่าน');
    assert.equal(testResultText('false'), 'ยังไม่ติ๊ก');
    assert.equal(testResultText(' '), '');
    assert.equal(testResultText(null), '');
  });
});
