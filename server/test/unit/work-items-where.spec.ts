import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildWorkItemWhere, queryWorkItemFilterValues, queryWorkItemsPage } from '../../src/data/work-items.repo';

describe('buildWorkItemWhere team staging', () => {
  it('adds no staging clause by default', () => {
    const { whereSql, params } = buildWorkItemWhere({ statusScope: 'unclosed', limit: 25, offset: 0 });
    assert.equal(whereSql, 'WHERE closed = false');
    assert.deepEqual(params, []);
  });

  it('keeps RD-track tickets, and tickets of active people or former members, when staging is rd', () => {
    const { whereSql, params } = buildWorkItemWhere({
      statusScope: 'unclosed',
      rdStagingPeopleIds: ['itsara', 'watchara'],
      limit: 25,
      offset: 0,
    });
    assert.match(whereSql, /\(track = 'RD' OR \(assignee_id <> '' AND assignee_id = ANY\(\$1::text\[\]\)\) OR assignee_id IN \(/);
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
    assert.match(whereSql, /assignee_id = ANY\(\$2::text\[\]\)\) OR /);
    assert.match(whereSql, /op_project = \$3/);
    assert.deepEqual(params, [['a'], ['a', 'b'], 'HOMA']);
  });
});

describe('buildWorkItemWhere team scope with unowned tickets', () => {
  it('adds the team tracks’ tickets that have no assignee', () => {
    const { whereSql, params } = buildWorkItemWhere({
      statusScope: 'unclosed',
      assigneeIds: ['a', 'b'],
      unowned: { tracks: ['RD', 'RND'], knownAssigneeIds: null },
      limit: 25,
      offset: 0,
    });
    assert.equal(
      whereSql,
      "WHERE closed = false AND (assignee_id = ANY($1::text[]) OR (track = ANY($2::text[]) AND COALESCE(assignee_id, '') = ''))",
    );
    assert.deepEqual(params, [['a', 'b'], ['RD', 'RND']]);
  });

  it('also adds tickets assigned outside the roster when the caller may see them', () => {
    const { whereSql, params } = buildWorkItemWhere({
      assigneeIds: ['a'],
      unowned: { tracks: ['RD'], knownAssigneeIds: ['a', 'c'] },
      limit: 25,
      offset: 0,
    });
    assert.match(
      whereSql,
      /\(assignee_id = ANY\(\$1::text\[\]\) OR \(track = ANY\(\$2::text\[\]\) AND \(COALESCE\(assignee_id, ''\) = '' OR NOT \(assignee_id = ANY\(\$3::text\[\]\)\)\)\)\)/,
    );
    assert.deepEqual(params, [['a'], ['RD'], ['a', 'c']]);
  });

  it('ignores the option without a team scope or without tracks', () => {
    const open = buildWorkItemWhere({ unowned: { tracks: ['RD'], knownAssigneeIds: null }, limit: 25, offset: 0 });
    assert.doesNotMatch(open.whereSql, /track = ANY/);
    const noTracks = buildWorkItemWhere({
      assigneeIds: ['a'],
      unowned: { tracks: [], knownAssigneeIds: null },
      limit: 25,
      offset: 0,
    });
    assert.doesNotMatch(noTracks.whereSql, /track = ANY/);
  });
});

describe('buildWorkItemWhere column filters', () => {
  it('matches any ticked value of one column and all columns together', () => {
    const { whereSql, params } = buildWorkItemWhere({
      limit: 25,
      offset: 0,
      filters: [
        { field: 'workflowStatus', operator: 'equal', value: 'In Progress' },
        { field: 'workflowStatus', operator: 'equal', value: 'In QA' },
        { field: 'size', operator: 'equal', value: 'M' },
      ],
    });
    assert.equal(
      whereSql,
      "WHERE (LOWER(COALESCE(workflow_status,'')) = LOWER($1) OR LOWER(COALESCE(workflow_status,'')) = LOWER($2))" +
        " AND LOWER(COALESCE(data->>'size','')) = LOWER($3)",
    );
    assert.deepEqual(params, ['In Progress', 'In QA', 'M']);
  });

  it('filters the shown type as myProject type, else scorecard type', () => {
    const { whereSql } = buildWorkItemWhere({
      limit: 25,
      offset: 0,
      filters: [{ field: 'displayType', operator: 'contains', value: 'Bug' }],
    });
    assert.equal(whereSql, "WHERE COALESCE(COALESCE(NULLIF(op_type, ''), data->>'type'),'') ILIKE $1");
  });

  it('ignores fields it cannot filter', () => {
    const { whereSql, params } = buildWorkItemWhere({
      limit: 25,
      offset: 0,
      filters: [{ field: 'score; DROP TABLE x', operator: 'equal', value: '1' }],
    });
    assert.equal(whereSql, '');
    assert.deepEqual(params, []);
  });
});

describe('queryWorkItemFilterValues', () => {
  it('lists distinct values without the column own ticks', async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const db = {
      query: async (sql: string, params: unknown[]) => {
        calls.push({ sql, params });
        return [{ value: 'In Progress' }, { value: 'In QA' }];
      },
    };
    const values = await queryWorkItemFilterValues(db as never, {
      statusScope: 'unclosed',
      limit: 1,
      offset: 0,
      filters: [
        { field: 'workflowStatus', operator: 'equal', value: 'In QA' },
        { field: 'size', operator: 'equal', value: 'M' },
      ],
    }, 'workflowStatus');
    assert.deepEqual(values, ['In Progress', 'In QA']);
    assert.match(calls[0].sql, /SELECT DISTINCT workflow_status AS value FROM work_items/);
    assert.match(calls[0].sql, /closed = false AND LOWER\(COALESCE\(data->>'size',''\)\) = LOWER\(\$1\) AND COALESCE\(workflow_status,''\) <> ''/);
    assert.deepEqual(calls[0].params, ['M', 300]);
  });

  it('returns nothing for an unknown field without querying', async () => {
    let queried = false;
    const db = { query: async () => { queried = true; return []; } };
    assert.deepEqual(await queryWorkItemFilterValues(db as never, { limit: 1, offset: 0 }, 'score'), []);
    assert.equal(queried, false);
  });
});

describe('work item page sort', () => {
  async function orderBy(sort: string): Promise<string> {
    let page = '';
    const db = {
      query: async (sql: string) => {
        if (/ORDER BY/.test(sql)) page = sql;
        return [];
      },
    };
    await queryWorkItemsPage(db as never, { sort, limit: 5, offset: 0 });
    return page;
  }

  it('orders by attention on the server', async () => {
    const sql = await orderBy('attention');
    assert.match(sql, /WHEN closed THEN/);
    assert.match(sql, /- 90 THEN/);
    assert.match(sql, /\^\\d\{4\}-/);
  });

  it('falls back to id for an unknown sort', async () => {
    assert.match(await orderBy('drop table'), /ORDER BY id ASC/);
  });
});
