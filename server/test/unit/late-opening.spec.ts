import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summarizeDataGaps } from '../../../shared/domain/data-gaps';
import { buildDeliveryTimeline } from '../../../shared/domain/delivery-timeline';
import { lateOpeningState, withLateOpeningDecision } from '../../../shared/domain/late-opening';
import { Ticket, Track } from '../../../shared/domain/models';
import { workListRows } from '../../../shared/domain/work-views';
import { moveWorkflow } from '../../../shared/domain/workflow';
import {
  DEFAULT_OPENPROJECT_MAPPING,
  mapWorkPackage,
  type OpWorkPackage,
} from '../../src/integrations/openproject/openproject.mapper';

/**
 * R&D sometimes does the work first and opens the ticket afterwards, because nobody opened one for them.
 * The status then changes after the opening day, long after the work was really sent.
 */
describe('a ticket opened after the work was sent', () => {
  const RECEIPT = 'customField43';
  const REPLY = 'customField44';
  const POLICY = 'customField185';
  const INTERNAL = 'myHR Corporation - R&D Internal Development';
  const [RD, LEAD_RD, SUPPORT] = [10, 11, 12];

  const wp = (over: Partial<OpWorkPackage> = {}, links: { author?: number; project?: string } = {}): OpWorkPackage => ({
    id: 61332,
    subject: 'Leave report',
    estimatedTime: 'PT6H',
    dueDate: '2026-02-24',
    createdAt: '2026-03-18T03:00:00Z',
    updatedAt: '2026-03-23T03:00:00Z',
    [RECEIPT]: '2026-02-03',
    [REPLY]: '2026-02-20',
    [POLICY]: '2026-02-24',
    _links: {
      status: { href: '/api/v3/statuses/1', title: 'Closed' },
      type: { href: '/api/v3/types/1', title: 'DEV-Customization' },
      project: { href: '/api/v3/projects/7', title: links.project ?? INTERNAL },
      assignee: { href: '/api/v3/users/10', title: 'Dev' },
      author: { href: `/api/v3/users/${links.author ?? RD}`, title: 'Opener' },
    },
    ...over,
  });
  const map = (ticket: OpWorkPackage, existing?: Ticket, tracks: Partial<Record<string, Track>> = {}) =>
    mapWorkPackage(ticket, {
      mapping: DEFAULT_OPENPROJECT_MAPPING,
      hoursPerMd: 6,
      personByOpUser: new Map([[RD, 'dev'], [LEAD_RD, 'lead'], [SUPPORT, 'sup']]),
      personTrackById: new Map(Object.entries({ dev: 'RD', lead: 'RD', sup: 'SUP', ...tracks }) as [string, Track][]),
      spentHours: new Map(),
      today: '2026-12-23',
      // Entered Ready for QA the day after the ticket was opened: three weeks after the due date.
      activities: [{ createdAt: '2026-03-19T03:00:00Z', details: [{ raw: 'Status changed from New to *Developed' }] }],
      existing,
    });
  const result = (t: Ticket) => [lateOpeningState(t), t.weekOffset];

  it('is on time when R&D opened it in an internal project and the Reply Date is by the due date', () => {
    assert.deepEqual(result(map(wp())), ['counted', 0]);
    assert.deepEqual(result(map(wp({}, { author: LEAD_RD }))), ['counted', 0]);
    assert.deepEqual(map(wp()).lateOpening, {
      openedOn: '2026-03-18',
      openedById: 'dev',
      trusted: true,
      sentOn: '2026-02-20',
    });
  });

  it('is measured from the Reply Date, not simply forgiven', () => {
    assert.deepEqual(result(map(wp({ [REPLY]: '2026-03-10' }))), ['counted', 2]);
  });

  it('waits for a lead when another team opened it, or it is for a customer', () => {
    const late = map(wp({}, { project: 'Demo' })).weekOffset;
    assert.ok(late > 1);
    assert.deepEqual(result(map(wp({}, { author: SUPPORT }))), ['waiting', late]);
    assert.deepEqual(result(map(wp({}, { author: 99 }))), ['waiting', late]);
    assert.deepEqual(result(map(wp({}, { project: 'Demo' }))), ['waiting', late]);
  });

  it('waits for a lead when the work was sent before it was received: one of the dates is wrong', () => {
    assert.equal(lateOpeningState(map(wp({ [RECEIPT]: '2026-02-23' }))), 'waiting');
  });

  it('only notes it when just the Receipt Date is from before the opening day', () => {
    const ticket = map(wp({ [REPLY]: '2026-03-19' }));
    assert.deepEqual([lateOpeningState(ticket), ticket.lateOpening?.sentOn], ['noted', null]);
  });

  it('says nothing without a date people typed, on an ordinary ticket, or outside R&D', () => {
    assert.equal(map(wp({ [RECEIPT]: null, [REPLY]: null, startDate: '2026-01-05' })).lateOpening, undefined);
    assert.equal(map(wp({ [RECEIPT]: '2026-03-18', [REPLY]: '2026-03-18' })).lateOpening, undefined);
    assert.equal(map(wp(), undefined, { dev: 'SUP' }).lateOpening, undefined);
  });

  it('keeps what a lead decided until the Reply Date changes', () => {
    const waiting = map(wp({}, { author: SUPPORT }));
    const accepted = withLateOpeningDecision(waiting, 'accepted', 'lead');
    assert.deepEqual(result(accepted), ['counted', 0]);
    assert.deepEqual(result(map(wp({}, { author: SUPPORT }), accepted)), ['counted', 0]);
    assert.equal(lateOpeningState(map(wp({ [REPLY]: '2026-02-19' }, { author: SUPPORT }), accepted)), 'waiting');

    const rejected = withLateOpeningDecision(map(wp()), 'rejected', 'lead');
    assert.deepEqual(result(rejected), ['rejected', waiting.weekOffset]);
    assert.deepEqual(result(map(wp(), rejected)), ['rejected', waiting.weekOffset]);
  });

  it('does not change when the person who opened it moves to another team later', () => {
    const stored = map(wp({}, { author: LEAD_RD }));
    assert.deepEqual(result(map(wp({}, { author: LEAD_RD }), stored, { lead: 'SUP' })), ['counted', 0]);
  });

  it('takes a Policy Date from before the opening day, but only from R&D in an internal project', () => {
    const inherited = { dueDate: '2025-05-28' };
    assert.deepEqual([map(wp(inherited)).firstDueOn, map(wp(inherited)).weekOffset], ['2026-02-24', 0]);
    assert.equal(map(wp(inherited, { author: SUPPORT })).firstDueOn, '2025-05-28');
    const locked = { ...map(wp()), firstDueOn: '2026-02-10' };
    assert.equal(map(wp(inherited), locked).firstDueOn, '2026-02-10');
  });

  it('stays measured from the Reply Date when the card is moved on the board', () => {
    const open = { ...map(wp()), closed: false, closedOn: null, workflowStatus: 'In QA' as const, mrLink: 'http://git/mr/1' };
    const moved = moveWorkflow(open, 'Ready for QA', '2026-12-23');
    assert.ok(moved.ok);
    assert.equal(moved.ticket.weekOffset, 0);
  });

  it('shows where a lead has to look, and which day counted', () => {
    const [counted, waiting] = [map(wp()), map(wp({}, { author: SUPPORT }))];
    assert.equal(summarizeDataGaps([counted, waiting]).byCode['late-opening'], 1);
    assert.deepEqual(
      workListRows([counted, waiting, { ...counted, lateOpening: undefined }], []).map((r) => r.lateOpeningLabel),
      ['เปิดย้อนหลัง', 'เปิดย้อนหลัง · รอยืนยัน', ''],
    );
    const sent = (t: Ticket) => buildDeliveryTimeline(t).find((s) => s.id === 'ready-qa')?.at;
    assert.equal(sent(counted), '2026-02-20');
    assert.notEqual(sent(waiting), '2026-02-20');
  });
});
