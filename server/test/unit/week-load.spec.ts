import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countsAsWeekLoad, weekLoadFor } from '../../../shared/domain/capacity';
import { isGitContribution, mapGitLabActivityEvents } from '../../../shared/domain/gitlab-activity';
import type { Person, Ticket } from '../../../shared/domain/models';
import { overdueAgeOf } from '../../../shared/domain/work-views';
import { isOnHold } from '../../../shared/domain/workflow';

const TODAY = '2026-12-21';

const tk = (over: Partial<Ticket>): Ticket =>
  ({
    id: 'OP-1',
    assigneeId: 'dev1',
    track: 'RND',
    size: 'S',
    estimateMd: 1,
    actualMd: 0,
    closed: false,
    workflowStatus: 'In Progress',
    dueOn: '2026-12-25',
    ...over,
  }) as unknown as Ticket;

const dev = { id: 'dev1', level: 'Senior', track: 'RND' } as unknown as Person;
const qa = { id: 'dev1', level: 'Senior', track: 'QA' } as unknown as Person;
const QUOTAS = { Junior: 3, Mid: 4, Senior: 5, FirstMonth: 2 } as unknown as Record<Person['level'], number>;

describe('on hold', () => {
  it('reads myProject On Hold and paused tickets', () => {
    assert.equal(isOnHold({ opStatus: ' On Hold ' }), true);
    assert.equal(isOnHold({ isPaused: true }), true);
    assert.equal(isOnHold({ opStatus: 'In progress' }), false);
  });

  it('is never overdue', () => {
    assert.equal(overdueAgeOf(tk({ dueOn: '2026-12-01' }), TODAY), 'recent');
    assert.equal(overdueAgeOf(tk({ dueOn: '2026-12-01', opStatus: 'On Hold' }), TODAY), null);
  });
});

describe('week load', () => {
  it('leaves out QA, on-hold and months-late tickets for a developer', () => {
    assert.equal(countsAsWeekLoad(tk({}), TODAY), true);
    assert.equal(countsAsWeekLoad(tk({ workflowStatus: 'Ready for QA' }), TODAY), false);
    assert.equal(countsAsWeekLoad(tk({ workflowStatus: 'In QA' }), TODAY), false);
    assert.equal(countsAsWeekLoad(tk({ opStatus: 'On Hold' }), TODAY), false);
    assert.equal(countsAsWeekLoad(tk({ dueOn: '2026-04-02' }), TODAY), false);
    assert.equal(countsAsWeekLoad(tk({ dueOn: '2026-12-01' }), TODAY), true);
    assert.equal(countsAsWeekLoad(tk({ closed: true }), TODAY), false);
  });

  it('keeps QA tickets for a QA person', () => {
    assert.equal(countsAsWeekLoad(tk({ workflowStatus: 'In QA' }), TODAY, { qaTrack: true }), true);
  });

  it('gives one number, negative when over quota', () => {
    const tickets = [
      tk({ id: 'A', estimateMd: 3 }),
      tk({ id: 'B', estimateMd: 0, size: 'XS' }),
      tk({ id: 'C', estimateMd: 9, workflowStatus: 'In QA' }),
      tk({ id: 'D', estimateMd: 9, opStatus: 'On Hold' }),
      tk({ id: 'E', estimateMd: 2, assigneeId: 'other' }),
    ];
    const week = weekLoadFor(dev, tickets, QUOTAS, [], TODAY);
    assert.equal(week.count, 2);
    assert.equal(week.guessed, 1);
    assert.equal(week.freeMd, Math.round((week.net - week.md - 1) * 10) / 10);
    const qaWeek = weekLoadFor(qa, tickets, QUOTAS, [], TODAY);
    assert.equal(qaWeek.count, 3);
    assert.ok(qaWeek.freeMd < 0);
  });
});

describe('git contribution', () => {
  it('does not count branch deletions', () => {
    const rows = mapGitLabActivityEvents([
      { id: 1, action_name: 'deleted', created_at: `${TODAY}T03:00:00Z`, push_data: { ref: 'dev', action: 'removed' } },
      { id: 2, action_name: 'pushed to', created_at: `${TODAY}T03:00:00Z`, push_data: { ref: 'dev', action: 'pushed' } },
      { id: 3, action_name: 'opened', target_type: 'MergeRequest', created_at: `${TODAY}T03:00:00Z` },
    ] as never);
    assert.deepEqual(
      rows.filter(isGitContribution).map((r) => r.kind).sort(),
      ['opened_mr', 'pushed'],
    );
  });
});

describe('git events history', () => {
  it('flags a copy cut off by the fetch cap', async () => {
    const { gitEventsHistoryFrom } = await import('../../src/integrations/gitlab/gitlab-events-store');
    const many = (from: string) =>
      Array.from({ length: 5000 }, (_, i) => ({ id: i, created_at: i === 0 ? `${from}T01:00:00Z` : `${TODAY}T01:00:00Z` }));
    assert.equal(gitEventsHistoryFrom(many('2026-10-27') as never, '2026-09-14'), '2026-10-27');
    assert.equal(gitEventsHistoryFrom(many('2026-09-15') as never, '2026-09-15'), undefined);
    assert.equal(gitEventsHistoryFrom([{ id: 1, created_at: `${TODAY}T01:00:00Z` }] as never, '2026-09-14'), undefined);
  });
});
