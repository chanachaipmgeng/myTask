import { Ticket, TicketType, WorkflowStatus } from './models';
import { HolidaySet, isWorkingDay, publicHolidays } from './work-calendar';

export const DUE_PRIORITY_KEYS = ['dueDate', 'cfDueDate', 'policyDate', 'planDate'] as const;
export type DuePriorityKey = (typeof DUE_PRIORITY_KEYS)[number];

export const DEFAULT_PRIORITY_ORDER = ['Immediate', 'High', 'Normal', 'Low'] as const;

export interface AutoSlaPriorityTypeRule {
  /** OpenProject Priority name (case-insensitive, e.g. 'Immediate' | 'High' | 'Normal' | 'Low') */
  priority: string;
  /** OpenProject Type name (e.g. 'DEV-Bugs Fix') or '*' for all types under this Priority */
  opType: string;
  /** Working days added to Receipt Date to compute Policy Date (0..90) */
  policyWorkingDays: number;
  /** Working days before Policy Date to compute Alert Date (Policy - alertLeadWorkingDays, 0..30) */
  alertLeadWorkingDays: number;
}

export interface TicketSlaAutoFlags {
  receipt?: boolean;
  alert?: boolean;
  policy?: boolean;
  reply?: boolean;
}

export interface AutoSlaConfig {
  enabled: boolean;
  /** Number of working days before Policy Date to set Alert Date when empty */
  alertLeadWorkingDays: number;
  /** Working days added to Receipt Date per TicketType when Policy Date is empty */
  daysByType: Record<TicketType, number>;
  /** Priority order for resolving Ticket.dueOn / initial firstDueOn */
  duePriorityChain: DuePriorityKey[];
  /** Optional Priority -> OpenProject Type overrides for Policy & Alert Date */
  priorityTypeRules?: AutoSlaPriorityTypeRule[];
}

export const DEFAULT_AUTO_SLA_DAYS_BY_TYPE: Record<TicketType, number> = {
  'Bug-Investigate': 2,
  'Bug-Fix': 3,
  Ops: 2,
  Spike: 3,
  Feature: 5,
  CR: 5,
  TechDebt: 5,
};

export const DEFAULT_AUTO_SLA_CONFIG: AutoSlaConfig = {
  enabled: true,
  alertLeadWorkingDays: 1,
  daysByType: { ...DEFAULT_AUTO_SLA_DAYS_BY_TYPE },
  duePriorityChain: ['dueDate', 'cfDueDate', 'policyDate', 'planDate'],
  priorityTypeRules: [],
};

/** Finds the most specific Priority + OpenProject Type Auto-SLA rule (exact match before wildcard '*'). */
export function matchPriorityTypeSlaRule(
  cfg: AutoSlaConfig,
  priority?: string | null,
  opType?: string | null,
): AutoSlaPriorityTypeRule | null {
  const p = (priority ?? '').trim().toLowerCase();
  const rules = cfg.priorityTypeRules;
  if (!p || !rules?.length) return null;
  const t = (opType ?? '').trim().toLowerCase();
  if (t) {
    const exact = rules.find(
      (r) =>
        r.priority.trim().toLowerCase() === p &&
        r.opType.trim() !== '*' &&
        r.opType.trim().toLowerCase() === t,
    );
    if (exact) return exact;
  }
  const wildcard = rules.find(
    (r) => r.priority.trim().toLowerCase() === p && r.opType.trim() === '*',
  );
  return wildcard ?? null;
}

export type PolicySlaState =
  | 'none'
  | 'on-track'
  | 'alert-due'
  | 'breached'
  | 'replied-on-time'
  | 'replied-late';

export interface PolicySlaEvaluation {
  state: PolicySlaState;
  label: string;
  shortLabel: string;
  tone: 'secondary' | 'teal' | 'warning' | 'danger' | 'success';
}

export function normalizeIsoDateOnly(raw: string | Date | null | undefined): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  }
  const trimmed = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
}

/** Shifts an ISO YYYY-MM-DD date by delta working days, skipping weekends and company holidays. */
export function shiftWorkingDays(
  isoDate: string,
  deltaWorkingDays: number,
  holidays: HolidaySet = publicHolidays(),
): string {
  const clean = isoDate.slice(0, 10);
  const startMs = Date.parse(`${clean}T00:00:00Z`);
  if (Number.isNaN(startMs)) return clean;

  const cur = new Date(startMs);
  // delta === 0 on a day off (weekend or holiday): snap forward to the next working day
  if (deltaWorkingDays === 0) {
    for (let guard = 0; guard < 60 && !isWorkingDay(cur.toISOString().slice(0, 10), holidays); guard++) {
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return cur.toISOString().slice(0, 10);
  }

  const step = deltaWorkingDays > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(deltaWorkingDays));
  while (remaining > 0) {
    cur.setUTCDate(cur.getUTCDate() + step);
    if (isWorkingDay(cur.toISOString().slice(0, 10), holidays)) {
      remaining -= 1;
    }
  }
  return cur.toISOString().slice(0, 10);
}

export interface ResolveSlaDatesInput {
  wpDueDate?: string | null;
  receiptDate?: string | null;
  replyDate?: string | null;
  alertDate?: string | null;
  policyDate?: string | null;
  planDate?: string | null;
  cfDueDate?: string | null;
  startDate?: string | null;
  createdDate?: string | null;
  /** The work may be older than the ticket, so a Policy Date from before the opening day is a promise too. */
  openedAfterWork?: boolean;
  ticketType: TicketType;
  priority?: string | null;
  opType?: string | null;
  workflowStatus?: WorkflowStatus;
  closed: boolean;
  closedOn?: string | null;
  readyForQaAt?: string | null;
  devDeliveredOn?: string | null;
  autoSla?: AutoSlaConfig | null;
}

export interface ResolvedSlaDatesResult {
  receiptDate: string | null;
  replyDate: string | null;
  alertDate: string | null;
  policyDate: string | null;
  planDate: string | null;
  cfDueDate: string | null;
  slaAutoFilled?: TicketSlaAutoFlags;
  resolvedDueOn: string | null;
  /** The due date is from before the ticket was opened and nobody has filled in a Policy Date: not a promise yet. */
  awaitingPolicyDate: boolean;
}

export function resolveTicketSlaAndDueDates(input: ResolveSlaDatesInput): ResolvedSlaDatesResult {
  const cfg = input.autoSla ?? DEFAULT_AUTO_SLA_CONFIG;
  let receiptDate = normalizeIsoDateOnly(input.receiptDate);
  let replyDate = normalizeIsoDateOnly(input.replyDate);
  let alertDate = normalizeIsoDateOnly(input.alertDate);
  let policyDate = normalizeIsoDateOnly(input.policyDate);
  const planDate = normalizeIsoDateOnly(input.planDate);
  const cfDueDate = normalizeIsoDateOnly(input.cfDueDate);
  const wpDueDate = normalizeIsoDateOnly(input.wpDueDate);

  const flags: TicketSlaAutoFlags = {};

  if (cfg.enabled) {
    const matchedRule = matchPriorityTypeSlaRule(cfg, input.priority, input.opType);

    if (!receiptDate) {
      const fallbackStart = normalizeIsoDateOnly(input.startDate) ?? normalizeIsoDateOnly(input.createdDate);
      if (fallbackStart) {
        receiptDate = fallbackStart;
        flags.receipt = true;
      }
    }

    if (!policyDate && receiptDate) {
      const addDays = matchedRule
        ? matchedRule.policyWorkingDays
        : (cfg.daysByType?.[input.ticketType] ?? DEFAULT_AUTO_SLA_DAYS_BY_TYPE[input.ticketType] ?? 5);
      policyDate = shiftWorkingDays(receiptDate, Math.max(0, addDays));
      flags.policy = true;
    }

    if (!alertDate && policyDate) {
      const lead = Math.max(
        0,
        matchedRule ? matchedRule.alertLeadWorkingDays : (cfg.alertLeadWorkingDays ?? 1),
      );
      alertDate = shiftWorkingDays(policyDate, -lead);
      flags.alert = true;
    }

    if (!replyDate) {
      const delivered =
        normalizeIsoDateOnly(input.readyForQaAt) ??
        normalizeIsoDateOnly(input.devDeliveredOn) ??
        (input.closed ? normalizeIsoDateOnly(input.closedOn) : null);
      if (delivered) {
        replyDate = delivered;
        flags.reply = true;
      }
    }
  }

  const chain = cfg.duePriorityChain?.length ? cfg.duePriorityChain : DEFAULT_AUTO_SLA_CONFIG.duePriorityChain;
  const candidateMap: Record<DuePriorityKey, string | null> = {
    dueDate: wpDueDate,
    cfDueDate,
    policyDate,
    planDate,
  };

  let resolvedDueOn: string | null = null;
  for (const key of chain) {
    const val = candidateMap[key];
    if (val) {
      resolvedDueOn = val;
      break;
    }
  }

  // A sub-ticket takes over its parent's due date, often long past. The Policy Date people fill in is the promise.
  const openedOn = normalizeIsoDateOnly(input.createdDate);
  const dueBeforeOpened =
    resolvedDueOn !== null && resolvedDueOn === wpDueDate && openedOn !== null && resolvedDueOn < openedOn;
  const typedPolicyDate = flags.policy ? null : policyDate;
  if (dueBeforeOpened && typedPolicyDate && (typedPolicyDate >= openedOn || input.openedAfterWork)) {
    resolvedDueOn = typedPolicyDate;
  }

  const hasAuto = Boolean(flags.receipt || flags.alert || flags.policy || flags.reply);
  return {
    receiptDate,
    replyDate,
    alertDate,
    policyDate,
    planDate,
    cfDueDate,
    slaAutoFilled: hasAuto ? flags : undefined,
    resolvedDueOn,
    awaitingPolicyDate: dueBeforeOpened && !typedPolicyDate,
  };
}

export function evaluatePolicySla(
  ticket: Pick<
    Ticket,
    | 'policyDate'
    | 'alertDate'
    | 'replyDate'
    | 'dueOn'
    | 'closed'
    | 'closedOn'
    | 'readyForQaAt'
    | 'devDeliveredOn'
  >,
  todayIso: string,
): PolicySlaEvaluation {
  const today = todayIso.slice(0, 10);
  const policy = normalizeIsoDateOnly(ticket.policyDate);
  const alert = normalizeIsoDateOnly(ticket.alertDate);
  const reply =
    normalizeIsoDateOnly(ticket.replyDate) ??
    normalizeIsoDateOnly(ticket.readyForQaAt) ??
    normalizeIsoDateOnly(ticket.devDeliveredOn) ??
    (ticket.closed ? normalizeIsoDateOnly(ticket.closedOn) : null);

  if (!policy && !alert) {
    return { state: 'none', label: '—', shortLabel: '—', tone: 'secondary' };
  }

  if (reply) {
    if (!policy || reply <= policy) {
      // Answered in time says nothing about delivery: an open ticket past its due date must not read as fine.
      const due = normalizeIsoDateOnly(ticket.dueOn);
      if (!ticket.closed && due && due < today) {
        return {
          state: 'replied-on-time',
          label: `ตอบทัน Policy แต่งานยังเปิดและเลยกำหนดส่ง (${due})`,
          shortLabel: 'ตอบทัน · เลยกำหนด',
          tone: 'warning',
        };
      }
      return {
        state: 'replied-on-time',
        label: 'ตอบทัน Policy',
        shortLabel: 'ตอบทัน Policy',
        tone: 'success',
      };
    }
    return {
      state: 'replied-late',
      label: 'ตอบช้ากว่า Policy',
      shortLabel: 'ช้ากว่า SLA',
      tone: 'warning',
    };
  }

  if (ticket.closed) {
    return {
      state: 'replied-on-time',
      label: 'ปิดงานแล้ว',
      shortLabel: 'ปิดแล้ว',
      tone: 'success',
    };
  }

  if (policy && today > policy) {
    return {
      state: 'breached',
      label: `เกิน Policy (${policy})`,
      shortLabel: 'เกิน Policy',
      tone: 'danger',
    };
  }

  if ((alert && today >= alert) || (policy && today === policy)) {
    return {
      state: 'alert-due',
      label: `ถึงวันเตือน SLA (${policy ?? alert})`,
      shortLabel: 'เตือน Alert SLA',
      tone: 'warning',
    };
  }

  return {
    state: 'on-track',
    label: `ตามเกณฑ์ (${policy ?? alert})`,
    shortLabel: 'ตามเกณฑ์ SLA',
    tone: 'teal',
  };
}
