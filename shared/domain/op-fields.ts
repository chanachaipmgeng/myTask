import {
  DEFAULT_AUTO_SLA_CONFIG,
  resolveTicketSlaAndDueDates,
  type ResolveSlaDatesInput,
} from './policy-sla';

/**
 * myProject (OpenProject) custom fields that Scorecard users may edit and write back.
 * Shared by the API (PATCH builder) and the Ticket 360° drawer editor.
 */

export type OpEditableFieldKind = 'text' | 'int' | 'float' | 'bool' | 'date' | 'options';

export type OpEditableFieldGroup = 'cause' | 'test' | 'sla' | 'effort';

export type OpEditableFieldKey =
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
  /** Keys of OpenProjectMapping.customFields, tried in order (primary, then fallback). */
  mappingKeys: readonly string[];
}

export const OP_EDITABLE_FIELDS: readonly OpEditableFieldDef[] = [
  { key: 'problemCause', label: 'สาเหตุของปัญหา', kind: 'text', group: 'cause', mappingKeys: ['problemCause', 'problemCauseAlt'] },
  { key: 'solution', label: 'แนวทางแก้ไข', kind: 'text', group: 'cause', mappingKeys: ['solution', 'solutionAlt'] },
  { key: 'bugCause', label: 'Root cause (Tester)', kind: 'options', group: 'cause', mappingKeys: ['bugCause'] },
  { key: 'bugCauseDetail', label: 'Root cause detail (Tester)', kind: 'text', group: 'cause', mappingKeys: ['bugCauseDetail'] },
  { key: 'immediateId', label: 'Immediate ID', kind: 'text', group: 'cause', mappingKeys: ['immediateId'] },
  { key: 'effectFromImmediate', label: 'Effect from immediate', kind: 'bool', group: 'cause', mappingKeys: ['effectFromImmediate'] },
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
  /** customFieldN actually used on this work package type */
  cfKey: string;
  /** Name of the custom field in myProject */
  cfName: string;
  writable: boolean;
  /** For options: whether the CF accepts several options ([]CustomOption) */
  multiple?: boolean;
  options?: { id: number; label: string }[];
  value: OpEditableFieldValue;
}

/** Edits keyed by field. Options take custom option ids; empty string / null clears the field. */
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
}
