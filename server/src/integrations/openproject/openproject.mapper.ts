import { MasterMapperRules } from '../../../../shared/domain/master-registry';
import { SIZE_STANDARD_MD } from '../../../../shared/domain/scoring';
import { interruptedByFrom } from '../../../../shared/domain/interrupts';
import { LateOpening, lateOpeningFrom, lateOpeningSentOn } from '../../../../shared/domain/late-opening';
import { isRejectedStatus } from '../../../../shared/domain/ticket-owner';
import { weeksLate } from '../../../../shared/domain/work-calendar';
import { workingDaysBetween } from '../../../../shared/domain/workflow';
import type { RubricDefinition } from '../../../../shared/domain/rubrics';
import {
  SizeSource,
  sizeFromEstimateMd,
  sizingBaseMd,
  suggestSizeFromRubrics,
} from '../../../../shared/domain/size-suggest';
import {
  AutoSlaConfig,
  AutoSlaPriorityTypeRule,
  DEFAULT_AUTO_SLA_CONFIG,
  DEFAULT_AUTO_SLA_DAYS_BY_TYPE,
  DUE_PRIORITY_KEYS,
  DuePriorityKey,
  resolveTicketSlaAndDueDates,
} from '../../../../shared/domain/policy-sla';
import {
  BUG_CAUSES,
  BugCause,
  DISCIPLINES,
  Discipline,
  LiveTicketFields,
  POC_RESULTS,
  PocResult,
  STORY_POINTS,
  Size,
  StoryPoint,
  Ticket,
  TicketType,
  Track,
  VarianceCode,
  WORK_CATEGORIES,
  WORKFLOW_STATUSES,
  WorkCategory,
  WorkflowStatus,
  normalizeTrack,
} from '../../../../shared/domain/models';

/** ค่า track ที่รับใน mapping / CF (รวม alias 6 สาย) */
const ACCEPTED_TRACKS = new Set<string>([
  'Implement',
  'RD',
  'IMP',
  'RND',
  'QA',
  'UXBA',
  'SUP',
  'INFRA',
]);

function isAcceptedTrack(value: string): value is Track {
  return ACCEPTED_TRACKS.has(value);
}

/** แปลงค่า track ที่รับได้ให้เป็นรูปที่ใช้เก็บบน Ticket (ไม่ default เดา IMP) */
export function coerceTrack(value: string | null | undefined): Track | null {
  if (!value?.trim()) {
    return null;
  }
  return asTrack(value);
}

/** Admin-editable mapping from an OpenProject instance to the scorecard model. */
export interface OpenProjectMapping {
  /** Project identifiers to sync. Empty = every active project the token can see. */
  projects: string[];
  /** On initial/full sync (when no prior sync timestamp), only pull WPs updated within N days (default 365, 0 = all). */
  syncUpdatedWithinDays?: number;
  /** OpenProject status name -> pipeline column. Matching ignores case. */
  statusMap: Record<string, WorkflowStatus>;
  /** OpenProject type name -> scorecard type. */
  typeMap: Record<string, TicketType>;
  defaultType: TicketType;
  /** Projects whose name starts with this are the company's own, not a customer's. Empty = none. */
  internalProjectPrefix: string;
  /** Project identifier -> track. */
  projectTrack: Record<string, Track>;
  defaultTrack: Track;
  /** Work package property names like `customField3`. Empty = not used. */
  customFields: {
    size: string;
    track: string;
    type: string;
    variance: string;
    unplanned: string;
    storyPoints: string;
    discipline: string;
    workCategory: string;
    reviewRounds: string;
    blocker: string;
    dodPassed: string;
    /** Unit Test evidence CF (often enum/label e.g. ไม่ได้ทดสอบ) */
    unitTest: string;
    /** Check pass / Check score CF (boolean-ish) */
    checkPass: string;
    inTimeBox: string;
    childTicketsSized: string;
    mrLink: string;
    bugCause: string;
    pocResult: string;
    /** Optional override when dueDate is not the first promised date. */
    firstDueOn: string;
    weekOffset: string;
    baselineDue: string;
    exceptionTag: string;
    rdWorkTrack: string;
    spikeOutcome: string;
    /** Used when the standard estimatedTime is 0. */
    estimatedHours: string;
    /** The larger of this and the logged time counts as the actual hours. */
    actualHours: string;
    /** Test Failed count custom field (used alongside activity reopen detection) */
    testFailedCount: string;
    /** Test Failed+1 additional cases (Integer CF) */
    testFailedExtra: string;
    /** Test Failed Type (multi-select CF) */
    testFailType: string;
    /** Test Failed Detail (text CF) */
    testFailDetail: string;
    /** Tester root-cause detail text (paired with bugCause option CF) */
    bugCauseDetail: string;
    /** สาเหตุของปัญหา — primary + fallback CF (some types use a second pair) */
    problemCause: string;
    problemCauseAlt: string;
    /** แนวทางการแก้ไข — primary + fallback CF */
    solution: string;
    solutionAlt: string;
    /** Immediate ID reference text + Effect-from-immediate flag */
    immediateId: string;
    effectFromImmediate: string;
    /** Primary developer (Programmer User custom field, e.g. customField42) */
    programmer: string;
    /** Case / Policy SLA date fields from myProject */
    receiptDate: string;
    replyDate: string;
    planDate: string;
    cfDueDate: string;
    alertDate: string;
    policyDate: string;
  };
  /** Count Done -> not-Done transitions from activities. One request per changed work package. */
  countReopens: boolean;
  /** Automatic working-day SLA calculation & dueOn priority fallback rules */
  autoSla: AutoSlaConfig;
}

export interface DiscoveredOpCustomField {
  key: string;
  name: string;
  type: string;
  sampleWpType?: string;
  /** ค่า allowedValues / CustomOption จาก schema (ถ้ามี) */
  options?: { id?: number; name: string }[];
}

export const DEFAULT_OPENPROJECT_MAPPING: OpenProjectMapping = {
  projects: [],
  statusMap: {
    New: 'Backlog',
    Open: 'Backlog',
    Scheduled: 'Backlog',
    'To do': 'Backlog',
    'On Hold': 'Backlog',
    'In progress': 'In Progress',
    'Work in Progress': 'In Progress',
    'In development': 'In Progress',
    '*Request more information?': 'In Progress',
    '*Monitor Case/Specified': 'In Progress',
    '*Monitor Case/Specified ': 'In Progress',
    Delayed: 'In Progress',
    Developed: 'Code Review',
    '*Developed': 'Ready for QA',
    'In review': 'Code Review',
    'Code review': 'Code Review',
    'Ready for QA': 'Ready for QA',
    'In testing': 'In QA',
    '*Testing in Progress': 'In QA',
    'In QA': 'In QA',
    Tested: 'In QA',
    '*Tested and Implement': 'Done',
    'Test failed': 'Reopened',
    '*Test Failed and Re-Work': 'Reopened',
    Reopened: 'Reopened',
    Closed: 'Done',
    'Completed/Closed': 'Done',
    Done: 'Done',
    Resolved: 'Done',
    Rejected: 'Done',
    'Rejected/Not Applicable': 'Done',
    Cancelled: 'Done',
    // Deprecated / unused statuses on myprojectplus — keep mapped so sync-audit stays clean
    '*Not Use 1': 'Done',
    '*Not Use 2': 'Done',
    '*Not Use 3': 'Done',
    // Common Thai OpenProject status titles (lookup is case-insensitive).
    ใหม่: 'Backlog',
    'รอดำเนินการ': 'Backlog',
    'กำลังทำ': 'In Progress',
    'กำลังพัฒนา': 'In Progress',
    'รอรีวิว': 'Code Review',
    'ตรวจโค้ด': 'Code Review',
    'พร้อม QA': 'Ready for QA',
    'กำลังทดสอบ': 'In QA',
    'ทดสอบแล้ว': 'In QA',
    'ทดสอบไม่ผ่าน': 'Reopened',
    'เปิดใหม่': 'Reopened',
    ปิด: 'Done',
    'เสร็จสิ้น': 'Done',
    'ปฏิเสธ': 'Done',
  },
  typeMap: {
    Bug: 'Bug-Fix',
    'DEV-Bugs Fix': 'Bug-Fix',
    'SE-Incident': 'Bug-Fix',
    Feature: 'Feature',
    'DEV-Enhancement': 'Feature',
    'DEV-Feature': 'Feature',
    'DEV-Request': 'Feature',
    'PM-Implement': 'Feature',
    'PM-Milestone': 'Feature',
    'SM-Activities': 'Feature',
    'SM-Milestones': 'Feature',
    'AC-Milestones': 'Feature',
    'DEV-Customization': 'CR',
    'DEV-(STD)Customization': 'CR',
    'SE-Changes': 'CR',
    'SE-Request': 'Ops',
    'CS-Service Request': 'Ops',
    'PM-Service Request': 'Ops',
    'Request by Customer': 'Ops',
    'INTERNAL RQ': 'Ops',
    'RD-Wish List': 'Spike',
    'User story': 'Feature',
    Task: 'Feature',
    Epic: 'Feature',
    'Change request': 'CR',
    Spike: 'Spike',
    Research: 'Spike',
    Support: 'Ops',
  },
  defaultType: 'Feature',
  internalProjectPrefix: 'myHR Corporation',
  projectTrack: {},
  defaultTrack: 'Implement',
  customFields: {
    size: '',
    track: '',
    type: '',
    variance: '',
    unplanned: '',
    storyPoints: '',
    discipline: '',
    workCategory: '',
    reviewRounds: '',
    blocker: '',
    dodPassed: '',
    unitTest: 'customField195',
    checkPass: 'customField201',
    inTimeBox: '',
    childTicketsSized: '',
    mrLink: '',
    bugCause: 'customField220',
    pocResult: '',
    firstDueOn: '',
    weekOffset: '',
    baselineDue: '',
    exceptionTag: '',
    rdWorkTrack: '',
    spikeOutcome: '',
    estimatedHours: 'customField190',
    actualHours: 'customField189',
    testFailedCount: 'customField127',
    testFailedExtra: 'customField128',
    testFailType: 'customField198',
    testFailDetail: 'customField199',
    bugCauseDetail: 'customField219',
    problemCause: 'customField215',
    problemCauseAlt: 'customField222',
    solution: 'customField217',
    solutionAlt: 'customField223',
    immediateId: 'customField48',
    effectFromImmediate: 'customField47',
    programmer: 'customField42',
    receiptDate: 'customField43',
    replyDate: 'customField44',
    planDate: 'customField45',
    cfDueDate: 'customField46',
    alertDate: 'customField163',
    policyDate: 'customField185',
  },
  countReopens: true,
  autoSla: {
    enabled: DEFAULT_AUTO_SLA_CONFIG.enabled,
    alertLeadWorkingDays: DEFAULT_AUTO_SLA_CONFIG.alertLeadWorkingDays,
    daysByType: { ...DEFAULT_AUTO_SLA_CONFIG.daysByType },
    duePriorityChain: [...DEFAULT_AUTO_SLA_CONFIG.duePriorityChain],
    priorityTypeRules: [],
  },
};

/** Subset of an OpenProject API v3 WorkPackage resource that we read. */
export interface OpWorkPackage {
  id: number;
  subject?: string;
  lockVersion?: number;
  estimatedTime?: string | null;
  derivedEstimatedTime?: string | null;
  spentTime?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  createdAt?: string;
  updatedAt?: string;
  _links?: Record<string, OpLink | OpLink[] | undefined>;
  _embedded?: { status?: { name?: string; isClosed?: boolean } } & Record<string, unknown>;
  [customField: string]: unknown;
}

export interface OpLink {
  href?: string | null;
  title?: string;
}

export interface OpActivity {
  createdAt?: string;
  comment?: { raw?: string; html?: string } | string | null;
  details?: { raw?: string; format?: string }[];
  _links?: { user?: { title?: string; href?: string } };
}

export interface MapContext {
  mapping: OpenProjectMapping;
  hoursPerMd: number;
  /** OpenProject user id -> person id. */
  personByOpUser: ReadonlyMap<number, string>;
  /** person id -> track (สำหรับ fallback เมื่อ CF/projectTrack ว่าง) */
  personTrackById?: ReadonlyMap<string, Track>;
  /** Hours from time entries per work package id. Falls back to spentTime when absent. */
  spentHours: ReadonlyMap<number, number>;
  /** The ticket already stored, to keep local-only fields and the locked first due date. */
  existing?: Ticket;
  activities?: OpActivity[];
  /** yyyy-mm-dd in Asia/Bangkok. */
  today: string;
  /** Approved shifted first due date from ticket_due_shifts, if any */
  approvedDueShift?: string | null;
  /** Optional Master Registry semantic rules (overlay status/type/fairCutoff/reopen/defaultTrack) */
  masterRules?: MasterMapperRules;
  /** เกณฑ์ SIZING (listRubrics) — ใช้ base_md เทียบชั่วโมงประมาณ และเสนอขนาดจากคำสำคัญ/ตัวอย่าง */
  sizingRubrics?: readonly Pick<RubricDefinition, 'rubric_id' | 'params' | 'is_active' | 'category'>[];
}

export function mergeMappingWithMasterRules(
  mapping: OpenProjectMapping,
  rules?: MasterMapperRules,
): OpenProjectMapping {
  if (!rules) return mapping;
  return {
    ...mapping,
    statusMap: {
      ...mapping.statusMap,
      ...rules.statusStageMap,
    },
    typeMap: {
      ...mapping.typeMap,
      ...rules.typeCategoryMap,
    },
  };
}

/** Fields owned by OpenProject. Everything else on an existing ticket is kept on resync. */
export const OPENPROJECT_OWNED_FIELDS = [
  'track',
  'type',
  'module',
  'size',
  'sizeSource',
  'suggestedSize',
  'suggestedSizeVia',
  'suggestedSizeMatch',
  'estimateMd',
  'estimateSource',
  'actualMd',
  'opSpentTime',
  'weekOffset',
  'closed',
  'closedOn',
  'workingDaysLeft',
  'assigneeId',
  'programmerId',
  'currentAssigneeId',
  'workflowStatus',
  'title',
  'dueOn',
  'opProject',
  'opId',
  'opType',
  'opTypeId',
  'opStatus',
  'priority',
  'opCheckPass',
  'opParentId',
  'parentId',
  'source',
  'storyPoints',
  'discipline',
  'workCategory',
  'actualStartOn',
  'receiptDate',
  'replyDate',
  'alertDate',
  'policyDate',
  'planDate',
  'cfDueDate',
  'slaAutoFilled',
  'baselineDue',
  'exceptionTag',
  'rdWorkTrack',
  'spikeOutcome',
  'bugCauseDetail',
  'problemCause',
  'testFailedCount',
  'testFailedExtraCount',
  'interruptedBy',
  'lateOpening',
] as const;

/** ISO 8601 duration (PT8H, P1DT2H30M, PT0.5H) -> hours. OpenProject uses P1D = 24h. */
export function isoDurationToHours(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }
  const match = /^P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
    value.trim(),
  );
  if (!match) {
    return 0;
  }
  const [, w, d, h, m, s] = match.map((part) => (part === undefined ? 0 : Number(part)));
  return round2((w ?? 0) * 168 + (d ?? 0) * 24 + (h ?? 0) + (m ?? 0) / 60 + (s ?? 0) / 3600);
}

export function idFromHref(href: string | null | undefined): number | null {
  if (!href) {
    return null;
  }
  const match = /\/(\d+)\/?$/.exec(href);
  return match ? Number(match[1]) : null;
}

/** The person a link points to. myProject also assigns tickets to groups, and those have no owner yet. */
export function userIdFromLink(link: OpLink | null | undefined): number | null {
  return link?.href?.includes('/groups/') ? null : idFromHref(link?.href);
}

export function projectIdentifierFromHref(href: string | null | undefined): string {
  if (!href) {
    return '';
  }
  const match = /\/projects\/([^/]+)\/?$/.exec(href);
  return match ? decodeURIComponent(match[1]!) : '';
}

/** ขนาดจากชั่วโมงประมาณ (MD) — เพดานแต่ละขนาดคือ base_md ของเกณฑ์ SIZING (ไม่ส่ง = ค่ามาตรฐาน) */
export function sizeFromEstimate(md: number, rubrics?: MapContext['sizingRubrics']): Size {
  return sizeFromEstimateMd(md, sizingBaseMd(rubrics, SIZE_STANDARD_MD));
}

export function ticketIdFor(opId: number): string {
  return `OP-${opId}`;
}

/** Placeholder assignee for OpenProject users not linked to a person yet. Never matches the queue. */
export function unlinkedAssignee(opUserId: number): string {
  return `op:${opUserId}`;
}

/** Maps any OpenProject type title dynamically into a Scorecard TicketType bucket via mapping + keyword heuristics. */
export function inferTicketTypeFromOpName(typeName: string, mapping: OpenProjectMapping): TicketType {
  const mapped = lookup(mapping.typeMap, typeName);
  if (mapped) return mapped;
  const lower = typeName.trim().toLowerCase();
  if (!lower) return mapping.defaultType;
  if (/investigat|root\s*cause/i.test(lower)) return 'Bug-Investigate';
  if (/bug|defect|incident|hotfix|error|issue/i.test(lower)) return 'Bug-Fix';
  if (/custom|cr\b|change/i.test(lower)) return 'CR';
  if (/spike|poc|wish|research|r&d/i.test(lower)) return 'Spike';
  if (/refactor|debt/i.test(lower)) return 'TechDebt';
  if (/service|support|ops|helpdesk|customer|internal\s*rq/i.test(lower)) return 'Ops';
  return mapping.defaultType;
}

/** Urgent tickets that interrupted this one, from its two myProject fields; undefined when none did. */
export function interruptedByOf(wp: OpWorkPackage, mapping: OpenProjectMapping): string[] | undefined {
  const cf = mapping.customFields;
  return interruptedByFrom(asBool(customValue(wp, cf.effectFromImmediate)), textValue(wp, cf.immediateId), wp.id);
}

type OpenerContext = Pick<MapContext, 'mapping' | 'personByOpUser' | 'personTrackById'>;

/** Who opened the ticket, and whether it is R&D work that R&D opened themselves in one of the company's own projects. */
function openerOf(wp: OpWorkPackage, ctx: OpenerContext, ticket: Pick<Ticket, 'track' | 'lateOpening'>) {
  const user = userIdFromLink(singleLink(wp._links?.['author']));
  const openedById = (user !== null && ctx.personByOpUser.get(user)) || '';
  // A later change of team must not change a score, so the first answer stays.
  const previous = ticket.lateOpening;
  if (openedById && previous?.openedById === openedById) return { openedById, trusted: previous.trusted };
  const prefix = ctx.mapping.internalProjectPrefix.trim();
  const internal = prefix !== '' && linkTitle(wp._links?.['project']).startsWith(prefix);
  const isRd = (track: string | undefined) => normalizeTrack(track) === 'RND';
  return { openedById, trusted: internal && isRd(ticket.track) && isRd(ctx.personTrackById?.get(openedById)) };
}

/** Set when people typed a Receipt or Reply Date from before the ticket was opened (R&D tickets only). */
export function lateOpeningOf(
  wp: OpWorkPackage,
  ctx: OpenerContext,
  ticket: Pick<Ticket, 'track' | 'lateOpening'>,
): LateOpening | undefined {
  const cf = ctx.mapping.customFields;
  return lateOpeningFrom({
    track: ticket.track,
    openedOn: dateOnly(wp.createdAt),
    ...openerOf(wp, ctx, ticket),
    receiptDate: dateOnly(customValue(wp, cf.receiptDate) ?? undefined),
    replyDate: dateOnly(customValue(wp, cf.replyDate) ?? undefined),
    previous: ticket.lateOpening,
  });
}

/** Fields only the ticket drawer shows: read when a ticket is opened, never stored. */
export function liveTicketFields(wp: OpWorkPackage, mapping: OpenProjectMapping): LiveTicketFields {
  const cf = mapping.customFields;
  return {
    solution: textValue(wp, cf.solution) ?? textValue(wp, cf.solutionAlt),
    testFailTypes: customValues(wp, cf.testFailType),
    testFailDetail: textValue(wp, cf.testFailDetail),
    immediateId: textValue(wp, cf.immediateId, 200),
    effectFromImmediate: asBool(customValue(wp, cf.effectFromImmediate)),
    opUnitTest: customValue(wp, cf.unitTest)?.trim() || null,
  };
}

export function mapWorkPackage(wp: OpWorkPackage, ctx: MapContext): Ticket {
  const mapping = mergeMappingWithMasterRules(ctx.mapping, ctx.masterRules);
  const links = wp._links ?? {};
  const statusName = linkTitle(links['status']) || wp._embedded?.status?.name || '';
  const typeName = linkTitle(links['type']);
  const opTypeId = idFromHref(singleLink(links['type'])?.href);
  const priority = linkTitle(links['priority']) || null;
  const projectHref = singleLink(links['project'])?.href;
  const project = projectIdentifierFromHref(projectHref) || String(idFromHref(projectHref) ?? '');
  const projectTitle = linkTitle(links['project']);

  const workflowStatus = lookup(mapping.statusMap, statusName);
  const closedSet = new Set(ctx.masterRules?.closedStatusNames ?? []);
  const closed =
    workflowStatus === 'Done' ||
    wp._embedded?.status?.isClosed === true ||
    closedSet.has(statusName.trim().toLowerCase());

  const cf = mapping.customFields;
  const nativeEstimateHours = isoDurationToHours(wp.estimatedTime ?? wp.derivedEstimatedTime);
  const cfEstimateHours = asNonNegFloat(customValue(wp, cf.estimatedHours));
  const estimateHours = nativeEstimateHours > 0 ? nativeEstimateHours : (cfEstimateHours ?? 0);

  const nativeSpentHours = ctx.spentHours.get(wp.id) ?? isoDurationToHours(wp.spentTime);
  const cfActualHours = asNonNegFloat(customValue(wp, cf.actualHours));
  // Whichever was not filled in completely must not lower the actual effort (decided 25 December 2026).
  const spentHours = Math.max(nativeSpentHours, cfActualHours ?? 0);
  const opEstimateMd = round2(estimateHours / ctx.hoursPerMd);
  // Lead ยืนยัน Estimate ที่ระบบเสนอไว้ → คงไว้จนกว่า myProject จะมีชั่วโมงประมาณของตัวเอง
  const leadEstimateMd =
    opEstimateMd <= 0 && ctx.existing?.estimateSource === 'lead' && (ctx.existing.estimateMd ?? 0) > 0
      ? ctx.existing.estimateMd
      : 0;
  const estimateMd = opEstimateMd > 0 ? opEstimateMd : leadEstimateMd;
  const estimateSource: Ticket['estimateSource'] = opEstimateMd > 0 ? 'op' : leadEstimateMd > 0 ? 'lead' : 'none';
  const actualMd = round2(spentHours / ctx.hoursPerMd);

  const rawAssigneeUser = userIdFromLink(singleLink(links['assignee']));
  const currentAssigneeId =
    rawAssigneeUser === null ? '' : (ctx.personByOpUser.get(rawAssigneeUser) ?? unlinkedAssignee(rawAssigneeUser));
  const programmerUser = cf.programmer ? userIdFromLink(singleLink(links[cf.programmer])) : null;
  const programmerId =
    programmerUser === null ? '' : (ctx.personByOpUser.get(programmerUser) ?? unlinkedAssignee(programmerUser));
  /** Primary dev owner: prefer Programmer CF (e.g. customField42), fallback to Assignee when empty */
  const assigneeId = programmerId || currentAssigneeId;
  const opParentId = idFromHref(singleLink(links['parent'])?.href);
  const parentId = opParentId !== null ? ticketIdFor(opParentId) : null;

  // ขนาด: ฟิลด์ myProject → ขนาดที่ Lead ยืนยันไว้ → ชั่วโมงประมาณ → ยังไม่ระบุ (คง XS ไว้ให้สูตรคะแนนเดิม)
  const cfSize = asSize(customValue(wp, cf.size));
  const leadSize = ctx.existing?.sizeSource === 'lead' ? ctx.existing.size : null;
  const sizeSource: SizeSource = cfSize ? 'cf' : leadSize ? 'lead' : estimateMd > 0 ? 'estimate' : 'none';
  const size: Size =
    cfSize ?? leadSize ?? (estimateMd > 0 ? sizeFromEstimate(estimateMd, ctx.sizingRubrics) : 'XS');
  const assigneeTrack =
    assigneeId && !assigneeId.startsWith('op:')
      ? coerceTrack(ctx.personTrackById?.get(assigneeId) ?? null)
      : null;
  const projectTrack = coerceTrack(mapping.projectTrack[project] ?? null);
  const masterTypeTrack = coerceTrack(
    ctx.masterRules?.defaultTrackByOpType[typeName.trim().toLowerCase()] ?? null,
  );
  const track =
    asTrack(customValue(wp, cf.track)) ??
    projectTrack ??
    assigneeTrack ??
    masterTypeTrack ??
    coerceTrack(ctx.existing?.track) ??
    coerceTrack(mapping.defaultTrack) ??
    'Implement';
  const type = asType(customValue(wp, cf.type)) ?? inferTicketTypeFromOpName(typeName, mapping);
  const variance = asVariance(customValue(wp, cf.variance));
  const unplanned = asBool(customValue(wp, cf.unplanned));
  const storyPoints = asStoryPoint(customValue(wp, cf.storyPoints));
  const discipline = asDisciplineOrRaw(customValue(wp, cf.discipline));
  const workCategory = asWorkCategoryOrRaw(customValue(wp, cf.workCategory));
  const reviewRounds = asNonNegInt(customValue(wp, cf.reviewRounds));
  const blocker = asBool(customValue(wp, cf.blocker));
  const dodPassed = asBool(customValue(wp, cf.dodPassed));
  const opUnitTestRaw = customValue(wp, cf.unitTest)?.trim() || null;
  const opCheckPass = asBool(customValue(wp, cf.checkPass));
  const unitTestFromCf = interpretUnitTestLabel(opUnitTestRaw);
  const inTimeBox = asBool(customValue(wp, cf.inTimeBox));
  const childTicketsSized = asBool(customValue(wp, cf.childTicketsSized));
  const mrLink = customValue(wp, cf.mrLink)?.trim() || null;
  const bugCause = asBugCauseOrRaw(customValue(wp, cf.bugCause));
  const bugCauseDetail = textValue(wp, cf.bugCauseDetail);
  const problemCause = textValue(wp, cf.problemCause) ?? textValue(wp, cf.problemCauseAlt);
  const testFailedExtraCount = asNonNegInt(customValue(wp, cf.testFailedExtra));
  const pocResult = asPocResultOrRaw(customValue(wp, cf.pocResult));
  const weekOffsetCf = asNonNegInt(customValue(wp, cf.weekOffset));
  const baselineDue = dateOnly(customValue(wp, cf.baselineDue) ?? undefined);
  const exceptionTag = customValue(wp, cf.exceptionTag)?.trim() || null;
  const rdWorkTrack = customValue(wp, cf.rdWorkTrack)?.trim() || null;
  const spikeOutcome = customValue(wp, cf.spikeOutcome)?.trim() || null;
  const category = linkTitle(links['category']);

  const rawReceiptDate = dateOnly(customValue(wp, cf.receiptDate) ?? undefined);
  const rawReplyDate = dateOnly(customValue(wp, cf.replyDate) ?? undefined);
  const rawPlanDate = dateOnly(customValue(wp, cf.planDate) ?? undefined);
  const rawCfDueDate = dateOnly(customValue(wp, cf.cfDueDate) ?? undefined);
  const rawAlertDate = dateOnly(customValue(wp, cf.alertDate) ?? undefined);
  const rawPolicyDate = dateOnly(customValue(wp, cf.policyDate) ?? undefined);

  const actualStartOn = dateOnly(wp.startDate ?? undefined) ?? rawReceiptDate;
  // Most syncs do not read the history: the last edit must then not replace a known close date.
  const closedOn = closed
    ? (closedOnFromActivities(ctx.activities, mapping, ctx.masterRules) ??
      (ctx.existing?.closed ? ctx.existing.closedOn : null) ??
      dateOnly(wp.updatedAt))
    : null;

  const known = { track, lateOpening: ctx.existing?.lateOpening };
  const lateOpening = lateOpeningOf(wp, ctx, known);
  const lateSentOn = lateOpeningSentOn({ lateOpening });

  const resolvedSla = resolveTicketSlaAndDueDates({
    wpDueDate: wp.dueDate ?? null,
    receiptDate: rawReceiptDate,
    replyDate: rawReplyDate,
    alertDate: rawAlertDate,
    policyDate: rawPolicyDate,
    planDate: rawPlanDate,
    cfDueDate: rawCfDueDate,
    startDate: actualStartOn,
    createdDate: dateOnly(wp.createdAt),
    openedAfterWork: lateSentOn !== null || openerOf(wp, ctx, known).trusted,
    ticketType: type,
    priority,
    opType: typeName || null,
    workflowStatus: workflowStatus || undefined,
    closed,
    closedOn,
    readyForQaAt: ctx.existing?.readyForQaAt ?? null,
    devDeliveredOn: ctx.existing?.devDeliveredOn ?? null,
    autoSla: mapping.autoSla ?? DEFAULT_AUTO_SLA_CONFIG,
  });

  const dueOn = resolvedSla.resolvedDueOn;
  const firstDueOverride = dateOnly(customValue(wp, cf.firstDueOn) ?? undefined);
  // Logic: หาก tickets.first_due_on มีค่าอยู่แล้ว ห้ามเขียนทับ ยกเว้นมีคำสั่งอนุมัติจากตาราง ticket_due_shifts
  const firstDueOn =
    ctx.approvedDueShift ||
    ctx.existing?.firstDueOn ||
    firstDueOverride ||
    // Locking is final, so a due date taken over from the parent waits for the Policy Date, at the latest until closing.
    (resolvedSla.awaitingPolicyDate && !closed ? null : dueOn);
  const activityReopens =
    ctx.activities && mapping.countReopens
      ? countReopens(ctx.activities, mapping, ctx.masterRules)
      : (ctx.existing?.reopenCount ?? 0);
  const cfTestFailed = asNonNegInt(customValue(wp, cf.testFailedCount));
  const reopenCount = Math.max(activityReopens, cfTestFailed ?? 0);
  const activityReadyForQa = firstReadyForQaFromActivities(ctx.activities, mapping, ctx.masterRules);
  const effectiveReadyForQa = ctx.existing?.readyForQaAt ?? activityReadyForQa ?? undefined;

  const rejected = isRejectedStatus(statusName);
  const hasReviewEvidence = Boolean(
    rawReplyDate ||
      spentHours > 0 ||
      opCheckPass !== null ||
      opUnitTestRaw ||
      (ctx.activities && ctx.activities.length > 0) ||
      ctx.existing?.devDeliveredOn,
  );
  const effectiveVariance: VarianceCode =
    variance ?? (rejected && hasReviewEvidence ? 'REQ' : 'NONE');

  // Fair cutoff: prefer Ready-for-QA / explicit Reply Date over final closedOn so QA queue does not penalize Dev.
  // Work sent before the ticket was opened is measured from the day it was really sent.
  const deliveryAnchor =
    lateSentOn ??
    effectiveReadyForQa ??
    ctx.existing?.devDeliveredOn ??
    rawReplyDate ??
    (closed ? closedOn : null);
  const computedWeekOffset = weeksLate(firstDueOn, deliveryAnchor);

  // ระบบเสนอขนาดจากชื่อใบงาน — เก็บแยก ไม่ทับ size (ขนาดมีผลกับคะแนน ต้องให้ Lead ยืนยัน)
  const suggestion = ctx.sizingRubrics ? suggestSizeFromRubrics(wp.subject, track, ctx.sizingRubrics) : null;

  const base: Ticket = {
    id: ticketIdFor(wp.id),
    track,
    type,
    module: category || projectTitle || project || 'OpenProject',
    size,
    sizeSource,
    suggestedSize: suggestion?.size ?? null,
    ...(suggestion ? { suggestedSizeVia: suggestion.via, suggestedSizeMatch: suggestion.matched } : {}),
    estimateMd,
    estimateSource,
    actualMd,
    weekOffset: weekOffsetCf ?? computedWeekOffset,
    reviewRounds: reviewRounds ?? 0,
    blocker: blocker ?? false,
    reopenCount,
    varianceCode: effectiveVariance,
    closed,
    dodPassed: dodPassed ?? (closed && dodPassedOnClose(wp, mapping)),
    inTimeBox: inTimeBox ?? false,
    childTicketsSized: childTicketsSized ?? false,
    unplanned: unplanned ?? false,
    assigneeId,
    programmerId: programmerId || undefined,
    currentAssigneeId: currentAssigneeId || undefined,
    closedOn,
    workingDaysLeft: closed ? null : workingDaysBetween(ctx.today, dueOn),
    note: '',
    source: 'openproject',
    opId: wp.id,
    opProject: project,
    opSpentTime: wp.spentTime ?? null,
    opUpdatedAt: (wp.updatedAt ?? '').trim() || ctx.existing?.opUpdatedAt || null,
    opType: typeName || undefined,
    opTypeId,
    opStatus: statusName || undefined,
    priority,
    opCheckPass,
    opParentId,
    parentId,
    title: wp.subject ?? '',
    dueOn,
    firstDueOn,
    actualStartOn,
    readyForQaAt: effectiveReadyForQa,
    devDeliveredOn: ctx.existing?.devDeliveredOn ?? rawReplyDate ?? activityReadyForQa ?? undefined,
    receiptDate: resolvedSla.receiptDate,
    replyDate: resolvedSla.replyDate,
    alertDate: resolvedSla.alertDate,
    policyDate: resolvedSla.policyDate,
    planDate: resolvedSla.planDate,
    cfDueDate: resolvedSla.cfDueDate,
    slaAutoFilled: resolvedSla.slaAutoFilled,
    storyPoints: storyPoints ?? undefined,
    discipline: discipline ?? undefined,
    workCategory: workCategory ?? undefined,
    mrLink: mrLink ?? undefined,
    bugCause: bugCause ?? undefined,
    bugCauseDetail,
    problemCause,
    testFailedCount: cfTestFailed,
    testFailedExtraCount,
    interruptedBy: interruptedByOf(wp, mapping),
    lateOpening,
    pocResult: pocResult ?? undefined,
    baselineDue: baselineDue ?? undefined,
    exceptionTag: exceptionTag ?? undefined,
    rdWorkTrack: rdWorkTrack ?? undefined,
    spikeOutcome: spikeOutcome ?? undefined,
  };
  if (workflowStatus) {
    base.workflowStatus = workflowStatus;
  }
  const unitTestEvidence = unitTestFromCf ?? opCheckPass;
  if (unitTestEvidence !== null || opUnitTestRaw || opCheckPass !== null) {
    base.dodChecklist = {
      unitTest: unitTestEvidence ?? ctx.existing?.dodChecklist?.unitTest ?? false,
      mrLinked: ctx.existing?.dodChecklist?.mrLinked ?? Boolean(mrLink),
      stagingVerified: ctx.existing?.dodChecklist?.stagingVerified ?? false,
    };
  }

  if (!ctx.existing) {
    return base;
  }
  // Keep fields edited in the scorecard unless a mapped custom field supplies a value.
  const merged: Ticket = { ...ctx.existing };
  const target = merged as unknown as Record<string, unknown>;
  const source = base as unknown as Record<string, unknown>;
  for (const field of OPENPROJECT_OWNED_FIELDS) {
    target[field] = source[field];
  }
  if (!workflowStatus) {
    delete merged.workflowStatus;
  }
  merged.firstDueOn = firstDueOn;
  merged.opUpdatedAt = base.opUpdatedAt ?? null;
  if (!merged.readyForQaAt && activityReadyForQa) {
    merged.readyForQaAt = activityReadyForQa;
  }
  if (!merged.devDeliveredOn && (rawReplyDate || activityReadyForQa)) {
    merged.devDeliveredOn = rawReplyDate ?? activityReadyForQa ?? undefined;
  }
  merged.reopenCount = reopenCount;
  if (variance) {
    merged.varianceCode = variance;
  } else if (rejected && hasReviewEvidence && merged.varianceCode === 'NONE') {
    merged.varianceCode = 'REQ';
  }
  if (unplanned !== null) {
    merged.unplanned = unplanned;
  }
  if (reviewRounds !== null) {
    merged.reviewRounds = reviewRounds;
  }
  if (blocker !== null) {
    merged.blocker = blocker;
  }
  if (dodPassed !== null) {
    merged.dodPassed = dodPassed;
  } else if (closed && dodPassedOnClose(wp, mapping)) {
    merged.dodPassed = true;
  }
  if (inTimeBox !== null) {
    merged.inTimeBox = inTimeBox;
  }
  if (childTicketsSized !== null) {
    merged.childTicketsSized = childTicketsSized;
  }
  if (mrLink) {
    merged.mrLink = mrLink;
  }
  if (bugCause) {
    merged.bugCause = bugCause;
  }
  if (pocResult) {
    merged.pocResult = pocResult;
  }
  if (baselineDue) {
    merged.baselineDue = baselineDue;
  }
  if (exceptionTag) {
    merged.exceptionTag = exceptionTag;
  }
  if (rdWorkTrack) {
    merged.rdWorkTrack = rdWorkTrack;
  }
  if (spikeOutcome) {
    merged.spikeOutcome = spikeOutcome;
  }
  if (priority) {
    merged.priority = priority;
  }
  if (opCheckPass !== null) {
    merged.opCheckPass = opCheckPass;
  }
  if (base.dodChecklist) {
    merged.dodChecklist = {
      unitTest: base.dodChecklist.unitTest,
      mrLinked: base.dodChecklist.mrLinked || Boolean(merged.mrLink),
      stagingVerified:
        base.dodChecklist.stagingVerified || Boolean(merged.dodChecklist?.stagingVerified),
    };
  }
  if (weekOffsetCf !== null) {
    merged.weekOffset = weekOffsetCf;
  }
  return merged;
}

/** Parses "Status changed from X to Y" lines (plain or markdown) in activity details. */
export function statusChanges(activities: readonly OpActivity[]): { at: string; from: string; to: string }[] {
  const changes: { at: string; from: string; to: string }[] = [];
  for (const activity of activities) {
    for (const detail of activity.details ?? []) {
      // Preserve literal leading `*` on myProject statuses (*Developed, *Tested and Implement, etc.)
      // while stripping paired Markdown wrappers (**...**, __...__, `...`).
      const raw = (detail.raw ?? '')
        .replace(/\\\*/g, '*')
        .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
        .replace(/__([\s\S]+?)__/g, '$1')
        .replace(/`([^`]+)`/g, '$1');
      const match = /Status changed from (.+?) to (.+?)\s*$/i.exec(raw);
      if (match) {
        changes.push({ at: activity.createdAt ?? '', from: match[1]!.trim(), to: match[2]!.trim() });
        continue;
      }
      const set = /Status set to (.+?)\s*$/i.exec(raw);
      if (set) {
        changes.push({ at: activity.createdAt ?? '', from: '', to: set[1]!.trim() });
      }
    }
  }
  return changes;
}

export function countReopens(
  activities: readonly OpActivity[],
  mapping: OpenProjectMapping,
  masterRules?: MasterMapperRules,
): number {
  const reopenSet = new Set(masterRules?.reopenTriggerStatusNames ?? []);
  return statusChanges(activities).filter((change) => {
    const reopenedFromDone =
      isDone(change.from, mapping, masterRules) && !isDone(change.to, mapping, masterRules);
    const toLower = change.to.trim().toLowerCase();
    const fromLower = change.from.trim().toLowerCase();
    const toIsReopen =
      (reopenSet.size > 0 && reopenSet.has(toLower)) ||
      lookup(mapping.statusMap, change.to) === 'Reopened';
    const fromIsReopen =
      (reopenSet.size > 0 && reopenSet.has(fromLower)) ||
      lookup(mapping.statusMap, change.from) === 'Reopened';
    const failedIntoReopen = toIsReopen && !fromIsReopen;
    return reopenedFromDone || failedIntoReopen;
  }).length;
}

export function firstReadyForQaFromActivities(
  activities: readonly OpActivity[] | undefined,
  mapping: OpenProjectMapping,
  masterRules?: MasterMapperRules,
): string | null {
  if (!activities) {
    return null;
  }
  const fairCutoffSet = new Set(masterRules?.fairCutoffStatusNames ?? []);
  const hit = statusChanges(activities).find((change) => {
    if (!change.at) return false;
    if (fairCutoffSet.size > 0 && fairCutoffSet.has(change.to.trim().toLowerCase())) {
      return true;
    }
    return lookup(mapping.statusMap, change.to) === 'Ready for QA';
  });
  return hit ? dateOnly(hit.at) : null;
}

export function closedOnFromActivities(
  activities: readonly OpActivity[] | undefined,
  mapping: OpenProjectMapping,
  masterRules?: MasterMapperRules,
): string | null {
  if (!activities) {
    return null;
  }
  const closes = statusChanges(activities).filter(
    (change) => isDone(change.to, mapping, masterRules) && change.at,
  );
  const last = closes[closes.length - 1];
  return last ? dateOnly(last.at) : null;
}

function isDone(status: string, mapping: OpenProjectMapping, masterRules?: MasterMapperRules): boolean {
  const closedSet = new Set(masterRules?.closedStatusNames ?? []);
  if (closedSet.size > 0 && closedSet.has(status.trim().toLowerCase())) {
    return true;
  }
  return lookup(mapping.statusMap, status) === 'Done';
}

export { workingDaysBetween };

function dateOnly(iso: string | undefined): string | null {
  if (!iso) {
    return null;
  }
  const t = Date.parse(iso);
  if (Number.isNaN(t)) {
    return null;
  }
  // Business dates are Bangkok time.
  return new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
}

function singleLink(link: OpLink | OpLink[] | undefined): OpLink | undefined {
  return Array.isArray(link) ? link[0] : link;
}

function linkTitle(link: OpLink | OpLink[] | undefined): string {
  return singleLink(link)?.title?.trim() ?? '';
}

function lookup<T>(map: Record<string, T>, key: string): T | undefined {
  if (!key) {
    return undefined;
  }
  if (key in map) {
    return map[key];
  }
  const lower = key.toLowerCase();
  const hit = Object.keys(map).find((candidate) => candidate.toLowerCase() === lower);
  return hit === undefined ? undefined : map[hit];
}

/** Reads a custom field from the property (text/number/bool) or the link title (list/user types). */
export function customValue(wp: OpWorkPackage, field: string): string | null {
  if (!field) {
    return null;
  }
  const direct = wp[field];
  if (typeof direct === 'string' || typeof direct === 'number' || typeof direct === 'boolean') {
    return String(direct);
  }
  if (direct && typeof direct === 'object' && 'raw' in direct && typeof (direct as { raw: unknown }).raw === 'string') {
    return (direct as { raw: string }).raw;
  }
  const link = wp._links?.[field];
  if (Array.isArray(link)) {
    const titles = link.map((item) => item?.title?.trim() ?? '').filter(Boolean);
    return titles.length > 0 ? titles.join(', ') : null;
  }
  const title = linkTitle(link);
  return title || null;
}

/** Trimmed free-text custom field (long text uses `raw`), capped to keep the ticket JSON small. */
function textValue(wp: OpWorkPackage, field: string, max = 4000): string | null {
  const v = customValue(wp, field)?.trim();
  return v ? v.slice(0, max) : null;
}

/** Multi-select custom field (`[]CustomOption`) -> option titles. Single values become a one-item list. */
export function customValues(wp: OpWorkPackage, field: string): string[] {
  if (!field) {
    return [];
  }
  const link = wp._links?.[field];
  if (Array.isArray(link)) {
    return link.map((item) => item?.title?.trim() ?? '').filter(Boolean);
  }
  const single = customValue(wp, field)?.trim();
  return single ? [single] : [];
}

function asSize(value: string | null): Size | null {
  const upper = value?.trim().toUpperCase();
  return upper && ['XS', 'S', 'M', 'L', 'XL'].includes(upper) ? (upper as Size) : null;
}

function asTrack(value: string | null): Track | null {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }
  if (isAcceptedTrack(raw)) {
    if (raw === 'IMP') return 'Implement';
    if (raw === 'RND') return 'RD';
    return raw;
  }
  const v = raw.toLowerCase();
  if (v === 'rd' || v === 'r&d' || v === 'rnd' || v === 'research' || v.includes('r&d') || v.includes('research')) {
    return 'RD';
  }
  if (v === 'implement' || v === 'implementation' || v === 'imp' || v.includes('implement')) {
    return 'Implement';
  }
  if (v === 'qa' || v.includes('quality') || v.includes('tester') || v.includes('ทดสอบ')) {
    return 'QA';
  }
  if (v === 'uxba' || v === 'ba' || v === 'ux' || v.includes('product') || v.includes('business analyst')) {
    return 'UXBA';
  }
  if (v === 'sup' || v.includes('support') || v.includes('helpdesk') || v.includes('บริการ')) {
    return 'SUP';
  }
  if (v === 'infra' || v.includes('devops') || v.includes('infra') || v.includes('security') || v.includes('secops')) {
    return 'INFRA';
  }
  return null;
}

const TYPES: readonly TicketType[] = ['Feature', 'CR', 'Bug-Investigate', 'Bug-Fix', 'Spike', 'Ops', 'TechDebt'];

function asType(value: string | null): TicketType | null {
  const v = value?.trim().toLowerCase();
  return TYPES.find((type) => type.toLowerCase() === v) ?? null;
}

function asVariance(value: string | null): VarianceCode | null {
  const upper = value?.trim().toUpperCase();
  return upper && ['NONE', 'REQ', 'BLK', 'ENV', 'LEG'].includes(upper) ? (upper as VarianceCode) : null;
}

function asBool(value: string | null): boolean | null {
  const v = value?.trim().toLowerCase();
  if (!v) {
    return null;
  }
  if (['true', 'yes', '1', 'ใช่'].includes(v)) {
    return true;
  }
  if (['false', 'no', '0', 'ไม่'].includes(v)) {
    return false;
  }
  return null;
}

/**
 * Whether a closed ticket passed its DoD: what the DoD field says, else yes unless the unit test is
 * recorded as not passed. "Check pass" is left out: it is a tick box hardly anyone uses, so one that
 * is not ticked says nothing about the work.
 */
export function dodPassedOnClose(wp: OpWorkPackage, mapping: OpenProjectMapping): boolean {
  const cf = mapping.customFields;
  return asBool(customValue(wp, cf.dodPassed)) ?? interpretUnitTestLabel(customValue(wp, cf.unitTest)) !== false;
}

/** Interpret myProject Unit Test CF labels into pass/fail when possible. */
export function interpretUnitTestLabel(value: string | null | undefined): boolean | null {
  const v = value?.trim().toLowerCase();
  if (!v) return null;
  if (
    v.includes('ไม่ได้') ||
    v.includes('not tested') ||
    v.includes('fail') ||
    v.includes('ไม่ผ่าน') ||
    ['false', 'no', '0', 'ไม่'].includes(v)
  ) {
    return false;
  }
  if (
    v.includes('ผ่าน') ||
    v.includes('tested') ||
    v.includes('passed') ||
    v.includes('done') ||
    ['true', 'yes', '1', 'ใช่'].includes(v)
  ) {
    return true;
  }
  return null;
}

function asNonNegFloat(value: string | null): number | null {
  if (value == null || value === '') {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    return null;
  }
  return n;
}

function asNonNegInt(value: string | null): number | null {
  if (value == null || value === '') {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    return null;
  }
  return Math.round(n);
}

function asStoryPoint(value: string | null): StoryPoint | null {
  const n = asNonNegInt(value);
  return n !== null && (STORY_POINTS as readonly number[]).includes(n) ? (n as StoryPoint) : null;
}

function asDisciplineOrRaw(value: string | null): Discipline | string | null {
  const v = value?.trim();
  if (!v) {
    return null;
  }
  const hit = (DISCIPLINES as readonly string[]).find((d) => d.toLowerCase() === v.toLowerCase());
  return (hit as Discipline | undefined) ?? v.slice(0, 80);
}

function asWorkCategoryOrRaw(value: string | null): WorkCategory | string | null {
  const v = value?.trim();
  if (!v) {
    return null;
  }
  const hit = (WORK_CATEGORIES as readonly string[]).find((c) => c.toLowerCase() === v.toLowerCase());
  return (hit as WorkCategory | undefined) ?? v.slice(0, 80);
}

function asBugCauseOrRaw(value: string | null): BugCause | string | null {
  const v = value?.trim();
  if (!v) {
    return null;
  }
  const hit = (BUG_CAUSES as readonly string[]).find((c) => c.toLowerCase() === v.toLowerCase());
  return (hit as BugCause | undefined) ?? v.slice(0, 120);
}

function asPocResultOrRaw(value: string | null): PocResult | string | null {
  const v = value?.trim();
  if (!v) {
    return null;
  }
  const lower = v.toLowerCase();
  if (lower === 'alternative' || lower === 'alternative chosen') {
    return 'Alternative Chosen';
  }
  const hit = (POC_RESULTS as readonly string[]).find((c) => c.toLowerCase() === lower);
  return (hit as PocResult | undefined) ?? v.slice(0, 80);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isWorkflowStatus(value: string): value is WorkflowStatus {
  return (WORKFLOW_STATUSES as readonly string[]).includes(value);
}

/** Validates an admin-submitted mapping. Returns the errors, empty when valid. */
export function validateMapping(input: unknown): { mapping: OpenProjectMapping | null; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { mapping: null, errors: ['mapping must be an object'] };
  }
  const raw = input as Partial<OpenProjectMapping>;
  const rawAuto = (raw as { autoSla?: Partial<AutoSlaConfig> }).autoSla;
  const validChain: DuePriorityKey[] = Array.isArray(rawAuto?.duePriorityChain)
    ? rawAuto!.duePriorityChain.filter((k): k is DuePriorityKey =>
        (DUE_PRIORITY_KEYS as readonly string[]).includes(String(k)),
      )
    : [];
  const mergedDaysByType: Record<TicketType, number> = { ...DEFAULT_AUTO_SLA_DAYS_BY_TYPE };
  if (rawAuto?.daysByType && typeof rawAuto.daysByType === 'object') {
    for (const t of TYPES) {
      const n = Number((rawAuto.daysByType as Record<string, unknown>)[t]);
      if (Number.isFinite(n) && n >= 0 && n <= 90) {
        mergedDaysByType[t] = Math.round(n);
      }
    }
  }
  const leadRaw = Number(rawAuto?.alertLeadWorkingDays);
  const dedupRules = new Map<string, AutoSlaPriorityTypeRule>();
  if (Array.isArray(rawAuto?.priorityTypeRules)) {
    for (const item of rawAuto.priorityTypeRules) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Partial<AutoSlaPriorityTypeRule>;
      const priority = typeof r.priority === 'string' ? r.priority.trim().slice(0, 80) : '';
      if (!priority) continue;
      const opTypeRaw = typeof r.opType === 'string' ? r.opType.trim().slice(0, 120) : '';
      const opType = opTypeRaw || '*';
      const pDays = Number(r.policyWorkingDays);
      const aDays = Number(r.alertLeadWorkingDays);
      const policyWorkingDays = Number.isFinite(pDays) ? Math.max(0, Math.min(90, Math.round(pDays))) : 5;
      const alertLeadWorkingDays = Number.isFinite(aDays) ? Math.max(0, Math.min(30, Math.round(aDays))) : 1;
      const dedupKey = `${priority.toLowerCase()}||${opType.toLowerCase()}`;
      dedupRules.set(dedupKey, {
        priority,
        opType,
        policyWorkingDays,
        alertLeadWorkingDays,
      });
    }
  }
  const mergedAutoSla: AutoSlaConfig = {
    enabled: typeof rawAuto?.enabled === 'boolean' ? rawAuto.enabled : DEFAULT_AUTO_SLA_CONFIG.enabled,
    alertLeadWorkingDays: Number.isFinite(leadRaw) && leadRaw >= 0 && leadRaw <= 30 ? Math.round(leadRaw) : DEFAULT_AUTO_SLA_CONFIG.alertLeadWorkingDays,
    daysByType: mergedDaysByType,
    duePriorityChain: validChain.length > 0 ? Array.from(new Set(validChain)) : [...DEFAULT_AUTO_SLA_CONFIG.duePriorityChain],
    priorityTypeRules: Array.from(dedupRules.values()),
  };

  const merged: OpenProjectMapping = {
    ...DEFAULT_OPENPROJECT_MAPPING,
    ...raw,
    customFields: { ...DEFAULT_OPENPROJECT_MAPPING.customFields, ...(raw.customFields ?? {}) },
    autoSla: mergedAutoSla,
  };
  if (!Array.isArray(merged.projects) || merged.projects.some((p) => typeof p !== 'string')) {
    errors.push('projects must be a list of identifiers');
  }
  for (const [name, status] of Object.entries(merged.statusMap ?? {})) {
    if (!isWorkflowStatus(String(status))) {
      errors.push(`statusMap["${name}"] = "${status}" is not one of ${WORKFLOW_STATUSES.join(', ')}`);
    }
  }
  for (const [name, type] of Object.entries(merged.typeMap ?? {})) {
    if (!TYPES.includes(type)) {
      errors.push(`typeMap["${name}"] = "${type}" is not one of ${TYPES.join(', ')}`);
    }
  }
  if (typeof merged.internalProjectPrefix !== 'string') {
    errors.push('internalProjectPrefix must be text');
  }
  if (!TYPES.includes(merged.defaultType)) {
    errors.push('defaultType is invalid');
  }
  const normalizedProjectTrack: [string, Track][] = [];
  for (const [project, track] of Object.entries(merged.projectTrack ?? {})) {
    const coerced = coerceTrack(String(track));
    if (!coerced) {
      errors.push(
        `projectTrack["${project}"] must be one of Implement|RD|QA|UXBA|SUP|INFRA (or IMP|RND)`,
      );
    } else {
      normalizedProjectTrack.push([project, coerced]);
    }
  }
  merged.projectTrack = Object.fromEntries(normalizedProjectTrack);
  const coercedDefault = coerceTrack(String(merged.defaultTrack));
  if (!coercedDefault) {
    errors.push('defaultTrack must be one of Implement|RD|QA|UXBA|SUP|INFRA (or IMP|RND)');
  } else {
    merged.defaultTrack = coercedDefault;
  }
  for (const [key, value] of Object.entries(merged.customFields)) {
    if (typeof value !== 'string' || (value !== '' && !/^customField\d+$/.test(value))) {
      errors.push(`customFields.${key} must be empty or like customField12`);
    }
  }
  return { mapping: errors.length === 0 ? merged : null, errors };
}

/**
 * Automatically suggests customField mappings by matching discovered OpenProject schema field names.
 */
export function autoMatchCustomFieldsFromSchema(
  fields: readonly DiscoveredOpCustomField[],
): Partial<OpenProjectMapping['customFields']> {
  const out: Partial<OpenProjectMapping['customFields']> = {};

  const findField = (
    predicates: ((name: string, type: string) => boolean)[],
  ): string | undefined => {
    for (const pred of predicates) {
      const hit = fields.find((f) => pred(f.name.trim().toLowerCase(), f.type.trim().toLowerCase()));
      if (hit) return hit.key;
    }
    return undefined;
  };

  const receipt = findField([
    (n, t) => t === 'date' && (n === 'receipt date' || n === 'reciept date' || n.includes('receipt') || n.includes('reciept') || n.includes('วันรับเรื่อง')),
  ]);
  if (receipt) out.receiptDate = receipt;

  const reply = findField([
    (n, t) => t === 'date' && (n === 'reply date' || n.includes('reply') || n.includes('วันตอบกลับ')),
  ]);
  if (reply) out.replyDate = reply;

  const alert = findField([
    (n, t) => t === 'date' && (n === 'alert' || n === 'alert date' || n.startsWith('alert') || n.includes('วันเตือน')),
  ]);
  if (alert) out.alertDate = alert;

  const policy = findField([
    (n, t) => t === 'date' && (n === 'policy date' || n.includes('policy') || n.includes('วันครบกำหนดตามนโยบาย')),
  ]);
  if (policy) out.policyDate = policy;

  const plan = findField([
    (n, t) => t === 'date' && (n === 'plan date' || n === 'planned date' || n.includes('วันตามแผน')),
  ]);
  if (plan) out.planDate = plan;

  const cfDue = findField([
    (n, t) => t === 'date' && (n === 'due date' || n === 'finish date'),
  ]);
  if (cfDue) out.cfDueDate = cfDue;

  const mr = findField([
    (n) => n.includes('mr link') || n.includes('merge request') || n === 'mr url',
  ]);
  if (mr) out.mrLink = mr;

  const bugCause = findField([
    (n, t) =>
      t.includes('customoption') &&
      (n.includes('rootcause') || n.includes('bug cause') || n === 'bug type') &&
      !n.includes('detail'),
    (n) => n.includes('rootcause') || n.includes('bug cause') || n === 'bug type',
  ]);
  if (bugCause) out.bugCause = bugCause;

  const estimatedHours = findField([
    (n) =>
      n === 'estimated man-hours' ||
      n.includes('estimated man-hour') ||
      n.includes('est man-hour') ||
      n === 'estimated hours',
  ]);
  if (estimatedHours) out.estimatedHours = estimatedHours;

  const actualHours = findField([
    (n) =>
      n === 'actual man-hours' ||
      n.includes('actual man-hour') ||
      n.includes('spent man-hour') ||
      n === 'actual hours',
  ]);
  if (actualHours) out.actualHours = actualHours;

  const testFailedCount = findField([
    (n, t) =>
      (t === 'integer' || t === 'float' || !t) &&
      (n === 'test failed' || (n.includes('test failed') && !n.includes('+1') && !n.includes('type') && !n.includes('detail'))),
  ]);
  if (testFailedCount) out.testFailedCount = testFailedCount;

  const testFailedExtra = findField([(n) => n.includes('test failed') && n.includes('+1')]);
  if (testFailedExtra) out.testFailedExtra = testFailedExtra;

  const testFailType = findField([(n) => n.includes('test failed') && n.includes('type')]);
  if (testFailType) out.testFailType = testFailType;

  const testFailDetail = findField([(n) => n.includes('test failed') && n.includes('detail')]);
  if (testFailDetail) out.testFailDetail = testFailDetail;

  const bugCauseDetail = findField([(n) => n.includes('rootcause') && n.includes('detail')]);
  if (bugCauseDetail) out.bugCauseDetail = bugCauseDetail;

  const problemCause = findField([(n) => n === 'สาเหตุของปัญหา', (n) => n === 'สาเหตุ']);
  if (problemCause) out.problemCause = problemCause;

  const solution = findField([
    (n) => n === 'แนวทางการแก้ไข',
    (n) => n.includes('แนวทางการแก้ไข') || n.includes('การแก้ไข'),
  ]);
  if (solution) out.solution = solution;

  const immediateId = findField([(n) => n === 'immediate id']);
  if (immediateId) out.immediateId = immediateId;

  const effectFromImmediate = findField([(n) => n === 'effect from immediate']);
  if (effectFromImmediate) out.effectFromImmediate = effectFromImmediate;

  const size = findField([
    (n) => n === 'size' || n === 't-shirt' || n.includes('ticket size') || n.includes('ขนาด') || n === 'story size',
  ]);
  if (size) out.size = size;

  const track = findField([
    (n) =>
      n === 'track' ||
      n === 'discipline track' ||
      n.includes('สายงาน') ||
      n === 'work track' ||
      (n.includes('track') && !n.includes('rd work')),
  ]);
  if (track) out.track = track;

  const unplanned = findField([
    (n) => n === 'unplanned' || n.includes('unplanned') || n.includes('ไม่ได้วางแผน') || n.includes('นอกแผน'),
  ]);
  if (unplanned) out.unplanned = unplanned;

  const storyPoints = findField([
    (n) => n === 'story points' || n === 'story point' || n.includes('story points') || n === 'sp',
  ]);
  if (storyPoints) out.storyPoints = storyPoints;

  const discipline = findField([
    (n) => n === 'discipline' || n.includes('discipline') || n.includes('ทักษะ') || n === 'skill',
  ]);
  if (discipline) out.discipline = discipline;

  const workCategory = findField([
    (n) => n === 'work category' || n.includes('work category') || n.includes('หมวดงาน') || n === 'category type',
  ]);
  if (workCategory) out.workCategory = workCategory;

  const reviewRounds = findField([
    (n) => n.includes('review round') || n === 'review rounds' || n.includes('รอบรีวิว'),
  ]);
  if (reviewRounds) out.reviewRounds = reviewRounds;

  const dodPassed = findField([
    (n) => n.includes('dod') || n.includes('definition of done') || n.includes('ผ่าน dod'),
  ]);
  if (dodPassed) out.dodPassed = dodPassed;

  const unitTest = findField([
    (n) =>
      n === 'unit test' ||
      n.includes('unit test') ||
      n.includes('unittest') ||
      n.includes('ทดสอบยูนิต') ||
      n === 'unit testing',
  ]);
  if (unitTest) out.unitTest = unitTest;

  const checkPass = findField([
    (n) =>
      n === 'check pass' ||
      n.includes('check pass') ||
      n === 'check score' ||
      n.includes('check score') ||
      n.includes('ตรวจผ่าน') ||
      n.includes('คะแนนตรวจ'),
  ]);
  if (checkPass) out.checkPass = checkPass;

  const pocResult = findField([
    (n) => n.includes('poc result') || n.includes('spike result') || n.includes('ผล poc') || n === 'outcome',
  ]);
  if (pocResult) out.pocResult = pocResult;

  const variance = findField([
    (n) => n === 'variance' || n.includes('variance') || n.includes('สาเหตุคลาดเคลื่อน'),
  ]);
  if (variance) out.variance = variance;

  const baselineDue = findField([
    (n, t) => t === 'date' && (n.includes('baseline') || n.includes('เส้นฐาน') || n === 'baseline due'),
  ]);
  if (baselineDue) out.baselineDue = baselineDue;

  const exceptionTag = findField([
    (n) => n.includes('exception') || n.includes('ข้อยกเว้น') || n === 'exception tag',
  ]);
  if (exceptionTag) out.exceptionTag = exceptionTag;

  const rdWorkTrack = findField([
    (n) => n.includes('rd work') || n.includes('r&d work') || n === 'rd track' || n.includes('แนวงาน rd'),
  ]);
  if (rdWorkTrack) out.rdWorkTrack = rdWorkTrack;

  const spikeOutcome = findField([
    (n) => n.includes('spike outcome') || n.includes('spike result') || n.includes('ผล spike'),
  ]);
  if (spikeOutcome) out.spikeOutcome = spikeOutcome;

  const programmer = findField([
    (n, t) =>
      t === 'user' &&
      (n === 'programmer' || n.includes('programmer') || n === 'developer' || n.includes('ผู้พัฒนา')),
    (n) => n === 'programmer' || n.includes('programmer'),
  ]);
  if (programmer) out.programmer = programmer;

  return out;
}
