import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { weeksLate } from '../../../shared/domain/work-calendar';
import {
  DEFAULT_OPENPROJECT_MAPPING,
  autoMatchCustomFieldsFromSchema,
  countReopens,
  interpretUnitTestLabel,
  isoDurationToHours,
  liveTicketFields,
  mapWorkPackage,
  sizeFromEstimate,
  validateMapping,
  workingDaysBetween,
  type MapContext,
  type OpWorkPackage,
} from '../../src/integrations/openproject/openproject.mapper';
import { alertsForTicket } from '../../../shared/domain/alerts';
import { Ticket } from '../../../shared/domain/models';
import {
  matchPriorityTypeSlaRule,
  resolveTicketSlaAndDueDates,
} from '../../../shared/domain/policy-sla';

describe('isoDurationToHours', () => {
  it('parses hours and fractional hours', () => {
    assert.equal(isoDurationToHours('PT8H'), 8);
    assert.equal(isoDurationToHours('PT0.5H'), 0.5);
    assert.equal(isoDurationToHours('PT1H30M'), 1.5);
  });

  it('treats P1D as 24 hours', () => {
    assert.equal(isoDurationToHours('P1D'), 24);
    assert.equal(isoDurationToHours('P1DT2H'), 26);
  });
});

describe('sizeFromEstimate', () => {
  it('maps man-days to size buckets', () => {
    assert.equal(sizeFromEstimate(0.25), 'XS');
    assert.equal(sizeFromEstimate(0.5), 'S');
    assert.equal(sizeFromEstimate(1), 'M');
    assert.equal(sizeFromEstimate(2), 'L');
    assert.equal(sizeFromEstimate(5), 'XL');
  });
});

describe('mapWorkPackage', () => {
  const baseCtx = (): MapContext => ({
    mapping: DEFAULT_OPENPROJECT_MAPPING,
    hoursPerMd: 6,
    personByOpUser: new Map([[10, 'itsara']]),
    spentHours: new Map([[100, 12]]),
    today: '2026-11-12',
  });

  const sampleWp = (): OpWorkPackage => ({
    id: 100,
    subject: 'Fix login',
    estimatedTime: 'PT6H',
    dueDate: '2026-11-20',
    updatedAt: '2026-11-10T10:00:00Z',
    _links: {
      status: { href: '/api/v3/statuses/1', title: 'In progress' },
      type: { href: '/api/v3/types/1', title: 'Bug' },
      project: { href: '/api/v3/projects/demo', title: 'Demo' },
      assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      category: { href: '/api/v3/categories/1', title: 'Auth' },
    },
  });

  it('maps estimate/actual MD, status, type, and assignee', () => {
    const ticket = mapWorkPackage(sampleWp(), baseCtx());
    assert.equal(ticket.id, 'OP-100');
    assert.equal(ticket.estimateMd, 1);
    assert.equal(ticket.actualMd, 2);
    assert.equal(ticket.workflowStatus, 'In Progress');
    assert.equal(ticket.type, 'Bug-Fix');
    assert.equal(ticket.assigneeId, 'itsara');
    assert.equal(ticket.module, 'Auth');
    assert.equal(ticket.source, 'openproject');
  });

  it('maps priority and Unit Test / Check pass CF into ticket + DoD checklist', () => {
    const mapping = {
      ...DEFAULT_OPENPROJECT_MAPPING,
      customFields: {
        ...DEFAULT_OPENPROJECT_MAPPING.customFields,
        unitTest: 'customField90',
        checkPass: 'customField91',
      },
    };
    const wp: OpWorkPackage = {
      ...sampleWp(),
      customField90: 'ไม่ได้ทดสอบ',
      customField91: 'no',
      _links: {
        ...sampleWp()._links,
        priority: { href: '/api/v3/priorities/2', title: 'Normal' },
      },
    };
    const ticket = mapWorkPackage(wp, { ...baseCtx(), mapping });
    assert.equal(ticket.priority, 'Normal');
    assert.equal(liveTicketFields(wp, mapping).opUnitTest, 'ไม่ได้ทดสอบ');
    assert.equal(ticket.opCheckPass, false);
    assert.equal(ticket.dodChecklist?.unitTest, false);
  });

  it('interpretUnitTestLabel handles Thai and English evidence labels', () => {
    assert.equal(interpretUnitTestLabel('ไม่ได้ทดสอบ'), false);
    assert.equal(interpretUnitTestLabel('ผ่านแล้ว'), true);
    assert.equal(interpretUnitTestLabel('tested'), true);
    assert.equal(interpretUnitTestLabel('unknown-label'), null);
  });

  it('maps _links.parent to opParentId and parentId', () => {
    const wpWithParent: OpWorkPackage = {
      ...sampleWp(),
      _links: {
        ...sampleWp()._links,
        parent: { href: '/api/v3/work_packages/42', title: 'Parent Epic' },
      },
    };
    const ticket = mapWorkPackage(wpWithParent, baseCtx());
    assert.equal(ticket.opParentId, 42);
    assert.equal(ticket.parentId, 'OP-42');
  });

  it('keeps local-only fields on resync', () => {
    const existing: Ticket = {
      id: 'OP-100',
      track: 'Implement',
      type: 'Bug-Fix',
      module: 'Auth',
      size: 'S',
      estimateMd: 1,
      actualMd: 1,
      weekOffset: 0,
      reviewRounds: 3,
      blocker: false,
      reopenCount: 0,
      varianceCode: 'NONE',
      closed: false,
      dodPassed: false,
      inTimeBox: false,
      childTicketsSized: false,
      unplanned: false,
      assigneeId: 'itsara',
      closedOn: null,
      workingDaysLeft: 4,
      note: 'local note',
      mrLink: 'https://gitlab.example/mr/1',
      source: 'openproject',
      opId: 100,
      firstDueOn: '2026-11-18',
    };
    const ticket = mapWorkPackage(sampleWp(), { ...baseCtx(), existing });
    assert.equal(ticket.reviewRounds, 3);
    assert.equal(ticket.note, 'local note');
    assert.equal(ticket.mrLink, 'https://gitlab.example/mr/1');
    assert.equal(ticket.firstDueOn, '2026-11-18');
    assert.equal(ticket.estimateMd, 1);
    assert.equal(ticket.actualMd, 2);
  });

  it('locks firstDueOn when OpenProject dueDate changes', () => {
    const existing: Ticket = {
      id: 'OP-100',
      track: 'Implement',
      type: 'Bug-Fix',
      module: 'Auth',
      size: 'S',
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
      assigneeId: 'itsara',
      closedOn: '2026-11-27',
      workingDaysLeft: null,
      note: '',
      source: 'openproject',
      opId: 100,
      firstDueOn: '2026-11-13',
      dueOn: '2026-11-13',
    };
    const wp: OpWorkPackage = {
      ...sampleWp(),
      dueDate: '2026-11-27',
      updatedAt: '2026-11-27T10:00:00Z',
      _links: {
        ...sampleWp()._links,
        status: { href: '/api/v3/statuses/9', title: 'Closed' },
      },
      _embedded: { status: { name: 'Closed', isClosed: true } },
    };
    const ticket = mapWorkPackage(wp, { ...baseCtx(), existing, today: '2026-11-27' });
    assert.equal(ticket.firstDueOn, '2026-11-13');
    assert.equal(ticket.dueOn, '2026-11-27');
    assert.equal(ticket.weekOffset, 2);
    assert.ok((ticket.weekOffset ?? 0) >= 1);
  });

  it('reads custom fields when configured', () => {
    const mapping = {
      ...DEFAULT_OPENPROJECT_MAPPING,
      customFields: {
        ...DEFAULT_OPENPROJECT_MAPPING.customFields,
        size: 'customField3',
        track: 'customField4',
        workCategory: 'customField5',
        reviewRounds: 'customField6',
        blocker: 'customField7',
        storyPoints: 'customField8',
        discipline: 'customField9',
        mrLink: 'customField10',
        weekOffset: 'customField11',
      },
    };
    const wp: OpWorkPackage = {
      ...sampleWp(),
      startDate: '2026-11-05',
      customField3: 'L',
      customField4: 'RD',
      customField5: 'BugInternal',
      customField6: '2',
      customField7: 'true',
      customField8: '5',
      customField9: 'BE',
      customField10: 'https://gitlab.example/mr/9',
      customField11: '1',
      _embedded: { status: { name: 'Closed', isClosed: true } },
      _links: {
        ...sampleWp()._links,
        status: { href: '/api/v3/statuses/9', title: 'Closed' },
      },
    };
    const ticket = mapWorkPackage(wp, { ...baseCtx(), mapping });
    assert.equal(ticket.size, 'L');
    assert.equal(ticket.track, 'RD');
    assert.equal(ticket.workCategory, 'BugInternal');
    assert.equal(ticket.reviewRounds, 2);
    assert.equal(ticket.blocker, true);
    assert.equal(ticket.storyPoints, 5);
    assert.equal(ticket.discipline, 'BE');
    assert.equal(ticket.mrLink, 'https://gitlab.example/mr/9');
    assert.equal(ticket.weekOffset, 1);
    assert.equal(ticket.actualStartOn, '2026-11-05');
  });

  it('accepts 6-track projectTrack/defaultTrack and maps CF track QA', () => {
    const { mapping, errors } = validateMapping({
      ...DEFAULT_OPENPROJECT_MAPPING,
      defaultTrack: 'QA',
      projectTrack: { demo: 'INFRA', cs: 'RND' },
      customFields: {
        ...DEFAULT_OPENPROJECT_MAPPING.customFields,
        track: 'customField11',
      },
    });
    assert.equal(errors.length, 0);
    assert.ok(mapping);
    assert.equal(mapping!.defaultTrack, 'QA');
    assert.equal(mapping!.projectTrack['demo'], 'INFRA');
    assert.equal(mapping!.projectTrack['cs'], 'RD');

    const ticket = mapWorkPackage(sampleWp(), {
      ...baseCtx(),
      mapping: mapping!,
      personTrackById: new Map([['itsara', 'SUP']]),
    });
    assert.equal(ticket.track, 'INFRA');

    const withCf: OpWorkPackage = {
      ...sampleWp(),
      customField11: 'QA',
    };
    const ticketQa = mapWorkPackage(withCf, { ...baseCtx(), mapping: mapping! });
    assert.equal(ticketQa.track, 'QA');
  });

  it('falls back to assignee person track when CF and projectTrack are empty', () => {
    const ticket = mapWorkPackage(sampleWp(), {
      ...baseCtx(),
      mapping: {
        ...DEFAULT_OPENPROJECT_MAPPING,
        projectTrack: {},
        defaultTrack: 'Implement',
      },
      personTrackById: new Map([['itsara', 'UXBA']]),
    });
    assert.equal(ticket.track, 'UXBA');
  });
});

describe('countReopens', () => {
  it('counts Done to non-Done transitions', () => {
    const count = countReopens(
      [
        { createdAt: '2026-01-01T00:00:00Z', details: [{ raw: 'Status changed from New to Closed' }] },
        { createdAt: '2026-01-02T00:00:00Z', details: [{ raw: 'Status changed from Closed to In progress' }] },
        { createdAt: '2026-01-03T00:00:00Z', details: [{ raw: 'Status changed from In progress to Done' }] },
        { createdAt: '2026-01-04T00:00:00Z', details: [{ raw: 'Status changed from Done to Reopened' }] },
      ],
      DEFAULT_OPENPROJECT_MAPPING,
    );
    assert.equal(count, 2);
  });

  it('counts reopen transitions from Thai status titles', () => {
    const count = countReopens(
      [
        { createdAt: '2026-01-01T00:00:00Z', details: [{ raw: 'Status changed from ใหม่ to ปิด' }] },
        { createdAt: '2026-01-02T00:00:00Z', details: [{ raw: 'Status changed from ปิด to กำลังทำ' }] },
        { createdAt: '2026-01-03T00:00:00Z', details: [{ raw: 'Status changed from กำลังทำ to เสร็จสิ้น' }] },
        { createdAt: '2026-01-04T00:00:00Z', details: [{ raw: 'Status changed from เสร็จสิ้น to เปิดใหม่' }] },
      ],
      DEFAULT_OPENPROJECT_MAPPING,
    );
    assert.equal(count, 2);
  });
});

describe('weeksLate and workingDaysBetween', () => {
  it('computes week slip and working days', () => {
    assert.equal(weeksLate('2026-11-10', '2026-11-20'), 1);
    assert.equal(workingDaysBetween('2026-11-12', '2026-11-16'), 2);
  });
});

describe('validateMapping', () => {
  it('keeps every project name as plain data', () => {
    const projectTrack = JSON.parse('{"__proto__": "QA", "demo": "RND"}') as Record<string, never>;
    const { mapping } = validateMapping({ ...DEFAULT_OPENPROJECT_MAPPING, projectTrack });
    assert.deepEqual(Object.entries(mapping!.projectTrack), [['__proto__', 'QA'], ['demo', 'RD']]);
  });

  it('rejects unknown workflow statuses', () => {
    const result = validateMapping({
      ...DEFAULT_OPENPROJECT_MAPPING,
      statusMap: { Weird: 'NotAStatus' },
    });
    assert.equal(result.mapping, null);
    assert.ok(result.errors.length > 0);
  });

  it('accepts the default mapping', () => {
    const result = validateMapping(DEFAULT_OPENPROJECT_MAPPING);
    assert.ok(result.mapping);
    assert.equal(result.errors.length, 0);
  });
});

describe('Policy & SLA dates sync + Auto-SLA rules', () => {
  const baseCtx = (): MapContext => ({
    mapping: DEFAULT_OPENPROJECT_MAPPING,
    hoursPerMd: 6,
    personByOpUser: new Map([[10, 'itsara']]),
    spentHours: new Map(),
    today: '2026-11-24',
  });

  it('syncs Receipt/Reply/Alert/Policy dates and falls back dueOn/firstDueOn to Policy Date when dueDate is null', () => {
    const wp: OpWorkPackage = {
      id: 73222,
      subject: 'Payroll tax fix',
      estimatedTime: 'PT6H',
      startDate: '2026-11-20',
      dueDate: null,
      customField43: '2026-11-23', // Receipt Date
      customField44: '2026-11-25', // Reply Date (on time vs Policy Date)
      customField163: '2026-11-24', // Alert Date
      customField185: '2026-11-25', // Policy Date
      updatedAt: '2026-12-04T10:00:00Z', // Closed next week in QA, should NOT penalize Dev because Reply Date was on time
      _links: {
        status: { href: '/api/v3/statuses/9', title: '*Tested and Implement' },
        type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
        project: { href: '/api/v3/projects/hrm', title: 'HRM' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const ticket = mapWorkPackage(wp, baseCtx());
    assert.equal(ticket.receiptDate, '2026-11-23');
    assert.equal(ticket.replyDate, '2026-11-25');
    assert.equal(ticket.alertDate, '2026-11-24');
    assert.equal(ticket.policyDate, '2026-11-25');
    assert.equal(ticket.dueOn, '2026-11-25');
    assert.equal(ticket.firstDueOn, '2026-11-25');
    assert.equal(ticket.devDeliveredOn, '2026-11-25');
    assert.equal(ticket.weekOffset, 0);
    assert.equal(ticket.slaAutoFilled, undefined);
  });

  it('auto-computes Policy Date and Alert Date skipping weekends when missing', () => {
    const wp: OpWorkPackage = {
      id: 73999,
      subject: 'Urgent bug without policy date',
      estimatedTime: 'PT6H',
      startDate: '2026-11-20', // Friday
      dueDate: null,
      customField43: '2026-11-20', // Receipt Date = Friday -> +3 working days for Bug-Fix = Wednesday 2026-11-25
      _links: {
        status: { href: '/api/v3/statuses/2', title: 'Work in Progress' },
        type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
        project: { href: '/api/v3/projects/hrm', title: 'HRM' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const ticket = mapWorkPackage(wp, baseCtx());
    assert.equal(ticket.policyDate, '2026-11-25');
    assert.equal(ticket.alertDate, '2026-11-24');
    assert.equal(ticket.dueOn, '2026-11-25');
    assert.deepEqual(ticket.slaAutoFilled, { policy: true, alert: true });

    // On 2026-11-24 (Alert Date), alertsForTicket should emit policy-alert
    const onAlert = alertsForTicket(ticket, 1.5, '2026-11-24');
    assert.ok(onAlert.some((a) => a.kind === 'policy-alert'));

    // On 2026-11-26 (after Policy Date without Reply Date), alertsForTicket should emit policy-breach
    const onBreach = alertsForTicket(ticket, 1.5, '2026-11-26');
    assert.ok(onBreach.some((a) => a.kind === 'policy-breach'));
  });

  it('auto-matches customField keys from discovered OpenProject schema definitions', () => {
    const matched = autoMatchCustomFieldsFromSchema([
      { key: 'customField43', name: 'Receipt Date', type: 'Date' },
      { key: 'customField44', name: 'Reply Date', type: 'Date' },
      { key: 'customField45', name: 'Plan Date', type: 'Date' },
      { key: 'customField46', name: 'Due Date', type: 'Date' },
      { key: 'customField163', name: 'Alert', type: 'Date' },
      { key: 'customField185', name: 'Policy Date', type: 'Date' },
    ]);
    assert.equal(matched.receiptDate, 'customField43');
    assert.equal(matched.replyDate, 'customField44');
    assert.equal(matched.planDate, 'customField45');
    assert.equal(matched.cfDueDate, 'customField46');
    assert.equal(matched.alertDate, 'customField163');
    assert.equal(matched.policyDate, 'customField185');
  });

  it('auto-matches score custom fields by schema names', () => {
    const matched = autoMatchCustomFieldsFromSchema([
      { key: 'customField10', name: 'Size', type: 'String' },
      { key: 'customField11', name: 'Track', type: 'String' },
      { key: 'customField12', name: 'Unplanned', type: 'Boolean' },
      { key: 'customField13', name: 'Story Points', type: 'Integer' },
      { key: 'customField14', name: 'Discipline', type: 'String' },
      { key: 'customField15', name: 'Work Category', type: 'String' },
      { key: 'customField16', name: 'Review Rounds', type: 'Integer' },
      { key: 'customField17', name: 'DoD Passed', type: 'Boolean' },
      { key: 'customField18', name: 'PoC Result', type: 'String' },
      { key: 'customField19', name: 'Variance', type: 'String' },
      { key: 'customField20', name: 'Baseline Due', type: 'Date' },
      { key: 'customField21', name: 'Exception Tag', type: 'String' },
      { key: 'customField22', name: 'RD Work Track', type: 'String' },
      { key: 'customField23', name: 'Spike Outcome', type: 'String' },
      { key: 'customField24', name: 'Unit Test', type: 'String' },
      { key: 'customField25', name: 'Check pass', type: 'Boolean' },
    ]);
    assert.equal(matched.size, 'customField10');
    assert.equal(matched.track, 'customField11');
    assert.equal(matched.unplanned, 'customField12');
    assert.equal(matched.storyPoints, 'customField13');
    assert.equal(matched.discipline, 'customField14');
    assert.equal(matched.workCategory, 'customField15');
    assert.equal(matched.reviewRounds, 'customField16');
    assert.equal(matched.dodPassed, 'customField17');
    assert.equal(matched.pocResult, 'customField18');
    assert.equal(matched.variance, 'customField19');
    assert.equal(matched.baselineDue, 'customField20');
    assert.equal(matched.exceptionTag, 'customField21');
    assert.equal(matched.rdWorkTrack, 'customField22');
    assert.equal(matched.spikeOutcome, 'customField23');
    assert.equal(matched.unitTest, 'customField24');
    assert.equal(matched.checkPass, 'customField25');
  });

  it('preserves raw OpenProject opType, opTypeId, opStatus, custom bugCause, and normalizes /api/v3/users/:id/avatar URLs', async () => {
    const {
      normalizeOpenProjectAvatarUrl,
      extractOpAvatarUserId,
      mapDepartmentToTeam,
    } = await import('../../../shared/domain/op-team-staging');

    assert.equal(
      normalizeOpenProjectAvatarUrl('https://myprojectplus.myhr.co.th/users/90/avatar', 90),
      'https://myprojectplus.myhr.co.th/api/v3/users/90/avatar',
    );
    assert.equal(
      normalizeOpenProjectAvatarUrl(null, 90, 'https://myprojectplus.myhr.co.th/'),
      'https://myprojectplus.myhr.co.th/api/v3/users/90/avatar',
    );
    assert.equal(
      extractOpAvatarUserId('https://myprojectplus.myhr.co.th/api/v3/users/90/avatar'),
      90,
    );
    assert.equal(
      mapDepartmentToTeam('RD-Research and Development', 'RD-QA', 'RD-Quality Assurance').track,
      'QA',
    );

    const ctx: MapContext = {
      ...baseCtx(),
      mapping: {
        ...DEFAULT_OPENPROJECT_MAPPING,
        customFields: {
          ...DEFAULT_OPENPROJECT_MAPPING.customFields,
          bugCause: 'customField219',
        },
      },
    };
    const wp: OpWorkPackage = {
      id: 74001,
      subject: 'Customer service portal login timeout',
      estimatedTime: 'PT12H',
      customField219: 'Session token expired on SSO callback',
      _links: {
        status: { href: '/api/v3/statuses/9', title: '*Testing in Progress' },
        type: { href: '/api/v3/types/6', title: 'CS-Service Request' },
        project: { href: '/api/v3/projects/cs', title: 'CS' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const ticket = mapWorkPackage(wp, ctx);
    assert.equal(ticket.opType, 'CS-Service Request');
    assert.equal(ticket.opTypeId, 6);
    assert.equal(ticket.opStatus, '*Testing in Progress');
    assert.equal(ticket.type, 'Ops');
    assert.equal(ticket.workflowStatus, 'In QA');
    assert.equal(ticket.bugCause, 'Session token expired on SSO callback');
  });

  const sampleWp = (): OpWorkPackage => ({
    id: 74200,
    subject: 'Leave deduction bug',
    estimatedTime: 'PT6H',
    dueDate: '2026-11-30',
    updatedAt: '2026-11-20T10:00:00Z',
    _links: {
      status: { href: '/api/v3/statuses/1', title: 'In progress' },
      type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
      project: { href: '/api/v3/projects/hrm', title: 'HRM' },
      assignee: { href: '/api/v3/users/10', title: 'Itsara' },
    },
  });

  it('maps root cause, solution, test-failed and immediate fields from myProject CFs', () => {
    const wp: OpWorkPackage = {
      ...sampleWp(),
      customField215: '  ลาเป็นชั่วโมงแต่ระบบตัดเป็นวัน  ',
      customField217: { raw: 'ปรับ Daily_Attendance.postLeave' },
      customField127: 2,
      customField128: 1,
      customField199: 'คำนวณผิดเมื่อ OT ข้ามวัน',
      customField48: '16289/16297',
      customField47: true,
      customField219: 'Missing regression case',
      _links: {
        ...sampleWp()._links,
        customField198: [{ title: 'Logic' }, { title: 'Data' }],
        customField220: [{ title: 'Logic' }],
      },
    };
    const ticket = mapWorkPackage(wp, baseCtx());
    const live = liveTicketFields(wp, baseCtx().mapping);
    assert.equal(ticket.problemCause, 'ลาเป็นชั่วโมงแต่ระบบตัดเป็นวัน');
    assert.equal(live.solution, 'ปรับ Daily_Attendance.postLeave');
    assert.equal(ticket.testFailedCount, 2);
    assert.equal(ticket.testFailedExtraCount, 1);
    assert.deepEqual(live.testFailTypes, ['Logic', 'Data']);
    assert.equal(live.testFailDetail, 'คำนวณผิดเมื่อ OT ข้ามวัน');
    assert.equal(live.immediateId, '16289/16297');
    assert.equal(live.effectFromImmediate, true);
    assert.deepEqual(ticket.interruptedBy, ['OP-16289', 'OP-16297']);
    assert.equal(ticket.bugCause, 'Logic');
    assert.equal(ticket.bugCauseDetail, 'Missing regression case');
    assert.ok(ticket.reopenCount >= 2);
  });

  it('falls back to the alternate cause/solution CFs and lets OpenProject clear them on resync', () => {
    const wp = { ...sampleWp(), customField222: 'สาเหตุ (support)', customField223: 'แก้ไข (support)' };
    const first = mapWorkPackage(wp, baseCtx());
    const live = liveTicketFields(wp, baseCtx().mapping);
    assert.equal(first.problemCause, 'สาเหตุ (support)');
    assert.equal(live.solution, 'แก้ไข (support)');
    assert.deepEqual(live.testFailTypes, []);

    const resynced = mapWorkPackage(sampleWp(), { ...baseCtx(), existing: { ...first, interruptedBy: ['OP-1'] } });
    assert.equal(resynced.problemCause, null);
    assert.equal(resynced.interruptedBy, undefined);
  });

  it('falls back to customField190/189 man-hours and auto-sizes from estimate', () => {
    const wp: OpWorkPackage = {
      id: 74100,
      subject: 'Sync fallback hours',
      estimatedTime: null,
      spentTime: null,
      customField190: 6, // 6h / 6 = 1.0 MD -> M
      customField189: 4.5, // 4.5h / 6 = 0.75 MD
      _links: {
        status: { href: '/api/v3/statuses/9', title: 'Completed/Closed' },
        type: { href: '/api/v3/types/1', title: 'DEV-Customization' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const ticket = mapWorkPackage(wp, baseCtx());
    assert.equal(ticket.estimateMd, 1);
    assert.equal(ticket.actualMd, 0.75);
    assert.equal(ticket.size, 'M');
  });

  // The developers fill in Actual Man-hours when a ticket closes and log hours day by day as well. Whichever
  // was not filled in completely must not lower the actual effort.
  it('takes the larger of the logged hours and Actual Man-hours', () => {
    const actual = (spentTime: string | null, field: number | null, entries?: number) =>
      mapWorkPackage(
        { ...sampleWp(), spentTime, customField189: field },
        { ...baseCtx(), spentHours: new Map(entries === undefined ? [] : [[100, entries]]) },
      ).actualMd;
    assert.equal(actual('PT2H', 12), 2, 'only part of the hours logged');
    assert.equal(actual('PT12H', 3), 2, 'more logged than the field says');
    assert.equal(actual(null, 12, 2), 2, 'hours added up from the entries of a full sync');
    assert.equal(actual('PT12H', null), 2);
    assert.equal(actual(null, null), 0, 'nothing filled in at all');
  });

  it('preserves leading asterisk in activity status names for closedOn, readyForQaAt, and reopenCount', () => {
    const activities = [
      { createdAt: '2026-11-10T03:00:00Z', details: [{ raw: 'Status changed from Work in Progress to *Developed' }] },
      { createdAt: '2026-11-11T04:00:00Z', details: [{ raw: 'Status changed from *Testing in Progress to *Test Failed and Re-Work' }] },
      { createdAt: '2026-11-12T05:00:00Z', details: [{ raw: 'Status changed from Work in Progress to *Developed' }] },
      { createdAt: '2026-11-18T06:00:00Z', details: [{ raw: 'Status changed from *Testing in Progress to *Tested and Implement' }] },
    ];
    const wp: OpWorkPackage = {
      id: 74101,
      subject: 'Asterisk status activities',
      dueDate: '2026-11-13',
      updatedAt: '2026-12-03T10:00:00Z',
      customField127: 2,
      _links: {
        status: { href: '/api/v3/statuses/12', title: '*Tested and Implement' },
        type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const ticket = mapWorkPackage(wp, { ...baseCtx(), activities, today: '2026-12-03' });
    assert.equal(ticket.closedOn, '2026-11-18');
    assert.equal(ticket.readyForQaAt, '2026-11-10');
    assert.equal(ticket.reopenCount, 2);
    assert.equal(ticket.weekOffset, 0);
  });

  describe('close date', () => {
    const closedWp = (): OpWorkPackage => ({
      ...sampleWp(),
      updatedAt: '2026-12-21T03:00:00Z',
      _links: { ...sampleWp()._links, status: { href: '/api/v3/statuses/12', title: 'Closed' } },
    });
    const map = (over: Partial<MapContext>) =>
      mapWorkPackage(closedWp(), { ...baseCtx(), today: '2026-12-22', ...over });
    const stored = (over: Partial<Ticket>): Ticket => ({ ...map({}), ...over });

    it('keeps the stored close date when no history was read', () => {
      assert.equal(map({ existing: stored({ closedOn: '2026-11-28' }) }).closedOn, '2026-11-28');
    });

    it('keeps the stored close date when the history shows no close', () => {
      const existing = stored({ closedOn: '2026-11-28' });
      assert.equal(map({ existing, activities: [] }).closedOn, '2026-11-28');
    });

    it('uses the last edit only when no close date is known', () => {
      assert.equal(map({ activities: [] }).closedOn, '2026-12-21');
      assert.equal(map({ existing: stored({ closed: false, closedOn: null }) }).closedOn, '2026-12-21');
    });

    it('takes the latest close from the history over the stored date', () => {
      const activities = [
        { createdAt: '2026-11-28T03:00:00Z', details: [{ raw: 'Status changed from In progress to Closed' }] },
        { createdAt: '2026-12-01T03:00:00Z', details: [{ raw: 'Status changed from Closed to In progress' }] },
        { createdAt: '2026-12-20T03:00:00Z', details: [{ raw: 'Status changed from In progress to Closed' }] },
      ];
      assert.equal(map({ existing: stored({ closedOn: '2026-11-28' }), activities }).closedOn, '2026-12-20');
    });
  });

  it('updates dodPassed to true on close and grants REQ fair credit for reviewed Rejected tickets', () => {
    const baseWp: OpWorkPackage = {
      id: 74102,
      subject: 'Close and reject tests',
      estimatedTime: 'PT6H',
      dueDate: '2026-11-20',
      updatedAt: '2026-11-10T10:00:00Z',
      _links: {
        status: { href: '/api/v3/statuses/1', title: 'In progress' },
        type: { href: '/api/v3/types/1', title: 'Bug' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const existing: Ticket = {
      ...mapWorkPackage(baseWp, baseCtx()),
      closed: false,
      dodPassed: false,
      varianceCode: 'NONE',
    };
    const closedWp: OpWorkPackage = {
      ...baseWp,
      updatedAt: '2026-11-15T10:00:00Z',
      _links: {
        ...baseWp._links,
        status: { href: '/api/v3/statuses/9', title: 'Completed/Closed' },
      },
      _embedded: { status: { name: 'Completed/Closed', isClosed: true } },
    };
    const closedTicket = mapWorkPackage(closedWp, { ...baseCtx(), existing });
    assert.equal(closedTicket.closed, true);
    assert.equal(closedTicket.dodPassed, true);

    const rejectedWp: OpWorkPackage = {
      ...baseWp,
      id: 74103,
      customField44: '2026-11-12',
      _links: {
        ...baseWp._links,
        status: { href: '/api/v3/statuses/15', title: 'Rejected/Not Applicable' },
      },
      _embedded: { status: { name: 'Rejected/Not Applicable', isClosed: true } },
    };
    const rejectedTicket = mapWorkPackage(rejectedWp, baseCtx());
    assert.equal(rejectedTicket.closed, true);
    assert.equal(rejectedTicket.varianceCode, 'REQ');
  });

  describe('DoD of a closed ticket while myProject has no DoD field', () => {
    const wp = (closed: boolean, fields: Record<string, unknown>): OpWorkPackage => ({
      ...sampleWp(),
      ...fields,
      _links: { ...sampleWp()._links, status: { href: '/api/v3/statuses/1', title: closed ? 'Completed/Closed' : 'In progress' } },
      _embedded: { status: { name: closed ? 'Completed/Closed' : 'In progress', isClosed: closed } },
    });
    /** Read once when already closed, and read while open and then closed: the same ticket either way. */
    const bothWays = (fields: Record<string, unknown>) => {
      const existing = mapWorkPackage(wp(false, fields), baseCtx());
      assert.equal(existing.dodPassed, false);
      return [
        mapWorkPackage(wp(true, fields), baseCtx()).dodPassed,
        mapWorkPackage(wp(true, fields), { ...baseCtx(), existing }).dodPassed,
      ];
    };

    it('a "Check pass" box nobody ticked is not a failed check', () => {
      assert.deepEqual(bothWays({ customField201: false }), [true, true]);
    });

    it('a unit test recorded as not passed is', () => {
      assert.deepEqual(bothWays({ customField195: 'ไม่ผ่าน', customField201: true }), [false, false]);
    });

    it('with nothing recorded it passes', () => {
      assert.deepEqual(bothWays({}), [true, true]);
    });

    it('a pass that is already stored stays', () => {
      const existing = { ...mapWorkPackage(wp(true, {}), baseCtx()), dodPassed: true };
      assert.equal(mapWorkPackage(wp(true, { customField195: 'ไม่ผ่าน' }), { ...baseCtx(), existing }).dodPassed, true);
    });
  });

  it('resolves Priority + OpenProject Type Auto-SLA rules (exact -> wildcard -> TicketType fallback) without overwriting native dates or firstDueOn', () => {
    const cfg = {
      ...DEFAULT_OPENPROJECT_MAPPING.autoSla,
      enabled: true,
      alertLeadWorkingDays: 1,
      priorityTypeRules: [
        { priority: 'Immediate', opType: 'DEV-Bugs Fix', policyWorkingDays: 1, alertLeadWorkingDays: 0 },
        { priority: 'Immediate', opType: '*', policyWorkingDays: 2, alertLeadWorkingDays: 1 },
        { priority: 'High', opType: '*', policyWorkingDays: 3, alertLeadWorkingDays: 1 },
      ],
    };

    assert.equal(matchPriorityTypeSlaRule(cfg, 'immediate', 'dev-bugs fix')?.policyWorkingDays, 1);
    assert.equal(matchPriorityTypeSlaRule(cfg, 'Immediate', 'CS-Service Request')?.policyWorkingDays, 2);
    assert.equal(matchPriorityTypeSlaRule(cfg, 'Normal', 'DEV-Bugs Fix'), null);

    // Exact (Immediate + DEV-Bugs Fix): Mon 2026-12-07 + 1 working day = 2026-12-08 Policy, Alert -0 = 2026-12-08
    const exact = resolveTicketSlaAndDueDates({
      receiptDate: '2026-12-07',
      ticketType: 'Bug-Fix',
      priority: 'Immediate',
      opType: 'DEV-Bugs Fix',
      closed: false,
      autoSla: cfg,
    });
    assert.equal(exact.policyDate, '2026-12-08');
    assert.equal(exact.alertDate, '2026-12-08');

    // Wildcard (Immediate + CS-Service Request): +2 = 2026-12-09 Policy, Alert -1 = 2026-12-08
    const wild = resolveTicketSlaAndDueDates({
      receiptDate: '2026-12-07',
      ticketType: 'Ops',
      priority: 'Immediate',
      opType: 'CS-Service Request',
      closed: false,
      autoSla: cfg,
    });
    assert.equal(wild.policyDate, '2026-12-09');
    assert.equal(wild.alertDate, '2026-12-08');

    // TicketType fallback when Priority has no rule (Normal + Feature -> 5 working days = 2026-12-14)
    const fallback = resolveTicketSlaAndDueDates({
      receiptDate: '2026-12-07',
      ticketType: 'Feature',
      priority: 'Normal',
      opType: 'DEV-Request',
      closed: false,
      autoSla: cfg,
    });
    assert.equal(fallback.policyDate, '2026-12-14');
    assert.equal(fallback.alertDate, '2026-12-11');

    // Native policyDate preserved while empty alertDate uses matched rule lead days (High -> -1)
    const keepNative = resolveTicketSlaAndDueDates({
      receiptDate: '2026-12-07',
      policyDate: '2026-12-18',
      ticketType: 'Bug-Fix',
      priority: 'High',
      opType: 'DEV-Bugs Fix',
      closed: false,
      autoSla: cfg,
    });
    assert.equal(keepNative.policyDate, '2026-12-18');
    assert.equal(keepNative.alertDate, '2026-12-17');
    assert.deepEqual(keepNative.slaAutoFilled, { alert: true });

    const wp: OpWorkPackage = {
      id: 74200,
      subject: 'Urgent bug fix',
      customField43: '2026-12-07',
      _links: {
        status: { href: '/api/v3/statuses/1', title: 'In progress' },
        type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
        priority: { href: '/api/v3/priorities/10', title: 'Immediate' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/10', title: 'Itsara' },
      },
    };
    const customCtx: MapContext = {
      ...baseCtx(),
      mapping: { ...DEFAULT_OPENPROJECT_MAPPING, autoSla: cfg },
      existing: {
        ...mapWorkPackage(wp, baseCtx()),
        dueOn: '2026-12-01',
        firstDueOn: '2026-11-30',
      },
    };
    const mapped = mapWorkPackage(wp, customCtx);
    assert.equal(mapped.priority, 'Immediate');
    assert.equal(mapped.opType, 'DEV-Bugs Fix');
    assert.equal(mapped.policyDate, '2026-12-08');
    assert.equal(mapped.alertDate, '2026-12-08');
    assert.equal(mapped.firstDueOn, '2026-11-30');

    // validateMapping sanitizes, clamps, and deduplicates priorityTypeRules
    const validated = validateMapping({
      ...DEFAULT_OPENPROJECT_MAPPING,
      autoSla: {
        ...cfg,
        priorityTypeRules: [
          { priority: ' Immediate ', opType: 'DEV-Bugs Fix', policyWorkingDays: 2, alertLeadWorkingDays: 1 },
          { priority: 'Immediate', opType: 'dev-bugs fix', policyWorkingDays: 120, alertLeadWorkingDays: -3 },
          { priority: '  ', opType: '*', policyWorkingDays: 5, alertLeadWorkingDays: 1 },
        ],
      },
    });
    assert.equal(validated.errors.length, 0);
    assert.deepEqual(validated.mapping?.autoSla.priorityTypeRules, [
      { priority: 'Immediate', opType: 'dev-bugs fix', policyWorkingDays: 90, alertLeadWorkingDays: 0 },
    ]);
  });

  it('prefers Programmer (customField42) over Assignee and falls back cleanly on mapWorkPackage & sync merge', () => {
    const personByOpUser = new Map<number, string>([
      [10, 'itsara'],
      [25, 'qa-nid'],
    ]);
    const personTrackById = new Map<string, 'Implement' | 'RD' | 'QA'>([
      ['itsara', 'RD'],
      ['qa-nid', 'QA'],
    ]);
    const wpBase: OpWorkPackage = {
      id: 100,
      subject: 'Fix login',
      estimatedTime: 'PT6H',
      dueDate: '2026-11-20',
      updatedAt: '2026-11-10T10:00:00Z',
    };
    const wpWithProgrammer: OpWorkPackage = {
      ...wpBase,
      _links: {
        status: { href: '/api/v3/statuses/1', title: 'In progress' },
        type: { href: '/api/v3/types/1', title: 'Bug' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/25', title: 'QA Nid' },
        customField42: { href: '/api/v3/users/10', title: 'Itsara Dev' },
      },
    };
    const mapped = mapWorkPackage(wpWithProgrammer, {
      ...baseCtx(),
      personByOpUser,
      personTrackById,
    });
    assert.equal(mapped.assigneeId, 'itsara');
    assert.equal(mapped.programmerId, 'itsara');
    assert.equal(mapped.currentAssigneeId, 'qa-nid');
    assert.equal(mapped.track, 'RD');

    // Falls back to Assignee when Programmer CF is absent
    const wpWithoutProgrammer: OpWorkPackage = {
      ...wpBase,
      _links: {
        status: { href: '/api/v3/statuses/1', title: 'In progress' },
        type: { href: '/api/v3/types/1', title: 'Bug' },
        project: { href: '/api/v3/projects/demo', title: 'Demo' },
        assignee: { href: '/api/v3/users/25', title: 'QA Nid' },
      },
    };
    const fallback = mapWorkPackage(wpWithoutProgrammer, {
      ...baseCtx(),
      personByOpUser,
      personTrackById,
    });
    assert.equal(fallback.assigneeId, 'qa-nid');
    assert.equal(fallback.programmerId, undefined);
    assert.equal(fallback.currentAssigneeId, 'qa-nid');

    // Merging with ctx.existing updates assigneeId, programmerId, and currentAssigneeId from Programmer CF
    const reMerged = mapWorkPackage(wpWithProgrammer, {
      ...baseCtx(),
      personByOpUser,
      personTrackById,
      existing: fallback,
    });
    assert.equal(reMerged.assigneeId, 'itsara');
    assert.equal(reMerged.programmerId, 'itsara');
    assert.equal(reMerged.currentAssigneeId, 'qa-nid');

    // autoMatchCustomFieldsFromSchema matches Programmer User custom field
    const matched = autoMatchCustomFieldsFromSchema([
      { key: 'customField42', name: 'Programmer', type: 'User' },
      { key: 'customField170', name: 'Administrative Name', type: 'User' },
    ]);
    assert.equal(matched.programmer, 'customField42');
  });

  it('auto-matches cause / solution / test-failed / immediate fields from live myProject names', () => {
    const matched = autoMatchCustomFieldsFromSchema([
      { key: 'customField48', name: 'Immediate ID', type: 'String' },
      { key: 'customField47', name: 'Effect from immediate', type: 'Boolean' },
      { key: 'customField127', name: 'Test Failed', type: 'Integer' },
      { key: 'customField128', name: 'Test Failed+1(เคสเพิ่มเติม)', type: 'Integer' },
      { key: 'customField198', name: 'Test Failed Type', type: '[]CustomOption' },
      { key: 'customField199', name: 'Test Failed Detail', type: 'String' },
      { key: 'customField219', name: 'Rootcause UAT/PRD (For Tester) Detail', type: 'String' },
      { key: 'customField220', name: 'Rootcause UAT/PRD (For Tester)', type: '[]CustomOption' },
      { key: 'customField222', name: 'สาเหตุ', type: 'String' },
      { key: 'customField223', name: 'การแก้ไข/แนวทางการแก้ไข', type: 'String' },
      { key: 'customField215', name: 'สาเหตุของปัญหา', type: 'String' },
      { key: 'customField217', name: 'แนวทางการแก้ไข', type: 'String' },
    ]);
    assert.equal(matched.immediateId, 'customField48');
    assert.equal(matched.effectFromImmediate, 'customField47');
    assert.equal(matched.testFailedCount, 'customField127');
    assert.equal(matched.testFailedExtra, 'customField128');
    assert.equal(matched.testFailType, 'customField198');
    assert.equal(matched.testFailDetail, 'customField199');
    assert.equal(matched.bugCause, 'customField220');
    assert.equal(matched.bugCauseDetail, 'customField219');
    assert.equal(matched.problemCause, 'customField215');
    assert.equal(matched.solution, 'customField217');
  });
});
