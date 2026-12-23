import type { LateOpening } from './late-opening';

export type TrackCode = 'RND' | 'IMP' | 'QA' | 'UXBA' | 'SUP' | 'INFRA';

export type Track = 'Implement' | 'RD' | TrackCode;

export function normalizeTrack(track: Track | string | null | undefined): TrackCode {
  if (!track) return 'IMP';
  if (track === 'Implement' || track === 'IMP') return 'IMP';
  if (track === 'RD' || track === 'RND') return 'RND';
  if (track === 'QA') return 'QA';
  if (track === 'UXBA') return 'UXBA';
  if (track === 'SUP') return 'SUP';
  if (track === 'INFRA') return 'INFRA';
  return 'IMP';
}

export function trackDisplayLabel(track: Track | string | null | undefined): string {
  const code = normalizeTrack(track);
  switch (code) {
    case 'RND':
      return 'R&D (FE / BE / AI)';
    case 'IMP':
      return 'Implement';
    case 'QA':
      return 'QA / Tester';
    case 'UXBA':
      return 'Product / BA / UX';
    case 'SUP':
      return 'Support / Helpdesk';
    case 'INFRA':
      return 'Infra / DevOps / Sec';
  }
}

/** Short track name for badges and table cells. */
export function trackShortLabel(track: Track | string | null | undefined): string {
  switch (normalizeTrack(track)) {
    case 'RND':
      return 'R&D';
    case 'IMP':
      return 'Implement';
    case 'QA':
      return 'QA';
    case 'UXBA':
      return 'UX/BA';
    case 'SUP':
      return 'Support';
    case 'INFRA':
      return 'Infra';
  }
}

export type Level = 'Senior' | 'Mid' | 'Junior' | 'FirstMonth';

export type TicketType =
  | 'Feature'
  | 'CR'
  | 'Bug-Investigate'
  | 'Bug-Fix'
  | 'Spike'
  | 'Ops'
  | 'TechDebt';

export type Size = 'XS' | 'S' | 'M' | 'L' | 'XL';

export type VarianceCode = 'NONE' | 'REQ' | 'BLK' | 'ENV' | 'LEG';

export type WorkloadCategory =
  | 'Bug'
  | 'Customization'
  | 'Enhancement'
  | 'Request'
  | 'Spike'
  | 'TechDebt';

export type AccessRole = 'admin' | 'executive' | 'manager' | 'lead' | 'member';

export interface Department {
  id: string;
  name: string;
}

export interface Team {
  id: string;
  departmentId: string;
  name: string;
  leadId: string | null;
}

export interface Person {
  id: string;
  nickname: string;
  fullName: string;
  role: string;
  level: Level;
  track: Track;
  /** Planned man-days for this scorecard window. Not the weekly quota. */
  plannedMd: number;
  /** Main team. Empty when the person is not placed in a team yet. */
  teamId?: string | null;
  access?: AccessRole;
  /** 'manual' = set by an admin; 'myproject' = follows myProject roles. */
  accessSource?: 'manual' | 'myproject';
  email?: string | null;
  gitlabUsername?: string | null;
  openprojectUserId?: number | null;
  avatarUrl?: string | null;
  department?: string | null;
  /** ฝ่ายย่อยจาก OpenProject customField2 */
  unit?: string | null;
  jobTitle?: string | null;
  active?: boolean;
  /** หัวหน้าสายงานโดยตรง (Reporting Line Manager) */
  managerId?: string | null;
  /** ทีมที่ผู้ใช้นี้ได้รับอนุญาตให้มองเห็น */
  allowedTeams?: string[];
}

/** myProject fields only the ticket drawer shows. Read when a ticket is opened, never stored. */
export interface LiveTicketFields {
  /** แนวทางการแก้ไข (customField217, fallback customField223) */
  solution: string | null;
  /** Test Failed Type labels (multi-select, customField198) */
  testFailTypes: string[];
  /** Test Failed Detail (customField199) */
  testFailDetail: string | null;
  /** Immediate ID reference(s), e.g. "16289/16297" (customField48) */
  immediateId: string | null;
  /** Effect from immediate flag (customField47) */
  effectFromImmediate: boolean | null;
  /** Raw Unit Test label (evidence text) */
  opUnitTest: string | null;
}

export interface Ticket {
  id: string;
  track: Track;
  type: TicketType;
  module: string;
  size: Size;
  estimateMd: number;
  actualMd: number;
  /** 0 = committed week, 1 = slipped one week, 2 or more = slipped further. */
  weekOffset: number;
  reviewRounds: number;
  blocker: boolean;
  reopenCount: number;
  varianceCode: VarianceCode;
  closed: boolean;
  dodPassed: boolean;
  inTimeBox: boolean;
  childTicketsSized: boolean;
  unplanned: boolean;
  /** Empty when the ticket is still in the new-work queue. Uses Programmer CF when mapped, else Assignee. */
  assigneeId: string;
  /** Primary developer from myProject Programmer custom field (e.g. customField42). */
  programmerId?: string;
  /** Current handoff holder from myProject Assignee (_links.assignee), e.g. QA/BA/Lead during review/testing. */
  currentAssigneeId?: string;
  closedOn: string | null;
  /** Working days left in the committed week. Null when that clock is unknown. */
  workingDaysLeft: number | null;
  note: string;
  /** Pipeline column. Missing values are derived from assignee and closed. */
  workflowStatus?: WorkflowStatus;
  discipline?: Discipline | string;
  workCategory?: WorkCategory | string;
  storyPoints?: StoryPoint | null;
  /** First promised delivery date. Locked once set. */
  firstDueOn?: string | null;
  mrLink?: string;
  pocResult?: PocResult | string;
  bugCause?: BugCause | string;
  /** Tester root-cause detail (myProject "Rootcause UAT/PRD (For Tester) Detail", customField219) */
  bugCauseDetail?: string | null;
  /** สาเหตุของปัญหา (myProject customField215, fallback customField222) */
  problemCause?: string | null;
  /** Test Failed count as recorded in myProject (customField127). reopenCount = max(this, activity reopens). */
  testFailedCount?: number | null;
  /** Test Failed+1 (additional cases) from myProject (customField128) */
  testFailedExtraCount?: number | null;
  /** Urgent tickets that interrupted this one (OP-…), from myProject "Effect from immediate" + "Immediate ID". Empty = marked, but no ticket named. Not used in the score. */
  interruptedBy?: string[];
  /** Set only when the typed Receipt or Reply Date is from before the ticket was opened. See late-opening.ts. */
  lateOpening?: LateOpening;
  /** Set by the system when the card enters In Progress. */
  actualStartOn?: string | null;
  /** Set by the system when the card enters Ready for QA. */
  devDeliveredOn?: string | null;
  /** Where the ticket came from. Missing means local / seed / file import. */
  source?: 'local' | 'openproject';
  /** OpenProject work package id when source is openproject. */
  opId?: number | null;
  opProject?: string;
  /** Timestamp (ISO) of the last OpenProject WP update seen during sync (prevents N+1 activity fetch). */
  opUpdatedAt?: string | null;
  /** Logged time as myProject last reported it (ISO duration), so the sync notices time logged without another edit. */
  opSpentTime?: string | null;
  /** Raw OpenProject Type name (e.g. 'DEV-Bugs Fix', 'CS-Service Request', 'PM-Implement') & id */
  opType?: string;
  opTypeId?: number | null;
  /** Raw OpenProject Status name (e.g. 'Work in Progress', '*Testing in Progress') */
  opStatus?: string;
  /** OpenProject Priority title (e.g. Normal, High, Immediate) */
  priority?: string | null;
  /** Check pass CF from myProject when mapped (read-only) */
  opCheckPass?: boolean | null;
  /** Parent ticket ID in the scorecard (e.g. OP-10 or RD-SPIKE) for Gantt hierarchy. */
  parentId?: string | null;
  /** Parent work package ID in OpenProject when source is openproject. */
  opParentId?: number | null;
  title?: string;
  /** ที่มาของ size: cf = ฟิลด์ myProject · lead = Lead ยืนยัน · estimate = จากชั่วโมงประมาณ · none = ยังไม่ระบุขนาด (ดู size-suggest.ts) */
  sizeSource?: 'cf' | 'lead' | 'estimate' | 'none';
  /** ขนาดที่ระบบเสนอจากคำสำคัญ/ตัวอย่างในเกณฑ์ SIZING — ไม่ใช้คิดคะแนนจนกว่า Lead ยืนยัน */
  suggestedSize?: Size | null;
  suggestedSizeVia?: 'keyword' | 'example';
  /** คำสำคัญหรือตัวอย่างที่ตรงกับชื่อใบงาน */
  suggestedSizeMatch?: string;
  /** ที่มาของ estimateMd: op = ชั่วโมงประมาณบน myProject · lead = Lead ยืนยันค่าที่ระบบเสนอ (ซิงก์ไม่ทับจนกว่า myProject จะมีค่า) · none = ยังไม่มี */
  estimateSource?: 'op' | 'lead' | 'none';
  dueOn?: string | null;
  /** Multi-role effort split flag */
  isSplitEffort?: boolean;
  allocations?: TicketAllocation[];
  reviewerId?: string | null;
  qaAssigneeId?: string | null;
  qaEstimatedMd?: number;
  /** First timestamp when moved to Ready for QA (used for fair developer on-time measurement) */
  readyForQaAt?: string | null;
  /** Defects that leaked to Production */
  isBugEscape?: boolean;
  /** Definition of Done evidence checklist */
  dodChecklist?: DodChecklist;
  /** Direct urgent mandate from the Managing Director */
  isMdDirect?: boolean;
  /** Whether this ticket is currently paused */
  isPaused?: boolean;
  /** Reason why the ticket was paused (e.g. 'Paused (By MD Mandate)') */
  pausedReason?: string | null;
  /** Original promised delivery date before auto-shift */
  originalFirstDueOn?: string | null;
  /** Timestamp when the ticket was paused */
  pausedAt?: string | null;
  /** Number of working days paused/compensated */
  pausedDays?: number;
  /** ID of the MD Mandate ticket that triggered this pause */
  pausedByTicketId?: string | null;
  /** Set when the system lifted the pause because the ticket moved past In Progress (YYYY-MM-DD). */
  autoResumedOn?: string | null;
  /** Reviewer IDs and Approved-by IDs from GitLab MR approvals */
  reviewers?: string[];
  approvedBy?: string[];
  /** Total calculated Peer Review MD credit awarded to reviewers (10-15%) */
  peerReviewCreditMd?: number;
  /** OpenProject SLA & Case Dates (customField43, 44, 45, 46, 163, 185) */
  receiptDate?: string | null;
  replyDate?: string | null;
  alertDate?: string | null;
  policyDate?: string | null;
  planDate?: string | null;
  cfDueDate?: string | null;
  /** Flags marking dates that were auto-computed locally via Auto-SLA Policy */
  slaAutoFilled?: {
    receipt?: boolean;
    alert?: boolean;
    policy?: boolean;
    reply?: boolean;
  };
  /** Optional myProject CF: baseline promised date */
  baselineDue?: string | null;
  /** Optional tag e.g. BUG / EXCEPTION from OpenProject CF */
  exceptionTag?: string | null;
  /** Optional R&D work-track label from CF */
  rdWorkTrack?: string | null;
  /** Optional Spike / PoC outcome text from CF */
  spikeOutcome?: string | null;
  /** QA opinion of delivery readiness, 1–5. Human opinion only — never an index input. */
  qaReadinessStars?: number | null;
}

export interface DodChecklist {
  unitTest: boolean;
  mrLinked: boolean;
  stagingVerified: boolean;
}

export interface TicketAllocation {
  id: string;
  ticketId: string;
  userId: string;
  roleTrack: TrackCode;
  subRole?: string;
  estimatedMd: number;
  actualMd: number;
  allocatedDueOn?: string | null;
  completedAt?: string | null;
  individualScore?: number | null;
}

export interface TicketStageLog {
  id: string;
  ticketId: string;
  fromStatus: WorkflowStatus | null;
  toStatus: WorkflowStatus;
  changedBy?: string | null;
  blockingTeam?: TrackCode | null;
  blockerFlag?: VarianceCode | 'NONE';
  enteredAt: string;
  exitedAt?: string | null;
  durationHours?: number | null;
}

export interface TicketDueShift {
  id: string;
  ticketId: string;
  previousFirstDueOn: string;
  newFirstDueOn: string;
  shiftDays: number;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  approvedBy?: string | null;
  approvedAt: string;
  createdAt: string;
}

export interface EmployeeLeave {
  id: string;
  userId: string;
  leaveDate: string;
  /** See leaves.ts LEAVE_TYPES. Stored rows may still say 'ANNUAL' (= VACATION). */
  leaveType: 'VACATION' | 'SICK' | 'PERSONAL' | 'TRAINING' | 'PUBLIC_HOLIDAY' | 'OTHER';
  /** Share of the day off: 1 = full day, 0.5 = half a day. */
  deductMd: number;
  reason?: string;
  /** 'manual' = entered here; otherwise the data source id it was synced from. */
  source?: string;
}

export type DisputeStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface TicketDispute {
  id: string;
  disputeCode: string;
  ticketId: string;
  requesterId: string;
  requestedFlag: VarianceCode;
  requestedReopenOverride?: number;
  reason: string;
  evidenceUrl?: string;
  scoreBefore: number;
  scoreProjected: number;
  status: DisputeStatus;
  reviewerId?: string | null;
  reviewerComment?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  /** Requester's feeling about the calculated score, 1–5. Human opinion only — never an index input. */
  opinionStars?: number | null;
}

export const WORKFLOW_STATUSES = [
  'Backlog',
  'In Progress',
  'Code Review',
  'Ready for QA',
  'In QA',
  'Reopened',
  'Done',
] as const;

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const DISCIPLINES = ['FE', 'BE', 'Full-Stack', 'AI-Data', 'Infra'] as const;

export type Discipline = (typeof DISCIPLINES)[number];

export const WORK_CATEGORIES = ['Feature', 'R&D-PoC', 'Refactor', 'BugInternal', 'BugProduction'] as const;

export type WorkCategory = (typeof WORK_CATEGORIES)[number];

export const STORY_POINTS = [1, 2, 3, 5, 8, 13] as const;

export type StoryPoint = (typeof STORY_POINTS)[number];

export const POC_RESULTS = ['Adopted', 'Alternative Chosen', 'Dropped'] as const;

export type PocResult = (typeof POC_RESULTS)[number];

export const BUG_CAUSES = ['Logic', 'UI', 'API', 'Requirement', 'Environment'] as const;

export type BugCause = (typeof BUG_CAUSES)[number];

export interface ChartPoint {
  x: string;
  y: number;
  text: string;
}
