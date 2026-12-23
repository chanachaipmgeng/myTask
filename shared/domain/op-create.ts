import type { AutoSlaConfig } from './policy-sla';
import { DEFAULT_AUTO_SLA_CONFIG, resolveTicketSlaAndDueDates } from './policy-sla';
import type { TicketType } from './models';

/**
 * Creating a myProject (OpenProject) work package from Scorecard.
 * The required custom fields differ per type, so they come from the live create form
 * (`POST /projects/:id/work_packages/form`) instead of a fixed list.
 */

export type OpCreateFieldKind = 'text' | 'int' | 'float' | 'bool' | 'date' | 'option' | 'options';

/** A required custom field of the chosen type that the core form does not already cover. */
export interface OpCreateExtraField {
  cfKey: string;
  name: string;
  kind: OpCreateFieldKind;
  required: boolean;
  options?: { id: number; label: string }[];
  /** Default from the myProject form payload (option ids for option kinds). */
  defaultValue: OpCreateFieldValue;
}

export type OpCreateFieldValue = string | number | boolean | number[] | null;

export interface OpCreateSlaContext {
  ticketType: TicketType;
  opType: string | null;
  autoSla: AutoSlaConfig | null;
}

export interface OpCreateFormResponse {
  ok: boolean;
  message?: string;
  /** OPENPROJECT_WRITEBACK: without it only the dry run is available. */
  writeback: boolean;
  /** member: assignee is always the member themself */
  assigneeLocked: boolean;
  types: { id: number; name: string }[];
  priorities: { id: number; name: string }[];
  defaultPriorityId: number | null;
  /** Which core inputs exist on this type */
  supports: {
    programmer: boolean;
    receiptDate: boolean;
    alertDate: boolean;
    policyDate: boolean;
    estimatedTime: boolean;
    startDate: boolean;
    dueDate: boolean;
  };
  extraFields: OpCreateExtraField[];
  slaContext: OpCreateSlaContext | null;
}

export interface OpCreateTicketRequest {
  projectId: string | number;
  typeId: number;
  subject: string;
  description?: string;
  priorityId?: number | null;
  assigneePersonId?: string | null;
  programmerPersonId?: string | null;
  estimateMd?: number | null;
  startDate?: string | null;
  dueDate?: string | null;
  receiptDate?: string | null;
  alertDate?: string | null;
  policyDate?: string | null;
  /** Required custom fields by cfKey; options take custom option ids. */
  extraFields?: Record<string, OpCreateFieldValue>;
  /** Only validate with the myProject form; nothing is created. */
  dryRun?: boolean;
}

export interface OpCreateTicketResponse {
  ok: boolean;
  dryRun?: boolean;
  writebackDisabled?: boolean;
  message?: string;
  errors?: string[];
  ticketId?: string;
  opId?: number;
  subject?: string;
  /** Dates that were filled automatically (Auto-SLA) */
  autoFilled?: string[];
}

/** Maps an OpenProject schema type to a form input kind (null when Scorecard cannot edit it). */
export function opCreateFieldKind(schemaType: string | undefined): OpCreateFieldKind | null {
  switch (schemaType) {
    case 'String':
    case 'Text':
    case 'Formattable':
      return 'text';
    case 'Integer':
      return 'int';
    case 'Float':
      return 'float';
    case 'Boolean':
      return 'bool';
    case 'Date':
      return 'date';
    case 'CustomOption':
      return 'option';
    case '[]CustomOption':
      return 'options';
    default:
      return null;
  }
}

/** Auto-SLA dates for a new ticket. Receipt defaults to the start date (or today). */
export function autoCreateSlaDates(
  ctx: OpCreateSlaContext,
  input: { priority: string | null; receiptDate?: string | null; startDate?: string | null; today: string },
): { receiptDate: string | null; policyDate: string | null; alertDate: string | null; dueDate: string | null } {
  const res = resolveTicketSlaAndDueDates({
    receiptDate: input.receiptDate ?? null,
    startDate: input.startDate ?? input.today,
    createdDate: input.today,
    ticketType: ctx.ticketType,
    priority: input.priority,
    opType: ctx.opType,
    closed: false,
    autoSla: { ...(ctx.autoSla ?? DEFAULT_AUTO_SLA_CONFIG), enabled: true },
  });
  return {
    receiptDate: res.receiptDate,
    policyDate: res.policyDate,
    alertDate: res.alertDate,
    dueDate: res.resolvedDueOn,
  };
}

/**
 * New automatic dates for the create form after its type or priority changed.
 * Replaces a date only while it is empty or still the value filled in automatically before.
 */
export function mergeAutoDates<K extends string>(
  current: Record<K, string>,
  previousAuto: Partial<Record<K, string>>,
  next: Partial<Record<K, string | null>>,
): Record<K, string> {
  const merged = { ...current };
  for (const key of Object.keys(next) as K[]) {
    const value = next[key];
    if (value && (!merged[key] || merged[key] === previousAuto[key])) merged[key] = value;
  }
  return merged;
}
