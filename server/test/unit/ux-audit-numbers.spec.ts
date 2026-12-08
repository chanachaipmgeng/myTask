import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Ticket } from '../../../shared/domain/models';
import { computeHandoffSlaSummary, computeQualityAuditSummary } from '../../../shared/domain/multi-team';
import { pipelineReport } from '../../../shared/domain/workflow';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';

const base = SEED_TICKETS.find((item) => item.id === 'IMP-OPEN')!;

function make(id: string, patch: Partial<Ticket>): Ticket {
  return { ...base, id, blocker: false, varianceCode: 'NONE', reopenCount: 0, ...patch };
}

describe('UX audit: numbers that must agree', () => {
  it('handoff: closed blockers are not counted and the blocker panel never falls back to closed tickets', () => {
    const tickets = [
      make('T-CLOSED-BLK', { closed: true, workflowStatus: 'Done', blocker: true }),
      make('T-CLOSED-REOPEN', { closed: true, workflowStatus: 'Done', reopenCount: 2 }),
      make('T-BACK-IN-QA', { closed: false, workflowStatus: 'In QA', reopenCount: 1 }),
    ];
    const report = computeHandoffSlaSummary(tickets, [], [...SEED_PEOPLE]);
    assert.equal(report.kpis.blockedCount, 0);
    assert.equal(report.kpis.reopenedWaitingCount, 0);
    assert.equal(report.blockerMatrix.length, 0);
  });

  it('handoff: KPI and blocker panel count the same open tickets', () => {
    const tickets = [
      make('T-BLK', { closed: false, workflowStatus: 'In Progress', varianceCode: 'BLK' }),
      make('T-ENV', { closed: false, workflowStatus: 'In Progress', varianceCode: 'ENV' }),
      make('T-REOPEN', { closed: false, workflowStatus: 'Reopened', reopenCount: 1 }),
      make('T-REQ', { closed: false, workflowStatus: 'In Progress', varianceCode: 'REQ' }),
    ];
    const report = computeHandoffSlaSummary(tickets, [], [...SEED_PEOPLE]);
    assert.equal(report.kpis.blockedCount, 2);
    assert.equal(report.kpis.reopenedWaitingCount, 1);
    const panelTotal = report.blockerMatrix.reduce((sum, item) => sum + item.ticketCount, 0);
    assert.equal(panelTotal, report.kpis.blockedCount + report.kpis.reopenedWaitingCount);
    const reqRow = report.tickets.find((row) => row.ticketId === 'T-REQ');
    assert.equal(reqRow?.blockerFlag, undefined, 'REQ variance is not a blocker');
  });

  it('quality: open reopened tickets are reported next to the closed-only reopen rate', () => {
    const tickets = [
      make('Q-OPEN-1', { closed: false, workflowStatus: 'Reopened', reopenCount: 1 }),
      make('Q-OPEN-2', { closed: false, workflowStatus: 'In Progress', reopenCount: 2 }),
      make('Q-CLOSED', { closed: true, workflowStatus: 'Done', reopenCount: 0 }),
    ];
    const report = computeQualityAuditSummary(tickets, [...SEED_PEOPLE]);
    assert.equal(report.kpis.reopenCount, 0);
    assert.equal(report.kpis.reopenOpenCount, 2);
    assert.equal(report.reopenEscapes.length, report.kpis.reopenCount + report.kpis.reopenOpenCount);
  });

  it('pipeline velocity reports estimate MD and how many Done tickets carry story points', () => {
    const tickets = [
      make('V-1', { closed: true, workflowStatus: 'Done', storyPoints: null, estimateMd: 1.5 }),
      make('V-2', { closed: true, workflowStatus: 'Done', storyPoints: null, estimateMd: 0 }),
      make('V-3', { closed: false, workflowStatus: 'In Progress', storyPoints: null, estimateMd: 3 }),
    ];
    const report = pipelineReport(tickets, [...SEED_PEOPLE]);
    assert.equal(report.doneTotal, 2);
    assert.equal(report.donePointed, 0);
    assert.equal(report.velocity.length, 1);
    assert.equal(report.velocity[0].points, 0);
    assert.equal(report.velocity[0].md, 1.5);
    assert.equal(report.velocity[0].doneCount, 2);

    const pointed = pipelineReport(
      [...tickets, make('V-4', { closed: true, workflowStatus: 'Done', storyPoints: 3, estimateMd: 1 })],
      [...SEED_PEOPLE],
    );
    assert.equal(pointed.donePointed, 1);
    assert.equal(pointed.velocity[0].points, 3);
  });
});
