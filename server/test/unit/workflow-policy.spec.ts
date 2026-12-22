import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Ticket } from '../../../shared/domain/models';
import { evaluatePolicySla } from '../../../shared/domain/policy-sla';
import { pipelineReport } from '../../../shared/domain/workflow';
import { moveWorkflow } from '../../../shared/domain/workflow';
import { SEED_TICKETS } from '../../../shared/seed';

const ready: Ticket = {
  ...SEED_TICKETS[0],
  closed: false,
  closedOn: null,
  workflowStatus: 'Backlog',
  assigneeId: 'chanachai',
  firstDueOn: '2026-12-30',
  storyPoints: null,
};

describe('moving a card to In Progress', () => {
  it('does not need story points, which myProject has no field for', () => {
    assert.equal(moveWorkflow(ready, 'In Progress', '2026-12-22').ok, true);
  });

  it('still needs an assignee and a due date', () => {
    const res = moveWorkflow({ ...ready, assigneeId: '', firstDueOn: '' }, 'In Progress', '2026-12-22');
    assert.equal(res.ok, false);
    if (!res.ok) assert.match(res.message, /ผู้รับผิดชอบ.*วันส่ง/);
  });
});

describe('policy badge', () => {
  const base = { ...ready, policyDate: '2024-03-10', replyDate: '2024-03-01', alertDate: null };

  it('says an open ticket was answered in time, not that the ticket is on time', () => {
    const res = evaluatePolicySla({ ...base, dueOn: '2024-04-01' }, '2026-12-22');
    assert.equal(res.shortLabel, 'ตอบทัน · เลยกำหนด');
    assert.equal(res.tone, 'warning');
  });

  it('is green when the open ticket is not past its due date', () => {
    const res = evaluatePolicySla({ ...base, dueOn: '2026-12-30' }, '2026-12-22');
    assert.equal(res.shortLabel, 'ตอบทัน Policy');
    assert.equal(res.tone, 'success');
  });

  it('ignores the due date once the ticket is closed', () => {
    const res = evaluatePolicySla({ ...base, dueOn: '2024-04-01', closed: true, closedOn: '2024-05-01' }, '2026-12-22');
    assert.equal(res.tone, 'success');
  });
});

describe('board first-pass rate', () => {
  it('counts closed tickets only: open work has not passed QA yet', () => {
    const t = (id: string, closed: boolean, reopenCount: number) =>
      ({ id, closed, reopenCount, weekOffset: 0, workflowStatus: closed ? 'Done' : 'Backlog', assigneeId: 'a', estimateMd: 1 }) as unknown as Ticket;
    const report = pipelineReport([t('1', true, 0), t('2', true, 1), t('3', false, 0), t('4', false, 0)], []);
    assert.equal(report.firstTimePct, 50);
    assert.equal(report.firstTimeTotal, 2);
  });
});
