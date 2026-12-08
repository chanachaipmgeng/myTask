import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWorkItemWhere } from '../../src/data/work-items.repo';

describe('buildWorkItemWhere team staging', () => {
  it('adds no staging clause by default', () => {
    const { whereSql, params } = buildWorkItemWhere({ statusScope: 'unclosed', limit: 25, offset: 0 });
    assert.equal(whereSql, 'WHERE closed = false');
    assert.deepEqual(params, []);
  });

  it('keeps RD-track tickets or tickets of active people when staging is rd', () => {
    const { whereSql, params } = buildWorkItemWhere({
      statusScope: 'unclosed',
      rdStagingPeopleIds: ['itsara', 'watchara'],
      limit: 25,
      offset: 0,
    });
    assert.match(whereSql, /\(track = 'RD' OR \(assignee_id <> '' AND assignee_id = ANY\(\$1::text\[\]\)\)\)/);
    assert.deepEqual(params, [['itsara', 'watchara']]);
  });

  it('numbers parameters after the assignee scope', () => {
    const { whereSql, params } = buildWorkItemWhere({
      assigneeIds: ['a'],
      rdStagingPeopleIds: ['a', 'b'],
      project: 'HOMA',
      limit: 25,
      offset: 0,
    });
    assert.match(whereSql, /assignee_id = ANY\(\$1::text\[\]\)/);
    assert.match(whereSql, /assignee_id = ANY\(\$2::text\[\]\)\)\)/);
    assert.match(whereSql, /op_project = \$3/);
    assert.deepEqual(params, [['a'], ['a', 'b'], 'HOMA']);
  });
});
