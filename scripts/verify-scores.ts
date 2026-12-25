import assert from 'node:assert/strict';
import './verify-ticket-browse';
import './verify-project-work';
import './verify-usecase-followups';
import './verify-navigation';
import { readFileSync } from 'node:fs';
import {
  canEditAdmin,
  effectiveRole,
  setPersonAccess,
  setPersonLevel,
  setViewer,
  setWeeklyQuota,
  setWorkspaceMode,
  weeklyQuotas,
} from '../src/app/core/admin-settings';
import { buildBottlenecks, buildCoachingInsights, buildDeliveryRisks, buildSyncHygiene } from '../src/app/core/analytics';
import { collectAlerts, projectedActual } from '../src/app/core/alerts';
import { planNewWork } from '../src/app/core/capacity';
import {
  accuracyScatterPoints,
  monthlyTrend,
  personMonthIndexHeatmap,
  quotaBars,
  scoreWaterfall,
} from '../src/app/core/dashboard-charts';
import {
  buildPeriodSnapshots,
  chartPeriodScoreOptions,
  periodBounds,
  previousMonthKey,
  previousQuarterKey,
  shouldCapturePreviousQuarter,
  ticketsClosedInPeriod,
} from '../src/app/core/kpi-snapshot';
import {
  buildContextualTabs,
  buildSidebarSections,
  isAdminAreaPath,
  isNavChildActive,
  isManagerOrAdminOnlyPath,
  leavesFor,
  matchNavId,
  navCrumb,
  navLabel,
  screenTitle,
} from '../src/app/core/navigation';
import { canOpenRoute } from '../src/app/core/route-access';
import { roleNamesTh } from '../shared/domain/access-from-roles';
import {
  compareFrozenRounds,
  frozenClosedCount,
  frozenPeriodId,
  frozenPivotFacts,
  frozenPivotFactsOfKind,
  frozenScopeSummary,
  orgFrozenOverview,
  parseFrozenPeriodId,
  previousFrozenPeriod,
  teamFrozenSummaries,
} from '../shared/domain/report-views';
import { resolvePersonTeamId } from '../shared/domain/work-views';
import { mapMyGitCommits } from '../src/app/core/mygit-sync';
import { aiTicketPoints, aiTrackLabel, researchSpikeShare } from '../src/app/core/ai-tracking';
import { teamsDrafts } from '../src/app/core/teams-notify';
import { buildPeopleRoster } from '../src/app/core/people-roster';
import { personDashboard } from '../src/app/core/person-dashboard';
import { ScorecardService } from '../src/app/core/scorecard.service';
import {
  applyGanttDateEdit,
  addWorkingDays,
  detectActiveWipTickets,
  attentionOrder,
  dueBucketOf,
  overdueAgeOf,
  groupOpenWorkByDueBucket,
  mondayOfWeek,
  resolvePersonTeamId,
  workBacklogRows,
  workGanttTasks,
  workListRows,
  workSummaryStats,
} from '../src/app/core/work-views';
import {
  isPersonActiveForStaging,
  mapDepartmentToTeam,
  parseTeamStaging,
} from '../shared/domain/op-team-staging';
import {
  createYearCycle,
  ticketInDateRange,
} from '../shared/domain/scorecard-cycle';
import {
  filterPeopleByWorkspace,
  filterTicketsByWorkspace,
  listOrgTeamOptions,
  listTeamWorkspaceCards,
} from '../shared/domain/workspace-scope';
import { extractTicketIdFromText, mapGitLabMergeRequests } from '../src/app/core/gitlab-mr';
import {
  buildContributionDays,
  buildGitActivityHeatmap,
  contributionLevel,
  filterGitActivityForTicket,
  gitActivityWindow,
  mapGitLabActivityEvents,
  mondayOf,
  selectGitActivitySubjects,
  resolveTicketIdFromGitText,
} from '../shared/domain/gitlab-activity';
import { parseClosedTicketCsv, parseClosedTicketJson } from '../src/app/core/ticket-file';
import { Person, Ticket, TicketType } from '../src/app/core/models';
import {
  canEditBoardPlanning,
  canMoveWorkflowByRole,
  editWorkflow,
  moveWorkflow,
  pipelineReport,
} from '../src/app/core/workflow';
import {
  INDEX_TARGET,
  SIZE_POINTS,
  WEEKLY_QUOTA,
  calculateMdMandateShare,
  calculateNetActualMd,
  calculateNetWeeklyQuota,
  calculateQaCredit,
  calculateReviewerCredit,
  scorePerson,
  scoreTicket,
  workloadCategory,
} from '../src/app/core/scoring';
import {
  computeHandoffSlaSummary,
  computeQualityAuditSummary,
  computeThreeWayTimeAudit,
  applyDisputeApproval,
  projectDisputeApproval,
  runPreflightChecklist,
  qaWaitDays,
  simulateDisputeImpact,
} from '../shared/domain/multi-team';
import {
  DEFAULT_ON_TIME_TARGET_PCT,
  normalizeOnTimeTargetPct,
  roundMd as roundMdShared,
} from '../shared/domain/scoring';
import {
  periodTypeOfKey,
  previousPeriodKey,
  quarterKeyOf,
  snapshotPeriodOptions,
  preflightShortValue,
  buildPeriodSnapshots as buildPeriodSnapshotsShared,
} from '../shared/domain/kpi-snapshot';
import { RECENT_CLOSED_LIMIT } from '../shared/domain/person-dashboard';
import {
  REFERENCE_BUG_ID,
  REFERENCE_SPIKE_ID,
  SEED_DISPUTES,
  SEED_LEAVES,
  SEED_PEOPLE,
  SEED_STAGE_LOGS,
  SEED_TICKETS,
} from '../src/app/data/seed';

function ticket(overrides: Partial<Ticket> & Pick<Ticket, 'id' | 'assigneeId'>): Ticket {
  return {
    track: 'Implement',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 1,
    weekOffset: 0,
    reviewRounds: 1,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: true,
    dodPassed: false,
    inTimeBox: false,
    childTicketsSized: false,
    unplanned: false,
    closedOn: '2025-10-31',
    workingDaysLeft: null,
    note: '',
    ...overrides,
  };
}

function person(overrides: Partial<Person> & Pick<Person, 'id' | 'track'>): Person {
  return {
    nickname: 'ทดสอบ',
    fullName: 'ทดสอบ',
    role: 'โปรแกรมเมอร์',
    level: 'Mid',
    plannedMd: 4,
    ...overrides,
  };
}

function near(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} !== ${expected}`);
}

function seeded(id: string): Ticket {
  const found = SEED_TICKETS.find((item) => item.id === id);
  assert.ok(found, `missing ${id}`);
  return found;
}

const bug = scoreTicket(seeded(REFERENCE_BUG_ID));
assert.equal(bug.total, 100, 'Implement bug-fix ticket score');
assert.equal(bug.week, 40);
assert.equal(bug.accuracy, 20);
assert.equal(bug.review, 20);
assert.equal(bug.reopen, 20);
assert.equal(bug.accuracyInBand, true);

const spike = scoreTicket(seeded(REFERENCE_SPIKE_ID));
assert.equal(spike.spikeScore, 100, 'R&D spike score');
assert.equal(spike.total, 100);

const slipped = scoreTicket(seeded('IMP-SLIP'));
assert.equal(slipped.week, 20);
assert.equal(slipped.total, 80);

const reopened = scoreTicket(seeded('IMP-REOPEN'));
assert.equal(reopened.reopen, 10);
assert.equal(reopened.total, 90);

const req = scoreTicket(seeded('IMP-REQ'));
assert.equal(req.exempt, true);
assert.equal(req.week, 40);
assert.equal(req.accuracy, 20);
assert.equal(req.accuracyInBand, false);
assert.equal(req.review, 10);
assert.equal(req.total, 90);
assert.ok(req.ratio !== null && req.ratio > 2);

assert.equal(scoreTicket(seeded('IMP-BLOCK')).review, 0);
assert.equal(scoreTicket(seeded('IMP-REWORK')).total, 40);
assert.equal(scoreTicket(seeded('RD-NTH-SP')).spikeScore, 0);
assert.equal(scoreTicket(seeded('RD-PHA-SP')).spikeScore, 0);
assert.equal(scoreTicket(seeded('IMP-PAW-ENV')).accuracy, 20);
assert.equal(scoreTicket(seeded('RD-DIR-BLK')).week, 40);
assert.equal(scoreTicket(seeded('RD-DIR-BLK')).accuracy, 20);

assert.equal(scoreTicket(ticket({ id: 'zero', assigneeId: 'a', estimateMd: 0, actualMd: 1 })).accuracy, 0);
assert.equal(scoreTicket(ticket({ id: 'zero-both', assigneeId: 'a', estimateMd: 0, actualMd: 0 })).accuracy, 20);
assert.equal(scoreTicket(ticket({ id: 'zero-actual', assigneeId: 'a', estimateMd: 1, actualMd: 0 })).accuracy, 20);
assert.equal(
  scoreTicket(ticket({ id: 'zero-req', assigneeId: 'a', estimateMd: 0, actualMd: 1, varianceCode: 'REQ', weekOffset: 2 }))
    .accuracy,
  20,
);
assert.equal(
  scoreTicket(ticket({ id: 'zero-req-week', assigneeId: 'a', estimateMd: 0, varianceCode: 'REQ', weekOffset: 2 })).week,
  40,
);

for (const [actual, points, inBand] of [
  [1.5, 20, true],
  [0.8, 20, true],
  [0.5, 10, false],
  [2, 10, false],
  [1.6, 10, false],
  [0.7, 10, false],
  [2.01, 0, false],
  [0.49, 0, false],
] as const) {
  const score = scoreTicket(ticket({ id: `band-${actual}`, assigneeId: 'a', estimateMd: 1, actualMd: actual }));
  assert.equal(score.accuracy, points, `accuracy ${actual}`);
  assert.equal(score.accuracyInBand, inBand, `band ${actual}`);
}

assert.equal(
  scoreTicket(
    ticket({
      id: 'spike-bad-box',
      assigneeId: 'a',
      track: 'RD',
      type: 'Spike',
      estimateMd: 1.5,
      actualMd: 1.5,
      inTimeBox: true,
      childTicketsSized: true,
    }),
  ).spikeScore,
  0,
);

const implement = person({ id: 'impl', track: 'Implement' });
const implementTickets = [
  ticket({ id: 'a', assigneeId: 'impl', size: 'M', actualMd: 1 }),
  ticket({ id: 'b', assigneeId: 'impl', size: 'S', weekOffset: 2, reopenCount: 2, actualMd: 1, unplanned: true }),
];
const implementScore = scorePerson(implement, implementTickets);
near(implementScore.weightedScore, 76, 'weighted');
near(implementScore.planRawPct, 50, 'plan raw');
near(implementScore.accuracyShare, 1, 'accuracy share');
near(implementScore.reworkRate, 0.5, 'rework');
near(implementScore.unplannedRatio, 0.2, 'unplanned / 5');
near(implementScore.developmentIndex, 70.5, 'implement index');

const capped = scorePerson(implement, [ticket({ id: 'big', assigneeId: 'impl', actualMd: 5, estimateMd: 1 })]);
near(capped.planRawPct, 125, 'raw plan over 100');
near(capped.planIndexPct, 100, 'plan cap');
near(capped.planWeeks, 1, 'one day of data still counts a full week of quota');

// The weekly quota covers the same weeks as the closed MD (was: all MD against one week).
const twoWeeks = [
  ticket({ id: 'w1', assigneeId: 'impl', actualMd: 2, estimateMd: 2, size: 'L', closedOn: '2026-02-02' }),
  ticket({ id: 'w2', assigneeId: 'impl', actualMd: 2, estimateMd: 2, size: 'L', closedOn: '2026-02-13' }),
];
const spread = scorePerson(implement, twoWeeks);
near(spread.planWeeks, 2, 'first to last close = 10 working days');
near(spread.plannedMd, 8, '4 MD a week x 2');
near(spread.planRawPct, 50, '4 of 8 MD');
const fourWeeks = scorePerson(implement, twoWeeks, undefined, { period: { fromDate: '2026-02-02', toDate: '2026-02-27' } });
near(fourWeeks.planWeeks, 4, 'explicit period of 20 working days');
near(fourWeeks.planRawPct, 25, '4 of 16 MD');
const reviewerOnly = scorePerson(person({ id: 'rev', track: 'Implement' }), [
  ticket({ id: 'r1', assigneeId: 'impl', reviewerId: 'rev', closedOn: '2026-02-02' }),
  ticket({ id: 'r2', assigneeId: 'impl', reviewerId: 'rev', closedOn: '2026-02-13' }),
]);
near(reviewerOnly.planWeeks, 2, 'review credit counts toward the period too');

// Leave inside the period comes off the quota: Net = Base x (days - leave) / 5.
const leaveRows = [
  { userId: 'impl', leaveDate: '2026-02-04', deductMd: 1 }, // Wed, full day
  { userId: 'impl', leaveDate: '2026-02-05', deductMd: 0.5 }, // Thu, half day
  { userId: 'impl', leaveDate: '2026-02-05', deductMd: 1 }, // same date again: still at most one day
  { userId: 'impl', leaveDate: '2026-02-07', deductMd: 1 }, // Saturday: nothing
  { userId: 'impl', leaveDate: '2026-03-02', deductMd: 1 }, // outside the period
  { userId: 'other', leaveDate: '2026-02-06', deductMd: 1 }, // someone else
];
const onLeave = scorePerson(implement, twoWeeks, undefined, { leaves: leaveRows });
near(onLeave.planLeaveDays, 2, 'one full day + one capped day');
near(onLeave.planWeeks, 8 / 5, '10 working days - 2 leave = 8 days');
near(onLeave.plannedMd, 6.4, '4 MD a week x 1.6');
near(onLeave.planRawPct, 62.5, '4 of 6.4 MD');
const allLeave = scorePerson(implement, [ticket({ id: 'x', assigneeId: 'impl', closedOn: '2026-02-02' })], undefined, {
  period: { fromDate: '2026-02-02', toDate: '2026-02-06' },
  leaves: ['02', '03', '04', '05', '06'].map((d) => ({ userId: 'impl', leaveDate: `2026-02-${d}`, deductMd: 1 })),
});
near(allLeave.planWeeks, 0.2, 'a whole week of leave still leaves one day of quota');

// Monthly and quarterly charts: the quota covers that period (to today for the current one), less leave.
assert.deepEqual(chartPeriodScoreOptions('2026-02', undefined, '2026-12-20').period, {
  fromDate: '2026-02-01',
  toDate: '2026-02-28',
});
assert.deepEqual(chartPeriodScoreOptions('2026-02', undefined, '2026-02-13').period, {
  fromDate: '2026-02-01',
  toDate: '2026-02-13',
}, 'the current month ends today');
assert.deepEqual(chartPeriodScoreOptions('2026-Q1', undefined, '2026-12-20').period, {
  fromDate: '2026-01-01',
  toDate: '2026-03-31',
});
const febHeat = (leaves?: typeof leaveRows) =>
  personMonthIndexHeatmap([implement], twoWeeks, undefined, { leaves, asOf: '2026-02-13' }).cells[0]!.index;
const febExpected = (leaves?: typeof leaveRows) =>
  scorePerson(implement, twoWeeks, undefined, { leaves, period: { fromDate: '2026-02-01', toDate: '2026-02-13' } })
    .developmentIndex;
near(febHeat(), febExpected(), 'heatmap month = scorePerson over that month');
near(febHeat(leaveRows), febExpected(leaveRows), 'heatmap month takes leave off the quota');
assert.ok(febHeat(leaveRows) >= febHeat(), 'leave never lowers the monthly index');
const febView = (leaves?: typeof leaveRows) =>
  personDashboard(implement, twoWeeks, { leaves, asOf: '2026-02-13' }).trend[0]!.index;
near(febView(leaveRows), febHeat(leaveRows), 'person trend matches the heatmap for the same month');

const research = person({ id: 'rd', track: 'RD', plannedMd: 4 });
const researchTickets = [
  ticket({
    id: 'feat',
    assigneeId: 'rd',
    track: 'RD',
    type: 'Feature',
    size: 'L',
    estimateMd: 2,
    actualMd: 2,
    reviewRounds: 3,
    dodPassed: true,
  }),
  ticket({
    id: 'spk',
    assigneeId: 'rd',
    track: 'RD',
    type: 'Spike',
    size: 'M',
    estimateMd: 1,
    actualMd: 1,
    inTimeBox: true,
    childTicketsSized: true,
  }),
];
const researchScore = scorePerson(research, researchTickets);
near(researchScore.dodWeightedScore, 90, 'dod weighted');
near(researchScore.spikeQuality, 100, 'spike quality');
near(researchScore.outcomeIndexPct, 100, 'outcome');
near(researchScore.reviewReopenQuality, 84.375, 'review reopen');
near(researchScore.developmentIndex, 93.65625, 'rd index');
assert.equal(researchScore.spikeInBand, true);

const outside = scorePerson(research, [
  ticket({
    id: 'wide',
    assigneeId: 'rd',
    track: 'RD',
    type: 'Spike',
    estimateMd: 1,
    actualMd: 1,
    inTimeBox: true,
    childTicketsSized: true,
  }),
]);
near(outside.spikeRatio, 0.25, 'one spike of 1 MD on 4 planned is in band');
const high = scorePerson({ ...research, plannedMd: 2 }, researchTickets.filter((item) => item.type === 'Spike').concat([
  ticket({
    id: 'extra',
    assigneeId: 'rd',
    track: 'RD',
    type: 'Spike',
    estimateMd: 1,
    actualMd: 1,
    inTimeBox: true,
    childTicketsSized: true,
  }),
]));
assert.equal(high.spikeInBand, false);

assert.equal(WEEKLY_QUOTA.Senior, 3.5);
assert.equal(WEEKLY_QUOTA.Mid, 4);
assert.equal(WEEKLY_QUOTA.Junior, 3);
assert.equal(WEEKLY_QUOTA.FirstMonth, 2);
assert.deepEqual(SIZE_POINTS, { XS: 1, S: 2, M: 3, L: 5, XL: 8 });

const closed = SEED_TICKETS.filter((item) => item.closed);
assert.ok(closed.length >= 6);
const categories = new Set<string>();
for (const side of ['Implement', 'RD'] as const) {
  for (const kind of ['Bug', 'Customization', 'Enhancement'] as const) {
    const found = SEED_TICKETS.some(
      (item) => item.track === side && workloadCategory(item.type) === kind,
    );
    assert.ok(found, `${side} ${kind}`);
    categories.add(`${side}:${kind}`);
  }
}
assert.equal(categories.size, 6);

for (const member of SEED_PEOPLE) {
  // Each seed member's tickets are one week's quota of work, spread over three months for the charts.
  const score = scorePerson(member, SEED_TICKETS.filter((item) => item.assigneeId === member.id), undefined, {
    period: { fromDate: '2025-10-27', toDate: '2025-10-31' },
  });
  assert.ok(
    score.planRawPct >= 80 && score.planRawPct <= 110,
    `${member.id} plan ${score.planRawPct}`,
  );
  assert.equal(member.plannedMd, WEEKLY_QUOTA[member.level]);
  console.log(
    `${member.nickname}\t${member.track}\tindex ${score.developmentIndex.toFixed(1)}\tplan ${score.planRawPct.toFixed(1)}\tweighted ${score.weightedScore.toFixed(1)}\tdod ${score.dodWeightedScore.toFixed(1)}\tunplanned ${(score.unplannedRatio * 100).toFixed(1)}\tspike ${(score.spikeRatio * 100).toFixed(1)} ${score.spikeInBand ? 'in' : 'out'}`,
  );
}

const types = new Set(SEED_TICKETS.map((item) => item.type));
for (const type of ['Feature', 'CR', 'Bug-Investigate', 'Bug-Fix', 'Spike', 'Ops', 'TechDebt'] as TicketType[]) {
  assert.ok(types.has(type), type);
}

console.log(`IMP-100 ticket score ${bug.total}`);
console.log(`RD-SPIKE spike score ${spike.spikeScore} ticket score ${spike.total}`);

const peopleIds = SEED_PEOPLE.map((member) => member.id);
const csv = readFileSync(new URL('../public/samples/closed-tickets.csv', import.meta.url), 'utf8');
const json = readFileSync(new URL('../public/samples/closed-tickets.json', import.meta.url), 'utf8');
const importedCsv = parseClosedTicketCsv(csv, peopleIds);
const importedJson = parseClosedTicketJson(json, peopleIds);
assert.equal(importedCsv[0]?.id, 'FILE-100');
assert.equal(scoreTicket(importedCsv[0]).total, 100);
assert.equal(importedJson[0]?.id, 'FILE-JSON');
assert.equal(scoreTicket(importedJson[0]).total, 100);

const service = new ScorecardService();
const imported = service.importTickets(importedCsv);
assert.deepEqual(imported.added, ['FILE-100']);
assert.equal(scoreTicket(service.tickets().find((item) => item.id === 'IMP-100')!).total, 100);
assert.equal(scoreTicket(service.tickets().find((item) => item.id === 'RD-SPIKE')!).spikeScore, 100);
const again = service.importTickets(importedCsv);
assert.deepEqual(again.added, []);
assert.deepEqual(again.skipped, ['FILE-100']);

const alerts = collectAlerts(SEED_TICKETS);
assert.ok(alerts.some((alert) => alert.ticketId === 'IMP-OPEN' && alert.kind === 'deadline'));
assert.ok(alerts.some((alert) => alert.ticketId === 'ALERT-BURN' && alert.kind === 'overrun'));
assert.equal(alerts.filter((alert) => alert.ticketId === REFERENCE_BUG_ID).length, 0);
const burn = seeded('ALERT-BURN');
assert.equal(projectedActual(burn), 2);

const plan = planNewWork(SEED_PEOPLE, SEED_TICKETS);
assert.equal(plan.plans.find((item) => item.ticket.id === 'Q-IMP-XL')?.personId, 'watchara');
assert.equal(plan.plans.find((item) => item.ticket.id === 'Q-IMP-1')?.personId, 'paweena');
assert.equal(plan.plans.find((item) => item.ticket.id === 'Q-RD-1')?.personId, 'chanachai');
assert.ok(plan.rows.some((row) => row.id === 'paweena' && row.available && row.freeMd === 2.5));
assert.equal(service.tickets().find((item) => item.id === 'Q-IMP-1')?.assigneeId, '');
const assignPending = service.assignTicket('Q-IMP-1', 'paweena');
assert.equal(service.tickets().find((item) => item.id === 'Q-IMP-1')?.assigneeId, 'paweena');
assert.equal(service.tickets().find((item) => item.id === 'Q-IMP-XL')?.assigneeId, '');

const monthsImplement = monthlyTrend(SEED_PEOPLE, SEED_TICKETS, 'Implement');
const monthsResearch = monthlyTrend(SEED_PEOPLE, SEED_TICKETS, 'RD');
assert.ok(monthsImplement.length >= 2, 'implement months');
assert.ok(monthsResearch.length >= 2, 'rd months');
// A month of closed MD is judged against that month's quota, not one week's (no 400% lines).
assert.ok(monthsImplement.every((point) => point.plan <= 150), 'monthly plan uses the month quota');
assert.equal(monthlyTrend(SEED_PEOPLE, SEED_TICKETS, 'Implement', { afterMonth: '9999-12' }).length, 0);
assert.deepEqual(monthlyTrend(SEED_PEOPLE, SEED_TICKETS, 'Implement', { afterMonth: '0000-01' }), monthsImplement);
assert.ok(monthsImplement.every((point) => point.target === INDEX_TARGET));
assert.notDeepEqual(
  monthsImplement.map((point) => point.plan),
  monthsResearch.map((point) => point.plan),
);
const quotaImplement = quotaBars(SEED_PEOPLE, SEED_TICKETS, 'Implement');
const quotaResearch = quotaBars(SEED_PEOPLE, SEED_TICKETS, 'RD');
assert.ok(quotaImplement.length > 0 && quotaResearch.length > 0);
assert.notDeepEqual(
  quotaImplement.map((point) => point.nickname),
  quotaResearch.map((point) => point.nickname),
);

const itsara = SEED_PEOPLE.find((member) => member.id === 'itsara');
const chanachai = SEED_PEOPLE.find((member) => member.id === 'chanachai');
assert.ok(itsara && chanachai);
const roster = buildPeopleRoster(SEED_PEOPLE, SEED_TICKETS);
assert.equal(roster.length, SEED_PEOPLE.length);
const itsaraRow = roster.find((row) => row.id === 'itsara');
assert.ok(itsaraRow);
assert.ok(itsaraRow.openCount + itsaraRow.closedCount >= 1);
assert.ok(Number.isFinite(itsaraRow.accuracyPct));
assert.ok(itsaraRow.planLabel.includes('%'));
const implementView = personDashboard(itsara, SEED_TICKETS);
const researchView = personDashboard(chanachai, SEED_TICKETS);
assert.equal(implementView.formulaId, 'Implement');
assert.equal(researchView.formulaId, 'RD');
assert.notEqual(implementView.formula, researchView.formula);
// Every track shows its own name and the weights its index is really computed with (Support used to read as Implement).
const trackViews = (
  [
    ['Implement', 'Implement', 'Implement'],
    ['IMP', 'Implement', 'Implement'],
    ['RD', 'R&D', 'RD'],
    ['RND', 'R&D', 'RD'],
    ['QA', 'QA', 'QA'],
    ['UXBA', 'UX/BA', 'UXBA'],
    ['SUP', 'Support', 'SUP'],
    ['INFRA', 'Infra', 'INFRA'],
  ] as const
).map(([track, label, formulaId]) => ({ track, label, formulaId, view: personDashboard({ ...itsara, track }, SEED_TICKETS) }));
for (const { track, label, formulaId, view } of trackViews) {
  assert.equal(view.trackLabel, label, `${track}: track label on the personal page`);
  assert.equal(view.formulaId, formulaId, `${track}: formula shown`);
}
assert.equal(new Set(trackViews.map((row) => row.view.formula)).size, 6, 'each of the 6 tracks explains its own formula');
{
  // The weights written on the page must rebuild the index the scoring engine returns.
  for (const track of ['Implement', 'QA', 'UXBA', 'SUP', 'INFRA'] as const) {
    const person = { ...itsara, track };
    const score = scorePerson(person, SEED_TICKETS);
    const view = personDashboard(person, SEED_TICKETS);
    const weightOf = (id: string) => Number(/น้ำหนัก (\d+)%/.exec(view.kpis.find((kpi) => kpi.id === id)?.criterion ?? '')?.[1]) / 100;
    const planPart = track === 'QA' && score.dodWeightedScore > 0 ? score.dodWeightedScore : score.planIndexPct;
    const rebuilt =
      weightOf('weighted') * score.weightedScore +
      weightOf('plan') * planPart +
      weightOf('accuracy') * score.accuracyShare * 100 +
      weightOf('rework') * score.quality * 100;
    assert.ok(Math.abs(rebuilt - score.developmentIndex) < 0.01, `${track}: weights shown give ${rebuilt}, index is ${score.developmentIndex}`);
  }
}
const scatter = accuracyScatterPoints(SEED_TICKETS);
assert.ok(scatter.length > 0, 'accuracy scatter');
const bugPoint = scatter.find((point) => point.ticketId === REFERENCE_BUG_ID);
assert.ok(bugPoint);
assert.equal(bugPoint.band, 'in');
assert.ok(bugPoint.ratio > 0);
const itsaraFall = scoreWaterfall(SEED_TICKETS.filter((ticket) => ticket.assigneeId === 'itsara'));
assert.ok(itsaraFall.closedCount > 0);
assert.equal(itsaraFall.points.length, 5);
assert.equal(itsaraFall.points[4]?.points, undefined);
const partSum = itsaraFall.points.slice(0, 4).reduce((sum, point) => sum + (point.points ?? 0), 0);
assert.equal(itsaraFall.total, Math.round(partSum * 10) / 10);
assert.equal(scoreWaterfall([]).points.length, 0);
const heat = personMonthIndexHeatmap(SEED_PEOPLE, SEED_TICKETS, undefined, { asOf: '2026-12-20' });
assert.ok(heat.cells.length > 0 && heat.months.length >= 1);
const itsaraCell = heat.cells.find((cell) => cell.personId === 'itsara');
assert.ok(itsaraCell);
const monthTickets = SEED_TICKETS.filter(
  (ticket) => ticket.assigneeId === 'itsara' && ticket.closed && ticket.closedOn?.startsWith(itsaraCell.monthKey),
);
assert.equal(
  itsaraCell.index,
  Math.round(
    scorePerson(itsara, monthTickets, undefined, chartPeriodScoreOptions(itsaraCell.monthKey, undefined, '2026-12-20'))
      .developmentIndex * 10,
  ) / 10,
  'heatmap cell = scorePerson over that calendar month',
);
assert.equal(implementView.index, Math.round(scorePerson(itsara, SEED_TICKETS).developmentIndex * 10) / 10);
assert.equal(researchView.index, Math.round(scorePerson(chanachai, SEED_TICKETS).developmentIndex * 10) / 10);
assert.ok(implementView.trend.length > 0 && researchView.trend.every((point) => point.target === INDEX_TARGET));
assert.equal(implementView.openCount + implementView.closedCount, SEED_TICKETS.filter((t) => t.assigneeId === 'itsara').length);
assert.equal(implementView.openWork.length, implementView.openCount);
assert.equal(implementView.closedWork.length, implementView.closedCount);
assert.ok(implementView.slipShare.length >= 1);
assert.ok(implementView.categoryShare.length >= 1);
assert.ok(implementView.effortBars.every((bar) => bar.estimateMd >= 0 && bar.actualMd >= 0));
assert.ok(implementView.qualityBars.every((bar) => bar.reviewRounds >= 0 && bar.reopenCount >= 0));
assert.ok(implementView.kpis.length >= 4);
assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

const workSummary = workSummaryStats(SEED_TICKETS, SEED_PEOPLE);
assert.ok(workSummary.cards.length === 4);
assert.deepEqual(
  workSummary.cards.map((c) => c.id),
  ['dueSoon', 'overdue', 'needsOwner', 'openMd'],
  'summary cards do not repeat the open/done counts of the status chips',
);
assert.ok(workSummary.statusShare.length >= 1);
{
  // Overdue card counts recent slips only; tickets late by more than 90 days go to the「ค้างนาน」bucket.
  const base = SEED_TICKETS.find((t) => !t.closed)!;
  const late = (id: string, dueOn: string, workflowStatus: Ticket['workflowStatus']) =>
    ({ ...base, id, closed: false, closedOn: null, dueOn, firstDueOn: dueOn, workflowStatus }) as Ticket;
  const overdueCard = workSummaryStats(
    [late('a', '2026-01-05', 'In Progress'), late('b', '2026-11-30', 'In QA'), late('c', '2027-01-10', 'Backlog')],
    SEED_PEOPLE,
    { today: '2026-12-20' },
  ).cards.find((c) => c.id === 'overdue')!;
  assert.equal(overdueCard.value, '1');
  assert.ok(overdueCard.hint.includes('ค้างนานอีก 1 ใบ') && overdueCard.hint.includes('อยู่ขั้น QA แล้ว 1 ใบ'), overdueCard.hint);
}
const workList = workListRows(SEED_TICKETS, SEED_PEOPLE);
assert.equal(workList.length, SEED_TICKETS.length);
assert.ok(workList.every((row) => row.projectLabel && row.teamLabel));
const implementTeam = workListRows(SEED_TICKETS, SEED_PEOPLE, {
  teamId: 'implement',
  people: SEED_PEOPLE,
});
assert.ok(implementTeam.length > 0);
assert.ok(implementTeam.every((row) => row.teamId === 'implement'));
const openGrouped = groupOpenWorkByDueBucket(SEED_TICKETS, SEED_PEOPLE, { people: SEED_PEOPLE });
assert.ok(openGrouped.totalOpen >= 0);
assert.equal(
  openGrouped.buckets.reduce((sum, b) => sum + b.count, 0),
  openGrouped.totalOpen,
);
assert.ok(Object.values(openGrouped.counts).reduce((a, b) => a + b, 0) === openGrouped.totalOpen);
const sampleOpen = SEED_TICKETS.find((t) => !t.closed);
if (sampleOpen) {
  const bucket = dueBucketOf(sampleOpen);
  assert.ok(['overdue', 'today', 'tomorrow', 'thisWeek', 'later', 'stale'].includes(bucket));
}
{
  // One overdue rule: recent slips vs tickets late for months (kept apart as「ค้างนาน」).
  const base = SEED_TICKETS.find((t) => !t.closed)!;
  const open = { ...base, closed: false, workflowStatus: 'In Progress' as const, firstDueOn: null };
  assert.equal(overdueAgeOf({ ...open, dueOn: '2026-12-01' }, '2026-12-21'), 'recent');
  assert.equal(overdueAgeOf({ ...open, dueOn: '2026-09-22' }, '2026-12-21'), 'recent');
  assert.equal(overdueAgeOf({ ...open, dueOn: '2026-09-21' }, '2026-12-21'), 'stale');
  assert.equal(overdueAgeOf({ ...open, dueOn: '2026-12-21' }, '2026-12-21'), null);
  assert.equal(overdueAgeOf({ ...open, dueOn: '2026-01-01', closed: true }, '2026-12-21'), null);
  assert.equal(dueBucketOf({ ...open, dueOn: '2026-09-21' }, '2026-12-21'), 'stale');
  assert.equal(dueBucketOf({ ...open, dueOn: '2026-12-01' }, '2026-12-21'), 'overdue');
  // Capped views (board, Gantt) show what needs attention now first; stale last.
  const order = attentionOrder(
    [
      { ...open, id: 'stale', dueOn: '2026-01-01' },
      { ...open, id: 'none', dueOn: null },
      { ...open, id: 'later', dueOn: '2027-03-01' },
      { ...open, id: 'soon', dueOn: '2026-12-28' },
      { ...open, id: 'late', dueOn: '2026-12-10' },
    ],
    '2026-12-21',
  ).map((t) => t.id);
  assert.deepEqual(order, ['late', 'soon', 'later', 'none', 'stale']);
  const wait = qaWaitDays(
    [
      { ...open, readyForQaAt: '2026-12-20T08:00:00Z' },
      { ...open, readyForQaAt: '2026-12-11' },
      { ...open, readyForQaAt: '2026-11-21' },
      { ...open, readyForQaAt: null },
    ],
    '2026-12-21',
  );
  assert.deepEqual(wait, { qaWaitMedianDays: 10, qaWaitOldestDays: 30 });
}
assert.equal(mondayOfWeek('2025-11-19'), '2025-11-17');
assert.equal(resolvePersonTeamId(SEED_PEOPLE.find((p) => p.id === 'itsara')), 'implement');
assert.equal(resolvePersonTeamId(SEED_PEOPLE.find((p) => p.track === 'RD')), 'rd');
assert.equal(parseTeamStaging('all'), 'all');
assert.equal(parseTeamStaging('rd'), 'rd');
assert.equal(parseTeamStaging(undefined), 'all');
assert.equal(parseTeamStaging(null), 'all');
assert.equal(mapDepartmentToTeam('RD-Core').teamId, 'rd-core');
assert.equal(mapDepartmentToTeam('RD-Core').isRd, true);
assert.equal(mapDepartmentToTeam('QA Automation').teamId, 'qa-automation');
assert.equal(mapDepartmentToTeam('QA Automation').teamName, 'QA Automation');
assert.equal(isPersonActiveForStaging('rd', { isRd: false, locked: false }), false);
assert.equal(isPersonActiveForStaging('all', { isRd: false, locked: false }), true);
assert.equal(isPersonActiveForStaging('all', { isRd: true, locked: true }), false);
const orgTeams = listOrgTeamOptions(SEED_PEOPLE, [{ id: 'qa', departmentId: 'dev', name: 'QA', leadId: null }]);
assert.ok(orgTeams.some((row) => row.id === 'qa'));
assert.ok(orgTeams.some((row) => row.id === 'rd' || row.id === 'implement'));
const teamCards = listTeamWorkspaceCards(SEED_PEOPLE, [
  { id: 'implement', departmentId: 'dev', name: 'Implement', leadId: null },
  { id: 'qa', departmentId: 'dev', name: 'QA', leadId: null },
]);
assert.ok(teamCards.some((card) => card.id === 'implement' && card.memberCount > 0));
assert.ok(teamCards.every((card) => card.name && card.trackSummary));
const teamFilteredPeople = filterPeopleByWorkspace(SEED_PEOPLE, { teamId: 'implement' });
assert.ok(teamFilteredPeople.length > 0);
assert.ok(teamFilteredPeople.every((p) => resolvePersonTeamId(p) === 'implement'));
const teamFilteredTickets = filterTicketsByWorkspace(SEED_TICKETS, SEED_PEOPLE, {
  teamId: 'implement',
  track: 'Implement',
});
assert.ok(teamFilteredTickets.every((t) => t.track === 'Implement'));
assert.ok(
  teamFilteredTickets.every((t) => {
    const person = SEED_PEOPLE.find((p) => p.id === t.assigneeId);
    return !!person && resolvePersonTeamId(person) === 'implement';
  }),
);
const rndByAlias = filterTicketsByWorkspace(SEED_TICKETS, SEED_PEOPLE, { track: 'RND' });
const rndByLegacy = filterTicketsByWorkspace(SEED_TICKETS, SEED_PEOPLE, { track: 'RD' });
assert.equal(rndByAlias.length, rndByLegacy.length, 'RND alias must match RD track filter');
assert.ok(
  rndByAlias.every((t) => t.track === 'RD' || t.track === 'RND'),
  'RND filter keeps only R&D tickets',
);
const qaFiltered = filterTicketsByWorkspace(SEED_TICKETS, SEED_PEOPLE, { track: 'QA' });
assert.ok(
  qaFiltered.every((t) => t.track === 'QA'),
  'QA track filter keeps only QA tickets',
);
const qaPeople = filterPeopleByWorkspace(SEED_PEOPLE, { track: 'QA' });
assert.ok(qaPeople.every((p) => p.track === 'QA'), 'QA people filter keeps only QA people');
const cycle2569 = createYearCycle({ yearBe: 2569, teamIds: ['rd'], status: 'open' });
assert.equal(cycle2569.yearCe, 2026);
assert.equal(cycle2569.startOn, '2026-01-01');
assert.equal(cycle2569.endOn, '2026-12-31');
assert.deepEqual(cycle2569.teamIds, ['rd']);
const datedTicket = SEED_TICKETS.find((t) => !!t.closedOn) ?? SEED_TICKETS[0]!;
assert.equal(ticketInDateRange(datedTicket, '2000-01-01', '2099-12-31'), true);
const workBacklog = workBacklogRows(SEED_TICKETS, SEED_PEOPLE);
assert.ok(workBacklog.every((row) => row.status === 'Backlog' || row.assignee === 'ยังไม่มีผู้รับ'));
const personalBacklogPerson = 'itsara';
const personalBacklog = workBacklogRows(SEED_TICKETS, SEED_PEOPLE, { assigneeId: personalBacklogPerson });
assert.ok(
  personalBacklog.every((row) => row.status === 'Backlog'),
  'personal backlog rows must be Backlog status',
);
for (const row of personalBacklog) {
  assert.equal(seeded(row.id).assigneeId, personalBacklogPerson, 'personal backlog is assignee-scoped');
}
const unassignedTeamIds = new Set(
  SEED_TICKETS.filter((ticket) => !ticket.closed && ticket.assigneeId === '').map((ticket) => ticket.id),
);
assert.ok(
  personalBacklog.every((row) => !unassignedTeamIds.has(row.id)),
  'personal backlog must not include unassigned team queue',
);
const scopedSummary = workSummaryStats(SEED_TICKETS, SEED_PEOPLE, { assigneeId: personalBacklogPerson });
assert.ok(
  scopedSummary.wipBars.every((bar) => bar.personId === personalBacklogPerson),
  'summary with assigneeId only shows that person in WIP bars',
);
const workGantt = workGanttTasks(SEED_TICKETS, SEED_PEOPLE);
assert.ok(workGantt.length >= 1);
assert.ok(workGantt.every((task) => task.TaskID && task.TaskName));
const ganttChild = workGantt.find((task) => task.TaskID === 'IMP-SLIP');
assert.equal(ganttChild?.ParentID, 'IMP-PAW-FEAT', 'Gantt resolves ParentID when parent is in visible set');
const ganttEdited = applyGanttDateEdit(
  { ...seeded('RD-OPEN'), firstDueOn: '2025-11-10', dueOn: '2025-11-14', actualStartOn: '2025-11-03' },
  { startDate: '2025-11-04', dueDate: '2025-11-18' },
);
assert.equal(ganttEdited.ok, true);
if (ganttEdited.ok) {
  assert.equal(ganttEdited.ticket.firstDueOn, '2025-11-10', 'firstDueOn is never overwritten by Gantt edit');
  assert.equal(ganttEdited.ticket.actualStartOn, '2025-11-04');
  assert.equal(ganttEdited.ticket.dueOn, '2025-11-18');
}
const ganttClosedEdit = applyGanttDateEdit(seeded('IMP-100'), { dueDate: '2025-11-30' });
assert.equal(ganttClosedEdit.ok, false, 'Closed ticket cannot be edited on Gantt');

assert.equal(canMoveWorkflowByRole('member', 'In Progress', 'Ready for QA').ok, true);
assert.equal(canMoveWorkflowByRole('member', 'In QA', 'Done').ok, false, 'member cannot close to Done');
assert.equal(canMoveWorkflowByRole('lead', 'In QA', 'Done').ok, true);
assert.equal(canEditBoardPlanning('member'), false);
assert.equal(canEditBoardPlanning('admin'), true);

assert.equal(extractTicketIdFromText('feat(IMP-100): fix bug'), 'IMP-100');

assert.equal(resolveTicketIdFromGitText('feat/OP-72417-ess'), 'OP-72417');
assert.equal(resolveTicketIdFromGitText('Merge DEV into UAT'), '');
const activityMapped = mapGitLabActivityEvents([
  {
    id: 1,
    action_name: 'pushed to',
    created_at: '2026-11-26T10:00:00Z',
    push_data: { ref: 'feature/OP-100-tax', commit_title: 'fix tax', commit_count: 2, ref_type: 'branch' },
    project: { name: 'myhrplus-api', path_with_namespace: 'rd/myhrplus-api', web_url: 'https://git.example/rd/api' },
  },
  {
    id: 2,
    action_name: 'accepted',
    target_type: 'MergeRequest',
    target_title: 'feat(OP-100): tax',
    target_iid: 67,
    created_at: '2026-11-26T11:00:00Z',
    project: { name: 'myhrplus-api', path_with_namespace: 'rd/myhrplus-api', web_url: 'https://git.example/rd/api' },
  },
]);
assert.equal(activityMapped.length, 2);
assert.equal(activityMapped[0]?.kind, 'accepted_mr');
assert.equal(activityMapped[1]?.kind, 'pushed');
assert.equal(activityMapped[1]?.ticketId, 'OP-100');
assert.equal(filterGitActivityForTicket(activityMapped, 'OP-100').length, 2);
assert.equal(contributionLevel(0), 0);
assert.equal(contributionLevel(8), 4);
assert.equal(buildContributionDays(activityMapped, 7, '2026-11-26').at(-1)?.count, 2);

const activityWindow = gitActivityWindow(84, '2026-11-26');
assert.equal(activityWindow.days, 84);
assert.equal(activityWindow.to, '2026-11-26');
assert.equal(activityWindow.from, '2026-09-04');
assert.equal(activityWindow.after, '2026-09-03');
assert.equal(activityWindow.before, '2026-11-27');
assert.equal(mondayOf('2026-11-26'), '2026-11-23');

const quietHeat = buildGitActivityHeatmap({
  scope: 'self',
  series: [{ personId: 'a', nickname: 'เอ', days: buildContributionDays([], 14, '2026-11-26') }],
});
assert.equal(quietHeat.total, 0);
assert.equal(quietHeat.cells.length, 0);

const selfHeat = buildGitActivityHeatmap({
  scope: 'self',
  series: [{ personId: 'a', nickname: 'เอ', days: buildContributionDays(activityMapped, 14, '2026-11-26') }],
});
assert.equal(selfHeat.total, 2);
assert.equal(selfHeat.yLabels[0], 'จ');
assert.equal(selfHeat.cells.find((cell) => cell.y === 'พฤ' && cell.value === 2)?.x, '23 พ.ย.');

const teamHeat = buildGitActivityHeatmap({
  scope: 'team',
  series: [
    { personId: 'a', nickname: 'เอ', days: buildContributionDays(activityMapped, 14, '2026-11-26') },
    { personId: 'b', nickname: 'บี', days: buildContributionDays([], 14, '2026-11-26') },
  ],
});
assert.equal(teamHeat.total, 2);
assert.equal(teamHeat.yLabels.join(','), 'เอ,บี');
assert.equal(teamHeat.cells.find((cell) => cell.y === 'เอ' && cell.x === '23 พ.ย.')?.value, 2);
assert.equal(teamHeat.cells.find((cell) => cell.y === 'บี' && cell.x === '23 พ.ย.')?.value, 0);

const heatPeople = [
  { id: 'me', nickname: 'ฉัน', teamId: 'rd', gitlabUsername: 'me', active: true },
  { id: 'mate', nickname: 'เพื่อน', teamId: 'rd', gitlabUsername: 'mate', active: true },
  { id: 'other', nickname: 'นอก', teamId: 'qa', gitlabUsername: 'other', active: true },
  { id: 'plain', nickname: 'ไม่มีชื่อ', teamId: 'rd', gitlabUsername: '', active: true },
  { id: 'gone', nickname: 'ปิด', teamId: 'rd', gitlabUsername: 'gone', active: false },
];
const memberTeam = selectGitActivitySubjects({
  scope: 'team',
  access: 'member',
  selfId: 'me',
  selfTeamId: 'rd',
  requestedTeamId: '',
  people: heatPeople,
  visibleIds: new Set(['me', 'mate', 'plain']),
});
assert.equal(memberTeam.denied, false);
assert.deepEqual(memberTeam.subjects.map((person) => person.id).sort(), ['mate', 'me']);
assert.equal(memberTeam.unboundCount, 1);
assert.equal(
  selectGitActivitySubjects({
    scope: 'team',
    access: 'member',
    selfId: 'me',
    selfTeamId: 'rd',
    requestedTeamId: 'qa',
    people: heatPeople,
    visibleIds: new Set(['me', 'mate']),
  }).denied,
  true,
);
const selfOnly = selectGitActivitySubjects({
  scope: 'self',
  access: 'member',
  selfId: 'me',
  selfTeamId: 'rd',
  requestedTeamId: 'qa',
  people: heatPeople,
  visibleIds: new Set(['me']),
});
assert.equal(selfOnly.denied, false);
assert.deepEqual(selfOnly.subjects.map((person) => person.id), ['me']);
const cappedPeople = selectGitActivitySubjects({
  scope: 'team',
  access: 'admin',
  selfId: 'me',
  selfTeamId: 'rd',
  requestedTeamId: '',
  people: Array.from({ length: 41 }, (_, index) => ({
    id: `p${index}`,
    nickname: `น${String(index).padStart(2, '0')}`,
    teamId: 'rd',
    gitlabUsername: `u${index}`,
    active: true,
  })),
  visibleIds: null,
});
assert.equal(cappedPeople.truncated, true);
assert.equal(cappedPeople.matchedCount, 41);
assert.equal(cappedPeople.subjects.length, 40);

const glMapped = mapGitLabMergeRequests([
  {
    iid: 12,
    title: 'feat(IMP-ITS-CR): add payment gateway',
    source_branch: 'feature/IMP-ITS-CR',
    merged_at: '2025-11-12T10:00:00Z',
    web_url: 'https://gitlab.example/mr/12',
    user_notes_count: 4,
  },
  {
    iid: 99,
    title: 'chore: bump deps',
    source_branch: 'chore/deps',
    merged_at: '2025-11-12T11:00:00Z',
    web_url: 'https://gitlab.example/mr/99',
  },
]);
assert.equal(glMapped.length, 2);
assert.equal(glMapped[0]?.ticketId, 'IMP-ITS-CR');
assert.equal(glMapped[0]?.mrLink, 'https://gitlab.example/mr/12');
assert.equal(glMapped[0]?.reviewRounds, 2);
assert.equal(glMapped[1]?.ticketId, '');

assert.deepEqual(periodBounds('month', '2025-08'), {
  startOn: '2025-08-01',
  endOnExclusive: '2025-09-01',
});
assert.deepEqual(periodBounds('quarter', '2025-Q3'), {
  startOn: '2025-07-01',
  endOnExclusive: '2025-10-01',
});
assert.equal(previousMonthKey('2025-11-13'), '2025-10');
assert.equal(previousQuarterKey('2025-11-13'), '2025-Q3');
assert.equal(shouldCapturePreviousQuarter('2025-10-01'), true);
assert.equal(shouldCapturePreviousQuarter('2025-11-01'), false);
const augustBounds = periodBounds('month', '2025-08');
const augustTickets = ticketsClosedInPeriod(SEED_TICKETS, augustBounds);
assert.ok(augustTickets.some((ticket) => ticket.id === 'IMP-100'));
assert.equal(
  augustTickets.some((ticket) => ticket.id === 'IMP-SLIP'),
  false,
);
const augustSnapshots = buildPeriodSnapshots(SEED_PEOPLE, SEED_TICKETS, 'month', '2025-08');
assert.equal(augustSnapshots.length, SEED_PEOPLE.length);
const itsaraAugust = augustSnapshots.find((row) => row.personId === 'itsara');
assert.ok(itsaraAugust);
assert.ok(itsaraAugust.score.closedCount >= 1);
assert.equal(
  itsaraAugust.score.developmentIndex,
  scorePerson(
    itsara,
    augustTickets.filter((ticket) => ticket.assigneeId === 'itsara'),
    undefined,
    { period: { fromDate: '2025-08-01', toDate: '2025-08-31' } },
  ).developmentIndex,
);
// A month snapshot spreads the weekly quota over the month's working weeks.
near(itsaraAugust.score.planWeeks, 21 / 5, 'August 2025 has 21 working days');
const q3Snapshots = buildPeriodSnapshots(SEED_PEOPLE, SEED_TICKETS, 'quarter', '2025-Q3');
assert.ok(q3Snapshots.some((row) => row.personId === 'itsara' && row.score.closedCount >= 1));

const peopleById = new Map(SEED_PEOPLE.map((person) => [person.id, person]));
const attachFrozen = (rows: typeof augustSnapshots) =>
  rows.map((row) => {
    const person = peopleById.get(row.personId);
    const teamId = resolvePersonTeamId(person, row.track);
    return {
      personId: row.personId,
      nickname: row.nickname,
      teamId,
      teamName: teamId,
      score: row.score,
    };
  });
const augustFrozen = attachFrozen(augustSnapshots);
const octoberSnapshots = buildPeriodSnapshots(SEED_PEOPLE, SEED_TICKETS, 'month', '2025-10');
const octoberFrozen = attachFrozen(octoberSnapshots);
const augustOrg = orgFrozenOverview(augustFrozen);
const octoberOrg = orgFrozenOverview(octoberFrozen);
assert.equal(
  augustOrg.closedCount,
  augustFrozen.reduce((sum, row) => sum + row.score.closedCount, 0),
);
assert.equal(frozenClosedCount(augustFrozen), augustOrg.closedCount);
const augustTeams = teamFrozenSummaries(augustFrozen);
assert.ok(augustTeams.length >= 2);
assert.equal(
  augustTeams.reduce((sum, team) => sum + team.headcount, 0),
  augustOrg.headcount,
);
const firstTeam = augustTeams[0]!;
const firstScope = frozenScopeSummary(
  augustFrozen.filter((row) => row.teamId === firstTeam.teamId),
  firstTeam.teamId,
  firstTeam.teamName,
);
assert.equal(firstScope.headcount, firstTeam.headcount);
assert.ok(firstScope.headcount < augustOrg.headcount);
assert.notEqual(augustOrg.closedCount, octoberOrg.closedCount);
const roundDelta = compareFrozenRounds(octoberOrg, augustOrg).find((row) => row.key === 'closedCount');
assert.ok(roundDelta);
assert.equal(roundDelta.current, octoberOrg.closedCount);
assert.equal(roundDelta.previous, augustOrg.closedCount);
assert.equal(roundDelta.delta, octoberOrg.closedCount - augustOrg.closedCount);
assert.equal(previousFrozenPeriod(
  [
    { periodType: 'month', periodKey: '2025-08' },
    { periodType: 'month', periodKey: '2025-10' },
    { periodType: 'month', periodKey: '2025-09' },
    { periodType: 'quarter', periodKey: '2025-Q3' },
  ],
  { periodType: 'month', periodKey: '2025-10' },
)?.periodKey, '2025-09');
assert.equal(frozenPeriodId({ periodType: 'month', periodKey: '2025-10' }), 'month|2025-10');
assert.deepEqual(parseFrozenPeriodId('month|2025-10'), { periodType: 'month', periodKey: '2025-10' });
assert.equal(parseFrozenPeriodId('live'), null);
const augustPivot = frozenPivotFacts(augustFrozen, 'month', '2025-08', 'เดือน 2025-08');
assert.equal(augustPivot.length, augustFrozen.length);
assert.equal(augustPivot.every((fact) => fact.periodType === 'month' && fact.periodKey === '2025-08'), true);
const firstTeamPivot = augustPivot.filter((fact) => fact.teamId === firstTeam.teamId);
assert.equal(firstTeamPivot.length, firstTeam.headcount);
assert.equal(
  Math.round(firstTeamPivot.reduce((sum, fact) => sum + fact.closedMd, 0) * 100) / 100,
  firstTeam.closedMd,
);
assert.equal(
  firstTeamPivot.reduce((sum, fact) => sum + fact.closedCount, 0),
  firstTeam.closedCount,
);
assert.equal(
  Math.round((firstTeamPivot.reduce((sum, fact) => sum + fact.developmentIndex, 0) / firstTeamPivot.length) * 10) / 10,
  firstTeam.meanDevelopmentIndex,
);
const mixedPivot = [
  ...augustPivot,
  ...frozenPivotFacts(octoberFrozen, 'month', '2025-10', 'เดือน 2025-10'),
  ...frozenPivotFacts(augustFrozen, 'quarter', '2025-Q3', 'ไตรมาส 2025-Q3'),
];
assert.equal(frozenPivotFactsOfKind(mixedPivot, 'month').every((fact) => fact.periodType === 'month'), true);
assert.equal(frozenPivotFactsOfKind(mixedPivot, 'quarter').length, augustFrozen.length);
// Which group holds which page: see verify-navigation.ts for the 2026-12-24 regroup.
assert.equal(matchNavId('/reports', 'lead'), 'hub-quality');
assert.equal(screenTitle('/reports', 'member'), 'รายงาน');
assert.equal(matchNavId('/insights/ols', 'member'), 'hub-quality');
// Menu regroup (2026-12-20): data checks get their own hub;
// notifications sit under the team hub; the queue is a chip on the backlog page, not a tab.
assert.equal(matchNavId('/insights/report', 'lead'), 'hub-data');
assert.equal(matchNavId('/quality/time-audit', 'member'), 'hub-data');
assert.equal(matchNavId('/quality/data-gaps', 'member'), 'hub-data');
assert.equal(matchNavId('/people', 'lead'), 'hub-quality');
assert.equal(matchNavId('/teams', 'lead'), 'hub-git');
assert.equal(matchNavId('/teams', 'admin'), 'hub-sync');
assert.equal(matchNavId('/quality/tickets', 'member'), 'hub-quality');
assert.equal(matchNavId('/quality/audit', 'lead'), 'hub-quality');
assert.equal(isAdminAreaPath('/teams'), true);
assert.equal(isAdminAreaPath('/people'), true);
assert.deepEqual(
  buildContextualTabs('/quality/data-gaps', 'lead').map((tab) => tab.route),
  ['/quality/data-gaps', '/quality/time-audit'],
);
assert.deepEqual(buildContextualTabs('/quality/tickets', 'member').map((tab) => tab.route), ['/quality/tickets', '/me?tab=analysis', '/quality/disputes', '/quality/ai']);
assert.equal(buildContextualTabs('/work/board', 'lead').length, 0);
assert.equal(matchNavId('/admin/rubrics', 'admin'), 'hub-scoring');
assert.equal(matchNavId('/admin/snapshot-check', 'admin'), 'hub-scoring');
assert.equal(matchNavId('/admin?tab=cycles', 'admin'), 'hub-scoring');
assert.equal(matchNavId('/admin?tab=scoring', 'admin'), 'hub-scoring');
assert.equal(matchNavId('/admin?tab=rbac', 'admin'), 'hub-admin');
assert.equal(matchNavId('/admin', 'admin'), 'hub-admin');
assert.equal(matchNavId('/integrations', 'admin'), 'hub-sync');
assert.equal(matchNavId('/admin/holidays', 'admin'), 'hub-git');
assert.equal(matchNavId('/admin/data-integration', 'admin'), 'hub-sync');
assert.equal(matchNavId('/admin/master-data', 'admin'), 'hub-admin');
assert.equal(matchNavId('/admin/feedback', 'admin'), 'hub-admin');
assert.equal(isAdminAreaPath('/admin/holidays'), true);
const idsFor = (role: 'admin' | 'lead' | 'member' | 'executive' | 'manager') =>
  buildSidebarSections(role).flatMap((section) => section.items.map((item) => item.id));
assert.deepEqual(idsFor('admin'), ['hub-home', 'hub-work', 'hub-git', 'hub-quality', 'hub-data', 'hub-org', 'hub-scoring', 'hub-sync', 'hub-admin']);
assert.deepEqual(idsFor('lead'), ['hub-home', 'hub-work', 'hub-git', 'hub-quality', 'hub-data', 'hub-org']);
assert.deepEqual(idsFor('member'), ['hub-home', 'hub-work', 'hub-quality', 'hub-data']);
const childRoutes = (role: 'admin' | 'lead' | 'member', hub: string) =>
  buildSidebarSections(role)
    .flatMap((section) => section.items)
    .find((item) => item.id === hub)
    ?.children?.map((child) => child.route + (child.queryParams ? `?${new URLSearchParams(child.queryParams)}` : ''));
assert.deepEqual(childRoutes('member', 'hub-data'), ['/quality/data-gaps', '/quality/time-audit']);
assert.deepEqual(childRoutes('lead', 'hub-work')?.includes('/work/backlog?assign=unassigned'), false);
assert.deepEqual(childRoutes('lead', 'hub-git'), ['/cockpit', '/team', '/team/schedule', '/team/schedule?tab=holidays', '/team/time', '/mygit', '/teams']);
assert.deepEqual(childRoutes('admin', 'hub-scoring'), ['/admin/rubrics', '/admin/scoring', '/admin/cycles', '/admin/snapshot-check']);
assert.deepEqual(childRoutes('lead', 'hub-quality'), ['/quality/tickets', '/people', '/quality/disputes', '/quality/ai', '/quality/audit', '/reports']);
assert.equal(isNavChildActive({ route: '/admin' }, '/admin?tab=cycles'), false);
assert.equal(isNavChildActive({ route: '/admin' }, '/admin?tab=rbac'), true);
assert.equal(isNavChildActive({ route: '/admin', queryParams: { tab: 'cycles' } }, '/admin?tab=cycles'), true);
assert.equal(isNavChildActive({ route: '/mygit' }, '/mygit?scope=mine'), false);
assert.equal(isNavChildActive({ route: '/work/board' }, '/work/board/123'), true);
const adminTabs = buildContextualTabs('/admin/cycles', 'admin');
assert.equal(adminTabs.find((tab) => tab.active)?.route, '/admin/cycles');
assert.equal(buildContextualTabs('/me?tab=analysis', 'member').length, 0);
assert.equal(leavesFor('member').some((leaf) => leaf.route === '/reports'), false);
assert.equal(leavesFor('lead').some((leaf) => leaf.route === '/reports'), true);
assert.equal(leavesFor('admin').some((leaf) => leaf.route === '/admin/cycles'), true);
assert.equal(leavesFor('admin').some((leaf) => leaf.route === '/admin/master-data'), true);
assert.equal(isManagerOrAdminOnlyPath('/reports'), true);
// Navigation & role audit (A4–A6, A8, B3, C1): a member has no「ทีม」hub, so their own calendar and Git
// open from the tabs of「หน้าแรก」, and every page a member can open highlights a hub they have.
for (const role of ['member', 'lead', 'admin'] as const) {
  assert.deepEqual(childRoutes(role, 'hub-home'), ['/me', '/me/privacy']);
}
for (const url of ['/team', '/team/time', '/mygit?scope=mine', '/me?tab=schedule', '/me?tab=git', '/workspace/people/aphisit', '/org/projects/9102']) {
  assert.ok(idsFor('member').includes(matchNavId(url, 'member')), `member hub for ${url}`);
}
assert.equal(matchNavId('/team/time', 'member'), 'hub-home');
assert.equal(matchNavId('/team/time', 'lead'), 'hub-git');
assert.equal(matchNavId('/team', 'member'), 'hub-home');
assert.equal(matchNavId('/me?tab=schedule', 'member'), 'hub-home');
assert.deepEqual(buildContextualTabs('/me', 'member'), []);
assert.equal(screenTitle('/me?tab=schedule', 'member'), 'ภาพรวมของฉัน');
assert.equal(screenTitle('/me/time', 'member'), 'ภาพรวมของฉัน');
assert.equal(buildContextualTabs('/team/time', 'lead').find((tab) => tab.active)?.text, 'ลงเวลาทีม');
// No tab strip at all when the page is not one of the hub's tabs (it used to show tabs with none active).
assert.equal(buildContextualTabs('/team', 'member').length, 0);
assert.equal(buildContextualTabs('/workspace/people/aphisit', 'member').length, 0);
// The project catalog tab is offered only to roles that can open the catalog.
for (const role of ['admin', 'executive', 'manager', 'lead', 'member'] as const) {
  const offersCatalog = buildContextualTabs('/org/projects/9102', role).some((tab) => tab.route === '/admin/projects');
  assert.equal(offersCatalog, canOpenRoute('/admin/projects', role), `catalog tab for ${role}`);
  // Every tab and sidebar entry a role is shown opens for that role.
  for (const section of buildSidebarSections(role)) {
    for (const hub of section.items) {
      assert.equal(canOpenRoute(hub.route, role), true, `${role} hub ${hub.id} → ${hub.route}`);
      for (const child of hub.children ?? []) {
        assert.equal(canOpenRoute(child.route, role), true, `${role} ${child.id} → ${child.route}`);
      }
    }
  }
}
assert.equal(matchNavId('/org/projects/9102', 'admin'), 'hub-org');
assert.equal(matchNavId('/org/projects/9102', 'manager'), 'hub-org');
assert.equal(matchNavId('/org/projects/9102', 'lead'), 'hub-work');
assert.equal(matchNavId('/org/projects/9102', 'member'), 'hub-work');
assert.equal(canOpenRoute('/cockpit', 'member'), false);
// A team's page belongs to the people & teams menu and shows only its own tabs.
assert.equal(matchNavId('/org/teams/rd/work/summary', 'admin'), 'hub-org');
assert.deepEqual(buildContextualTabs('/org/teams/rd/work/summary', 'admin'), []);
// Page names come from the menu, per role: the tab, the sidebar entry and the page header read the same.
assert.equal(navLabel('me-bento', 'member'), 'ภาพรวมของฉัน');
assert.equal(navLabel('gt-team-time', 'lead'), 'ลงเวลาทีม');
assert.equal(navLabel('org-people', 'admin'), 'พนักงาน & ทีม');
assert.equal(navLabel('org-people', 'lead'), 'คนในทีม');
assert.equal(navCrumb('ql-disputes', 'member'), 'คุณภาพ & คะแนน > ขอทบทวนคะแนน');
assert.equal(navCrumb('sc-rubrics', 'admin'), 'เกณฑ์ & รอบคะแนน > เกณฑ์คะแนน Rubric');
for (const [url, role] of [
  ['/quality/tickets', 'member'],
  ['/quality/data-gaps', 'member'],
  ['/quality/time-audit', 'member'],
  ['/mygit', 'lead'],
  ['/admin/cycles', 'admin'],
  ['/admin/scoring', 'admin'],
] as const) {
  assert.equal(screenTitle(url, role), buildContextualTabs(url, role).find((tab) => tab.active)?.text, `title = tab on ${url}`);
}
// Permission notices name roles in Thai, never the role codes.
assert.equal(roleNamesTh(['admin', 'lead']), 'ผู้ดูแลระบบ หรือหัวหน้าทีม');
assert.equal(roleNamesTh(['admin']), 'ผู้ดูแลระบบ');
for (const denied of [canMoveWorkflowByRole('member', 'In QA', 'Done'), canMoveWorkflowByRole('member', 'Done', 'In Progress')]) {
  assert.equal(denied.ok, false);
  assert.doesNotMatch(denied.message ?? '', /admin|lead|manager|member/i);
}

const mygitFixture = readFileSync(new URL('../public/fixtures/mygit-commits.json', import.meta.url), 'utf8');
assert.equal(mygitFixture.includes('fileCount'), false);
assert.equal(mygitFixture.includes('filesChanged'), false);
const mygitCommits = mapMyGitCommits(JSON.parse(mygitFixture));
assert.equal(Object.hasOwn(mygitCommits[0] ?? {}, 'fileCount'), false);
const mygit = new ScorecardService();
const beforeReview = scoreTicket(mygit.tickets().find((item) => item.id === 'IMP-ITS-CR')!).review;
assert.equal(beforeReview, 20);
const mygitResult = mygit.applyMyGit(mygitCommits);
const matched = mygitResult.matched.find((item) => item.ticketId === 'IMP-ITS-CR');
assert.ok(matched);
assert.equal(matched.reviewBefore, 20);
assert.equal(matched.reviewAfter, 0);
assert.equal(scoreTicket(mygit.tickets().find((item) => item.id === 'IMP-ITS-CR')!).review, 0);
assert.equal(mygitResult.unmatched.some((item) => item.sha === 'c0ffee01'), true);
assert.equal(scoreTicket(mygit.tickets().find((item) => item.id === REFERENCE_BUG_ID)!).total, 100);
assert.equal(scoreTicket(mygit.tickets().find((item) => item.id === REFERENCE_SPIKE_ID)!).spikeScore, 100);

const drafts = teamsDrafts(SEED_TICKETS, 'dev-alerts', new Set(['deadline', 'overrun']));
const deadline = drafts.find((item) => item.kind === 'deadline');
const overrun = drafts.find((item) => item.kind === 'overrun');
assert.ok(deadline && deadline.ticketId === 'IMP-OPEN' && deadline.text.includes('IMP-OPEN'));
assert.ok(overrun && overrun.ticketId === 'ALERT-BURN' && overrun.text.includes('50%'));
assert.equal(drafts.some((item) => item.text.includes('อันดับ')), false);
assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

const aiPoints = aiTicketPoints(SEED_TICKETS);
assert.equal(aiPoints.some((point) => point.id === REFERENCE_BUG_ID), false);
assert.equal(aiTrackLabel(seeded('RD-NAK-BUG')), null);
assert.ok(aiPoints.some((point) => point.id === REFERENCE_SPIKE_ID));
assert.ok(aiPoints.some((point) => point.label === 'myBOX'));
assert.ok(aiPoints.some((point) => point.label === 'AI Agent'));
const share = researchSpikeShare(SEED_PEOPLE, SEED_TICKETS);
const researchPeople = SEED_PEOPLE.filter((member) => member.track === 'RD');
const spikeMd = researchPeople.reduce((sum, member) => sum + scorePerson(member, SEED_TICKETS).spikeMd, 0);
// Spike MD against the quota of the same weeks (scorePerson plannedMd), not a single week.
const plannedMd = researchPeople.reduce((sum, member) => sum + scorePerson(member, SEED_TICKETS).plannedMd, 0);
near(share.ratio, plannedMd === 0 ? 0 : spikeMd / plannedMd, 'rd spike ratio');
near(share.spikeMd, spikeMd, 'rd spike md');
assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

const openQuota = planNewWork(SEED_PEOPLE, SEED_TICKETS);
const tightQuota = planNewWork(SEED_PEOPLE, SEED_TICKETS, { ...WEEKLY_QUOTA, Junior: 1 });
assert.equal(openQuota.rows.find((row) => row.id === 'natthaphat')?.available, true);
assert.equal(tightQuota.rows.find((row) => row.id === 'natthaphat')?.available, false);
assert.equal(tightQuota.rows.find((row) => row.id === 'paweena')?.available, true);
assert.equal(setViewer('itsara').access, 'member');
assert.equal(canEditAdmin(), false);
assert.equal(setWeeklyQuota('Junior', 1), false);
assert.equal(setPersonLevel('natthaphat', 'Senior'), false);
assert.equal(weeklyQuotas().Junior, 3);
setViewer('paweena');
assert.equal(canEditAdmin(), true);
assert.equal(setWeeklyQuota('Junior', 1), true);
assert.equal(weeklyQuotas().Junior, 1);
setWeeklyQuota('Junior', 3);
assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

const blockedStart = moveWorkflow(seeded('Q-RD-1'), 'In Progress', '2025-11-12');
assert.equal(blockedStart.ok, false);
if (!blockedStart.ok) {
  assert.match(blockedStart.message, /ผู้รับผิดชอบ/);
  assert.doesNotMatch(blockedStart.message, /Story Points/);
  assert.match(blockedStart.message, /วันส่ง/);
}
const blockedReview = moveWorkflow(seeded('RD-OPEN'), 'Code Review', '2025-11-12');
assert.equal(blockedReview.ok, false);
if (!blockedReview.ok) {
  assert.match(blockedReview.message, /ลิงก์ MR/);
}
const openForReview = seeded('RD-OPEN');
assert.ok(!openForReview.mrLink || openForReview.mrLink.trim() === '');
const stillBlocked = moveWorkflow(
  { ...openForReview, workflowStatus: 'In Progress', actualStartOn: '2025-11-10', storyPoints: 2, firstDueOn: '2025-11-14' },
  'Code Review',
  '2025-11-12',
);
assert.equal(stillBlocked.ok, false);
if (!stillBlocked.ok) {
  assert.match(stillBlocked.message, /ลิงก์ MR/);
}
const blockedDone = moveWorkflow(seeded('RD-NAK-BUG'), 'Done', '2025-11-12');
assert.equal(blockedDone.ok, false);
if (!blockedDone.ok) {
  assert.match(blockedDone.message, /สาเหตุของ Bug/);
}
const reviewCopy: Ticket = {
  ...seeded('RD-NAK-CR'),
  workflowStatus: 'Code Review',
  mrLink: 'https://git.local/mr/x',
  storyPoints: 2,
  firstDueOn: '2025-11-01',
  actualStartOn: null,
  devDeliveredOn: null,
};
const bounced = moveWorkflow(reviewCopy, 'In Progress', '2025-11-12');
assert.equal(bounced.ok, true);
if (bounced.ok) {
  assert.equal(bounced.ticket.reopenCount, reviewCopy.reopenCount + 1);
  assert.equal(bounced.ticket.actualStartOn, '2025-11-12');
}
const ready = bounced.ok
  ? moveWorkflow(
      { ...bounced.ticket, workflowStatus: 'Code Review', mrLink: 'https://git.local/mr/x', devDeliveredOn: null },
      'Ready for QA',
      '2025-11-18',
    )
  : bounced;
assert.equal(ready.ok, true);
if (ready.ok) {
  assert.equal(ready.ticket.devDeliveredOn, '2025-11-18');
  assert.equal(ready.ticket.reopenCount, reviewCopy.reopenCount + 1);
}
const locked = editWorkflow(
  { ...seeded('Q-RD-1'), firstDueOn: '2025-11-01', assigneeId: 'chanachai' },
  {
    discipline: 'BE',
    workCategory: 'Feature',
    storyPoints: 5,
    firstDueOn: '2025-12-01',
    mrLink: '',
    pocResult: '',
    bugCause: '',
  },
);
assert.equal(locked.ok, false);
const rdReport = pipelineReport(
  SEED_TICKETS.filter((item) => item.track === 'RD'),
  SEED_PEOPLE,
);
assert.ok(rdReport.velocity.some((row) => row.points > 0));
assert.ok(rdReport.categories.some((row) => row.key === 'R&D-PoC' && row.points > 0));
assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

{
  setViewer('paweena');
  assert.equal(effectiveRole(), 'admin');
  assert.equal(setWorkspaceMode('member'), 'member');
  assert.equal(effectiveRole(), 'member');
  assert.equal(setWorkspaceMode(null), 'admin');
  assert.equal(effectiveRole(), 'admin');
  assert.equal(setPersonAccess('itsara', 'lead'), true);
  assert.equal(setPersonAccess('itsara', 'member'), true);

  const hygiene = buildSyncHygiene(SEED_PEOPLE, SEED_TICKETS);
  const risks = buildDeliveryRisks(SEED_PEOPLE, SEED_TICKETS);
  const bottlenecks = buildBottlenecks(SEED_TICKETS);
  const coaching = buildCoachingInsights(SEED_PEOPLE, SEED_TICKETS);
  const supportRisks = buildDeliveryRisks(SEED_PEOPLE, SEED_TICKETS.map((ticket) => ({ ...ticket, track: 'SUP' as const })));
  assert.ok(supportRisks.length > 0);
  assert.ok(supportRisks.every((row) => row.trackLabel === 'Support'), 'Support tickets are not listed as Implement');
  assert.ok(hygiene.readinessScore >= 0 && hygiene.readinessScore <= 100);
  assert.equal(hygiene.totalTickets, SEED_TICKETS.length);
  assert.ok(hygiene.issues.length >= 1, 'Detects sync hygiene issues in open seed tickets');
  assert.ok(risks.length >= 1, 'Computes delivery risks for open tickets');
  assert.ok(risks[0]!.riskScore >= risks.at(-1)!.riskScore, 'Sorted by riskScore desc');
  assert.ok(bottlenecks.modules.length >= 1);
  assert.ok(bottlenecks.varianceBreakdown.length >= 1);
  assert.equal(coaching.length, SEED_PEOPLE.length);
  assert.ok(coaching.every((c) => c.strengthNote.length >= 1 && c.coachingFocus.length >= 1));
  assert.equal(scoreTicket(seeded(REFERENCE_BUG_ID)).total, 100);
  assert.equal(scoreTicket(seeded(REFERENCE_SPIKE_ID)).spikeScore, 100);

  // Multi-Team & Enterprise v2 Verifications
  // 1. Dynamic Net Weekly Quota adjustment (Spec 2.4: 4.0 * (5 - 1 - 1)/5 = 2.4 MD)
  const netQuota = calculateNetWeeklyQuota(4.0, 1, 1);
  assert.equal(netQuota, 2.4, 'Net weekly quota adjusts for leave and public holiday');

  // 2. Reviewer & QA Credits (Spec 2.3)
  const sampleTicket = seeded(REFERENCE_BUG_ID);
  assert.equal(calculateReviewerCredit(sampleTicket), 0.05);
  assert.equal(calculateQaCredit(sampleTicket), 0.08);

  // 3. Multi-Team Handoff & SLA Report (Screen 21)
  const handoffReport = computeHandoffSlaSummary(SEED_TICKETS, [...SEED_STAGE_LOGS], SEED_PEOPLE);
  assert.ok(handoffReport.kpis.stageWaitMedianDays !== null && handoffReport.kpis.stageWaitMedianDays >= 0);
  assert.ok(handoffReport.stageAging.length >= 1);
  assert.equal(
    handoffReport.blockerMatrix.reduce((sum, row) => sum + row.ticketCount, 0),
    handoffReport.kpis.blockedCount + handoffReport.kpis.reopenedWaitingCount,
  );
  assert.ok(handoffReport.tickets.length > 0);

  // 4. Quality & Defect Leakage Audit (Screen 22)
  const qualityReport = computeQualityAuditSummary(SEED_TICKETS, SEED_PEOPLE);
  assert.ok(qualityReport.kpis.firstTimeRightPct >= 0 && qualityReport.kpis.firstTimeRightPct <= 100);
  assert.ok(qualityReport.dodChecklist.length > 0);

  // 5. 3-Way Time Audit (Screen 23)
  const timeReport = computeThreeWayTimeAudit(SEED_TICKETS, SEED_PEOPLE);
  assert.equal(timeReport.totalTickets, SEED_TICKETS.length);
  assert.ok(timeReport.rows.length === SEED_TICKETS.length);

  // 6. Dispute Impact Simulation (Screen 24)
  const testTicket = SEED_TICKETS[0];
  const sim = simulateDisputeImpact(
    testTicket,
    SEED_PEOPLE.find((p) => p.id === testTicket.assigneeId) ?? SEED_PEOPLE[0],
    SEED_TICKETS,
    'BLK',
  );
  assert.ok(sim.scoreProjected >= sim.scoreBefore);
  assert.ok(sim.personIndexProjected >= sim.personIndexBefore);

  // 7. Pre-flight Readiness Check (Screen 25)
  const preflight = runPreflightChecklist(SEED_PEOPLE, SEED_TICKETS, [...SEED_DISPUTES], [...SEED_LEAVES]);
  assert.equal(preflight.checks.length, 4);
  assert.equal(preflight.previewDiffs.length, SEED_PEOPLE.length);
  assert.ok(preflight.overallReadinessScore >= 50);
  assert.equal(preflight.period, undefined, 'no period → old all-data report');
  assert.equal(preflightShortValue('WARN', 'งวด 2026-12: พบ 172 ใบงานที่ยังไม่ลงเวลา'), '172 รายการ', 'period year is not the count');
  assert.equal(preflightShortValue('WARN', 'งวด 2026-Q4: พบ 9 ใบงานที่ยังไม่ลงเวลา'), '9 รายการ');
  assert.equal(preflightShortValue('WARN', 'มีคำขอทบทวนคะแนนรอพิจารณา 3 รายการ'), '3 รายการ');
  assert.equal(preflightShortValue('PASS', 'งวด 2026-12: ใบงานปิดทั้ง 5 ใบมีเวลาครบ'), 'ผ่าน');

  // 7.1 On-time target setting
  assert.equal(DEFAULT_ON_TIME_TARGET_PCT, 90);
  assert.equal(normalizeOnTimeTargetPct(undefined), 90);
  assert.equal(normalizeOnTimeTargetPct(85), 85);
  assert.equal(normalizeOnTimeTargetPct(84.6), 85);
  assert.equal(normalizeOnTimeTargetPct('95'), 95);
  assert.equal(normalizeOnTimeTargetPct(49), 90, 'below 50 falls back to default');
  assert.equal(normalizeOnTimeTargetPct(101), 90, 'above 100 falls back to default');
  assert.equal(normalizeOnTimeTargetPct(Number.NaN), 90);

  // 7.2 Dispute approval projection = the formula itself, no estimate factor
  {
    const owner = SEED_PEOPLE[0];
    const disputed: Ticket = {
      ...SEED_TICKETS[0],
      id: 'VERIFY-DSP-1',
      assigneeId: owner.id,
      closed: true,
      closedOn: '2026-12-03',
      varianceCode: 'NONE',
      weekOffset: 2,
      reopenCount: 2,
      blocker: true,
      isSplitEffort: false,
      pausedDays: 0,
    };
    const pool = [...SEED_TICKETS, disputed];
    const approved = applyDisputeApproval(disputed, { requestedFlag: 'BLK' });
    assert.equal(approved.varianceCode, 'BLK');
    assert.equal(approved.reopenCount, 0, 'BLK clears reopen count (same as server resolve)');
    assert.equal(approved.blocker, false);
    assert.equal(applyDisputeApproval(disputed, { requestedFlag: 'ENV' }).reopenCount, 2, 'ENV keeps reopen count');
    assert.equal(applyDisputeApproval(disputed, { requestedFlag: 'ENV', requestedReopenOverride: 1 }).reopenCount, 1);

    const proj = projectDisputeApproval(disputed, owner, pool, { requestedFlag: 'BLK' });
    assert.equal(proj.ticketScoreBefore, scoreTicket(disputed).total);
    assert.equal(proj.ticketScoreAfter, scoreTicket(approved).total);
    assert.ok((proj.ticketScoreAfter ?? 0) > (proj.ticketScoreBefore ?? 0), 'exempt flag lifts the ticket score');
    assert.equal(proj.ticketScoreDiff, roundMdShared((proj.ticketScoreAfter ?? 0) - (proj.ticketScoreBefore ?? 0)));
    const idxBefore = roundMdShared(scorePerson(owner, pool).developmentIndex);
    const idxAfter = roundMdShared(
      scorePerson(owner, pool.map((t) => (t.id === disputed.id ? approved : t))).developmentIndex,
    );
    assert.equal(proj.personIndexBefore, idxBefore);
    assert.equal(proj.personIndexAfter, idxAfter);
    assert.equal(proj.personIndexDiff, roundMdShared(idxAfter - idxBefore));
    // Ticket missing from the list is still counted once.
    assert.deepEqual(projectDisputeApproval(disputed, owner, SEED_TICKETS, { requestedFlag: 'BLK' }), proj);
    // Same ticket numbers as the stored simulation the server writes.
    const stored = simulateDisputeImpact(disputed, owner, pool, 'BLK');
    assert.equal(stored.scoreBefore, proj.ticketScoreBefore);
    assert.equal(stored.scoreProjected, proj.ticketScoreAfter);
    // Open ticket: no score yet.
    const openProj = projectDisputeApproval({ ...disputed, closed: false }, owner, pool, { requestedFlag: 'BLK' });
    assert.equal(openProj.ticketScoreBefore, null);
    assert.equal(openProj.ticketScoreDiff, null);
  }

  // 7.3 Pre-flight scoped to a freeze period
  {
    assert.equal(periodTypeOfKey('2026-12'), 'month');
    assert.equal(periodTypeOfKey('2026-Q4'), 'quarter');
    assert.equal(previousPeriodKey('month', '2026-01'), '2025-12');
    assert.equal(previousPeriodKey('quarter', '2026-Q1'), '2025-Q4');
    assert.equal(previousPeriodKey('quarter', '2026-Q4'), '2026-Q3');
    assert.equal(quarterKeyOf('2026-12-14'), '2026-Q4');
    const periodOpts = snapshotPeriodOptions('2026-12-14');
    assert.deepEqual(
      periodOpts.map((o) => o.key),
      ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06', '2026-Q4', '2026-Q3'],
    );
    assert.equal(periodOpts[0].type, 'month', 'current month is the default (first)');
    assert.ok(periodOpts.every((o) => o.type === periodTypeOfKey(o.key)));
    assert.deepEqual(
      snapshotPeriodOptions('2026-02-01').map((o) => o.key).slice(0, 3).concat(snapshotPeriodOptions('2026-02-01').slice(-2).map((o) => o.key)),
      ['2026-02', '2026-01', '2025-12', '2026-Q1', '2025-Q4'],
    );

    const owner = SEED_PEOPLE[0];
    const base: Ticket = { ...SEED_TICKETS[0], assigneeId: owner.id, isSplitEffort: false, actualMd: 1, estimateMd: 1 };
    const dec: Ticket = { ...base, id: 'VERIFY-PF-DEC', closed: true, closedOn: '2026-12-05' };
    const decNoMd: Ticket = { ...base, id: 'VERIFY-PF-DEC-0', closed: true, closedOn: '2026-12-08', actualMd: 0 };
    const nov: Ticket = { ...base, id: 'VERIFY-PF-NOV', closed: true, closedOn: '2026-11-20' };
    const open: Ticket = { ...base, id: 'VERIFY-PF-OPEN', closed: false, closedOn: null, assigneeId: '' };
    const pfTickets = [dec, decNoMd, nov, open];
    const pfDispute = { ...SEED_DISPUTES[0], id: 'VERIFY-PF-D', ticketId: nov.id, status: 'PENDING' as const };

    const decReport = runPreflightChecklist([owner], pfTickets, [pfDispute], [], { period: { type: 'month', key: '2026-12' } });
    assert.equal(decReport.period?.key, '2026-12');
    assert.equal(decReport.period?.previousKey, '2026-11');
    assert.equal(decReport.period?.ticketCount, 2, 'only tickets closed in December');
    assert.equal(decReport.period?.closedWithoutMdCount, 1);
    assert.equal(decReport.checks[0].status, 'PASS', 'open unassigned ticket is outside the frozen set');
    assert.equal(decReport.checks[1].status, 'PASS', 'pending dispute on a November ticket does not block December');
    assert.equal(decReport.checks[2].status, 'WARN');
    assert.notEqual(decReport.readiness, 'blocked');
    const decSnap = buildPeriodSnapshotsShared([owner], pfTickets, 'month', '2026-12')[0];
    assert.equal(decReport.previewDiffs[0].currentIndex, roundMdShared(decSnap.score.developmentIndex), 'preview = what the freeze stores');
    const novSnap = buildPeriodSnapshotsShared([owner], pfTickets, 'month', '2026-11')[0];
    assert.equal(decReport.previewDiffs[0].previousIndex, roundMdShared(novSnap.score.developmentIndex));

    // Gate 1's short value is how many tickets have no assignee, not how many closed in the period.
    const gate1 = runPreflightChecklist([owner], [{ ...dec, assigneeId: '' }, decNoMd], [], [], { period: { type: 'month', key: '2026-12' } }).checks[0]!;
    assert.equal(gate1.status, 'WARN');
    assert.equal(preflightShortValue(gate1.status, gate1.summary), '1 รายการ');
    const novReport = runPreflightChecklist([owner], pfTickets, [pfDispute], [], { period: { type: 'month', key: '2026-11' } });
    assert.equal(novReport.readiness, 'blocked', 'pending dispute on a ticket in the period blocks the freeze');
    assert.equal(novReport.isReadyToFreeze, false);

    const q4Report = runPreflightChecklist([owner], pfTickets, [], [], { period: { type: 'quarter', key: '2026-Q4' } });
    assert.equal(q4Report.period?.ticketCount, 3);
    assert.equal(q4Report.period?.previousKey, '2026-Q3');

    const emptyReport = runPreflightChecklist([owner], pfTickets, [], [], { period: { type: 'month', key: '2026-06' } });
    assert.equal(emptyReport.checks[0].status, 'FAIL', 'nothing closed in the period → cannot freeze');
    assert.equal(emptyReport.readiness, 'blocked');

    const unknownDispute = { ...pfDispute, ticketId: 'NOT-LOADED' };
    const unknownReport = runPreflightChecklist([owner], pfTickets, [unknownDispute], [], { period: { type: 'month', key: '2026-12' } });
    assert.equal(unknownReport.readiness, 'blocked', 'dispute on an unloaded ticket still blocks');
  }

  // 7.4 Person dashboard recent-closed slice
  assert.equal(RECENT_CLOSED_LIMIT, 12);

  // 8. MD Mandate & Auto-Shift Workflow Verifications
  // 8.1 addWorkingDays skips weekends
  assert.equal(addWorkingDays('2026-11-13', 1), '2026-11-16', 'Friday + 1 working day = Monday');
  assert.equal(addWorkingDays('2026-11-13', 2), '2026-11-17', 'Friday + 2 working days = Tuesday');

  // 8.2 Active WIP detection
  const devAssignee = SEED_TICKETS[0].assigneeId;
  const activeWips = detectActiveWipTickets(SEED_TICKETS, devAssignee);
  assert.ok(Array.isArray(activeWips));

  // 8.3 Scoring protection for paused ticket (does not penalize on-time & deducts pausedDays)
  const pausedSample: Ticket = {
    ...SEED_TICKETS[0],
    closed: true,
    weekOffset: 2, // normally would score 0 for week
    isPaused: false,
    pausedDays: 2.0, // compensated by MD mandate
    actualMd: 4.0, // effective actual = 4.0 - 2.0 = 2.0 (matches estimateMd = 2.0)
    estimateMd: 2.0,
    reviewRounds: 1,
    reopenCount: 0,
    blocker: false,
  };
  const pausedScore = scoreTicket(pausedSample);
  assert.equal(pausedScore.week, 40, 'Exempted/paused ticket retains 40 on-time points');
  assert.equal(pausedScore.accuracy, 20, 'Paused days deducted from actual MD protects accuracy 20 points');
  assert.equal(pausedScore.total, 100, 'Full 100 points granted for paused and resumed ticket');

  // 8.4 calculateMdMandateShare
  const mdShare = calculateMdMandateShare([
    ...SEED_TICKETS,
    { ...SEED_TICKETS[0], id: 'MD-999', isMdDirect: true, estimateMd: 3.0, actualMd: 3.0 },
  ]);
  assert.ok(mdShare.mdDirectCount >= 1);
  assert.ok(mdShare.mdDirectMd >= 3.0);
  assert.ok(mdShare.mdDirectSharePct > 0);

  // 9. Tiered Tolerance & Peer Review MD Verifications
  // 9.1 Tiered Tolerance
  // Small ticket (S: 0.5 MD): Ratio 1.8 (within [0.5, 2.0]) gets 20 pts
  const smallTicket: Ticket = {
    ...SEED_TICKETS[0],
    size: 'S',
    estimateMd: 0.5,
    actualMd: 0.9, // ratio = 1.8
    closed: true,
    weekOffset: 0,
    reviewRounds: 1,
    reopenCount: 0,
    blocker: false,
  };
  const smallScore = scoreTicket(smallTicket);
  assert.equal(smallScore.accuracy, 20, 'Small ticket XS/S with 1.8 ratio gets 20 pts due to broader tolerance');

  // Large ticket (L: 2.0 MD): Ratio 1.4 (outside [0.85, 1.3]) gets 10 pts
  const largeTicket: Ticket = {
    ...SEED_TICKETS[0],
    size: 'L',
    estimateMd: 2.0,
    actualMd: 2.8, // ratio = 1.4
    closed: true,
    weekOffset: 0,
    reviewRounds: 1,
    reopenCount: 0,
    blocker: false,
  };
  const largeScore = scoreTicket(largeTicket);
  assert.equal(largeScore.accuracy, 10, 'Large ticket L/XL with 1.4 ratio gets 10 pts due to tighter tolerance');

  // 9.2 Peer Review MD & Net Actual MD calculation
  assert.equal(calculateReviewerCredit(largeTicket, 0.12), 0.24, 'Peer review credit 12% on 2.0 MD is 0.24 MD');
  const netActual = calculateNetActualMd(largeTicket, 6, 0, 6); // 2.8 - (6/6 = 1.0) = 1.8 MD
  assert.equal(netActual, 1.8, 'Net Actual MD deducts blocked hours converted to MD');
}

assignPending
  .then((result) => {
    assert.equal(result.ok, true);
    console.log('verify-scores ok');
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
