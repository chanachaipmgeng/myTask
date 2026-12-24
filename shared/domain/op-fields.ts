import type { OpCreateExtraField, OpCreateFieldValue } from './op-create';
import {
  DEFAULT_AUTO_SLA_CONFIG,
  resolveTicketSlaAndDueDates,
  type ResolveSlaDatesInput,
} from './policy-sla';

/**
 * myProject (OpenProject) fields that Scorecard users may edit and write back: built-in work-package
 * properties (subject, description, priority, estimate, type) and mapped custom fields.
 * Shared by the API (PATCH builder) and the Ticket 360° drawer editor.
 */

/**
 * 'link' = one value from a myProject list (priority, type, or a project member for assignee / Programmer); 'hours' = Duration sent as PT{n}H;
 * 'markdown' = long Formattable text (description) sent as { raw }.
 */
export type OpEditableFieldKind = 'text' | 'int' | 'float' | 'bool' | 'date' | 'options' | 'link' | 'hours' | 'markdown';

export type OpEditableFieldGroup = 'core' | 'cause' | 'test' | 'sla' | 'effort';

export type OpEditableFieldKey =
  | 'subject'
  | 'description'
  | 'priority'
  | 'startDate'
  | 'dueDate'
  | 'estimatedHours'
  | 'opType'
  | 'assignee'
  | 'programmer'
  | 'problemCause'
  | 'solution'
  | 'bugCause'
  | 'bugCauseDetail'
  | 'immediateId'
  | 'effectFromImmediate'
  | 'testFailedCount'
  | 'testFailedExtraCount'
  | 'testFailTypes'
  | 'testFailDetail'
  | 'unitTest'
  | 'receiptDate'
  | 'replyDate'
  | 'alertDate'
  | 'policyDate'
  | 'actualHours';

export interface OpEditableFieldDef {
  key: OpEditableFieldKey;
  label: string;
  kind: OpEditableFieldKind;
  group: OpEditableFieldGroup;
  /** Keys of OpenProjectMapping.customFields, tried in order (primary, then fallback). Empty for core fields. */
  mappingKeys: readonly string[];
  /** Built-in work-package property instead of a custom field (schema / PATCH key). */
  coreProp?: 'subject' | 'description' | 'priority' | 'startDate' | 'dueDate' | 'estimatedTime' | 'type' | 'assignee';
  /**
   * A myProject user (assignee, Programmer CF): the choices are the project's members, fetched from the
   * form schema's allowedValues link (not embedded in the form like priority / type).
   */
  principal?: boolean;
  /** Changes scoring inputs (size, type category): only admin / manager / lead may edit it. */
  restricted?: boolean;
}

export const OP_EDITABLE_FIELDS: readonly OpEditableFieldDef[] = [
  { key: 'subject', label: 'หัวข้อใบงาน', kind: 'text', group: 'core', mappingKeys: [], coreProp: 'subject' },
  { key: 'description', label: 'รายละเอียด', kind: 'markdown', group: 'core', mappingKeys: [], coreProp: 'description' },
  { key: 'priority', label: 'Priority', kind: 'link', group: 'core', mappingKeys: [], coreProp: 'priority' },
  // The first due date the score uses (firstDueOn) stays as promised: only an approved shift moves it.
  { key: 'startDate', label: 'วันเริ่ม (Start date)', kind: 'date', group: 'core', mappingKeys: [], coreProp: 'startDate', restricted: true },
  { key: 'dueDate', label: 'วันส่ง (Due date)', kind: 'date', group: 'core', mappingKeys: [], coreProp: 'dueDate', restricted: true },
  { key: 'estimatedHours', label: 'Estimate (ชม.)', kind: 'hours', group: 'core', mappingKeys: [], coreProp: 'estimatedTime', restricted: true },
  { key: 'opType', label: 'ประเภทใบงาน', kind: 'link', group: 'core', mappingKeys: [], coreProp: 'type', restricted: true },
  // Who the work is scored for: Programmer when set, otherwise Assignee (see openproject.mapper).
  // Assignee is open to everyone on the ticket, as on myProject: it moves on with the ticket.
  { key: 'programmer', label: 'Programmer (ผู้พัฒนา)', kind: 'link', group: 'core', mappingKeys: ['programmer'], restricted: true, principal: true },
  { key: 'assignee', label: 'ผู้รับผิดชอบ (Assignee)', kind: 'link', group: 'core', mappingKeys: [], coreProp: 'assignee', principal: true },
  { key: 'problemCause', label: 'สาเหตุของปัญหา', kind: 'text', group: 'cause', mappingKeys: ['problemCause', 'problemCauseAlt'] },
  { key: 'solution', label: 'แนวทางแก้ไข', kind: 'text', group: 'cause', mappingKeys: ['solution', 'solutionAlt'] },
  { key: 'bugCause', label: 'Root cause (Tester)', kind: 'options', group: 'cause', mappingKeys: ['bugCause'] },
  { key: 'bugCauseDetail', label: 'Root cause detail (Tester)', kind: 'text', group: 'cause', mappingKeys: ['bugCauseDetail'] },
  { key: 'immediateId', label: 'เลขใบงานด่วนที่แทรก (Immediate ID)', kind: 'text', group: 'cause', mappingKeys: ['immediateId'] },
  { key: 'effectFromImmediate', label: 'ถูกงานด่วนแทรก (Effect from immediate)', kind: 'bool', group: 'cause', mappingKeys: ['effectFromImmediate'] },
  { key: 'testFailedCount', label: 'Test Failed', kind: 'int', group: 'test', mappingKeys: ['testFailedCount'] },
  { key: 'testFailedExtraCount', label: 'Test Failed+1 (เคสเพิ่มเติม)', kind: 'int', group: 'test', mappingKeys: ['testFailedExtra'] },
  { key: 'testFailTypes', label: 'Test Failed Type', kind: 'options', group: 'test', mappingKeys: ['testFailType'] },
  { key: 'testFailDetail', label: 'Test Failed Detail', kind: 'text', group: 'test', mappingKeys: ['testFailDetail'] },
  { key: 'unitTest', label: 'Unit Test', kind: 'options', group: 'test', mappingKeys: ['unitTest'] },
  { key: 'receiptDate', label: 'Receipt Date', kind: 'date', group: 'sla', mappingKeys: ['receiptDate'] },
  { key: 'replyDate', label: 'Reply Date', kind: 'date', group: 'sla', mappingKeys: ['replyDate'] },
  { key: 'alertDate', label: 'Alert Date', kind: 'date', group: 'sla', mappingKeys: ['alertDate'] },
  { key: 'policyDate', label: 'Policy Date', kind: 'date', group: 'sla', mappingKeys: ['policyDate'] },
  { key: 'actualHours', label: 'Actual Man-hours (ชม.)', kind: 'float', group: 'effort', mappingKeys: ['actualHours'] },
];

export const OP_EDITABLE_GROUP_LABELS: Record<OpEditableFieldGroup, string> = {
  core: 'ข้อมูลหลัก',
  cause: 'สาเหตุ & การแก้ไข',
  test: 'ผลทดสอบ',
  sla: 'วันที่ Policy & SLA',
  effort: 'เวลาทำงาน',
};

export type OpEditableFieldValue = string | number | boolean | number[] | null;

export interface OpEditableFieldView {
  key: OpEditableFieldKey;
  label: string;
  kind: OpEditableFieldKind;
  group: OpEditableFieldGroup;
  /** customFieldN actually used on this work package type, or the core property (subject, priority, …) */
  cfKey: string;
  /** Name of the custom field in myProject */
  cfName: string;
  writable: boolean;
  /** myProject requires a value (subject, priority, type) */
  required?: boolean;
  /** Only admin / manager / lead may change it (see OpEditableFieldDef.restricted) */
  restricted?: boolean;
  /**
   * The text holds a password, token or key: value is sent masked and the field is not writable here,
   * so the masked text can never be saved back over the real value. Edited on myProject only.
   */
  locked?: boolean;
  /** For options: whether the CF accepts several options ([]CustomOption) */
  multiple?: boolean;
  /** For options / link: the choices myProject allows. href is the API link sent back for 'link'. */
  options?: { id: number; label: string; href?: string }[];
  value: OpEditableFieldValue;
}

/** Edits keyed by field. Options and links take ids; hours take a number; empty string / null clears the field. */
export type OpFieldEdits = Partial<Record<OpEditableFieldKey, OpEditableFieldValue>>;

export interface OpEditableFieldsResponse {
  ok: boolean;
  message?: string;
  writeback: boolean;
  canEdit: boolean;
  fields: OpEditableFieldView[];
  /** Inputs for the "Auto" button: resolveTicketSlaAndDueDates with the form's Receipt Date. */
  slaContext: Omit<ResolveSlaDatesInput, 'receiptDate' | 'replyDate' | 'alertDate' | 'policyDate'> | null;
}

/**
 * Auto values for the SLA date fields from the edited Receipt Date (or start date when empty).
 * Policy/Alert always follow the rule; Reply comes from Ready-for-QA / delivered / closed dates.
 */
export function autoSlaDates(
  ctx: NonNullable<OpEditableFieldsResponse['slaContext']>,
  receiptDate: string | null,
): { receiptDate: string | null; policyDate: string | null; alertDate: string | null; replyDate: string | null } {
  const res = resolveTicketSlaAndDueDates({
    ...ctx,
    receiptDate,
    replyDate: null,
    alertDate: null,
    policyDate: null,
    autoSla: { ...(ctx.autoSla ?? DEFAULT_AUTO_SLA_CONFIG), enabled: true },
  });
  return {
    receiptDate: res.receiptDate,
    policyDate: res.policyDate,
    alertDate: res.alertDate,
    replyDate: res.replyDate,
  };
}

export interface OpFieldsSaveResponse {
  ok: boolean;
  dryRun?: boolean;
  writebackDisabled?: boolean;
  conflict?: boolean;
  message?: string;
  errors?: string[];
  changed?: OpEditableFieldKey[];
  /** Required custom fields (by cfKey) that were sent with a type change */
  extraChanged?: string[];
  /** After a type change: required fields of the new type that still need a value */
  requiredFields?: OpCreateExtraField[];
}

/** Value for a required field of a new type, by cfKey (options take custom option ids). */
export type OpTypeExtraValues = Record<string, OpCreateFieldValue>;

/** Required custom fields that myProject reports empty when the ticket is switched to another type. */
export interface OpTypeRequirementsResponse {
  ok: boolean;
  message?: string;
  fields: OpCreateExtraField[];
}

/** ผลทดสอบจาก myProject เป็นข้อความ · ถ้าช่องตั้งเป็นแบบติ๊ก myProject ส่ง true/false มา ห้ามแสดงค่าดิบ */
export function testResultText(raw: string | null | undefined): string {
  const text = raw?.trim() ?? '';
  if (text === 'true') return 'ผ่าน';
  if (text === 'false') return 'ยังไม่ติ๊ก';
  return text;
}
