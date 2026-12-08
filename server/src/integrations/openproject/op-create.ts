import type {
  OpCreateExtraField,
  OpCreateFieldValue,
  OpCreateFormResponse,
  OpCreateTicketRequest,
} from '../../../../shared/domain/op-create';
import { opCreateFieldKind } from '../../../../shared/domain/op-create';
import type { OpenProjectMapping } from './openproject.mapper';
import type { OpFormSchema, OpSchemaProperty } from './op-field-edit';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 4000;
const MAX_SUBJECT = 255;
const MAX_DESCRIPTION = 50_000;

type SchemaWithRequired = OpSchemaProperty & { required?: boolean };
type FormPayload = Record<string, unknown> & { _links?: Record<string, unknown> };

export type OpCreateFormInfo = Pick<
  OpCreateFormResponse,
  'types' | 'priorities' | 'defaultPriorityId' | 'supports' | 'extraFields'
>;

function prop(schema: OpFormSchema, key: string): SchemaWithRequired | null {
  const p = schema[key];
  return p && typeof p === 'object' ? (p as SchemaWithRequired) : null;
}

function idFromHref(href: unknown): number | null {
  const m = /\/(\d+)$/.exec(typeof href === 'string' ? href : '');
  return m ? Number(m[1]) : null;
}

function allowed(p: SchemaWithRequired | null): { id: number; name: string }[] {
  return (p?._embedded?.allowedValues ?? [])
    .filter((v) => typeof v.id === 'number')
    .map((v) => ({ id: v.id as number, name: String(v.name ?? v.value ?? v.id) }));
}

function mappedCf(customFields: OpenProjectMapping['customFields'], key: string): string | null {
  const v = (customFields as unknown as Record<string, string | undefined>)[key]?.trim();
  return v || null;
}

/** CF keys the core create form already covers (programmer, SLA dates). */
export function coreCustomFieldKeys(customFields: OpenProjectMapping['customFields']): Set<string> {
  return new Set(
    ['programmer', 'receiptDate', 'alertDate', 'policyDate']
      .map((k) => mappedCf(customFields, k))
      .filter((v): v is string => !!v),
  );
}

function payloadDefault(payload: FormPayload, cfKey: string, kind: OpCreateExtraField['kind']): OpCreateFieldValue {
  if (kind === 'option' || kind === 'options') {
    const link = payload._links?.[cfKey] as { href?: string } | { href?: string }[] | undefined;
    const list = Array.isArray(link) ? link : link ? [link] : [];
    return list.map((l) => idFromHref(l?.href)).filter((id): id is number => id !== null);
  }
  const raw = payload[cfKey];
  if (raw === null || raw === undefined) {
    return kind === 'bool' ? false : null;
  }
  if (typeof raw === 'object' && raw !== null && 'raw' in raw) {
    return String((raw as { raw?: unknown }).raw ?? '') || null;
  }
  if (kind === 'bool') return raw === true || raw === 'true';
  if (kind === 'int' || kind === 'float') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return String(raw);
}

/** Reads a create form (schema + payload) into what the Scorecard create dialog needs. */
export function describeCreateForm(
  schema: OpFormSchema,
  payload: FormPayload,
  customFields: OpenProjectMapping['customFields'],
): OpCreateFormInfo {
  const core = coreCustomFieldKeys(customFields);
  const extraFields: OpCreateExtraField[] = [];
  for (const key of Object.keys(schema)) {
    if (!/^customField\d+$/.test(key) || core.has(key)) continue;
    const p = prop(schema, key);
    if (!p || !p.required || p.writable === false) continue;
    const kind = opCreateFieldKind(p.type);
    if (!kind) continue;
    const field: OpCreateExtraField = {
      cfKey: key,
      name: p.name ?? key,
      kind,
      required: true,
      defaultValue: payloadDefault(payload, key, kind),
    };
    if (kind === 'option' || kind === 'options') {
      field.options = allowed(p).map((o) => ({ id: o.id, label: o.name }));
    }
    extraFields.push(field);
  }
  extraFields.sort((a, b) => Number(a.cfKey.slice(11)) - Number(b.cfKey.slice(11)));

  const has = (key: string | null) => !!key && !!prop(schema, key) && prop(schema, key)!.writable !== false;
  const priorityLink = payload._links?.['priority'] as { href?: string } | undefined;
  return {
    types: allowed(prop(schema, 'type')),
    priorities: allowed(prop(schema, 'priority')),
    defaultPriorityId: idFromHref(priorityLink?.href),
    supports: {
      programmer: has(mappedCf(customFields, 'programmer')),
      receiptDate: has(mappedCf(customFields, 'receiptDate')),
      alertDate: has(mappedCf(customFields, 'alertDate')),
      policyDate: has(mappedCf(customFields, 'policyDate')),
      estimatedTime: has('estimatedTime'),
      startDate: has('startDate'),
      dueDate: has('dueDate'),
    },
    extraFields,
  };
}

/** Hours → ISO 8601 duration as OpenProject expects (PT2H30M). */
export function hoursToOpDuration(hours: number): string {
  const totalMinutes = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h > 0 && m > 0 ? `PT${h}H${m}M` : h > 0 ? `PT${h}H` : `PT${m}M`;
}

function coerceExtra(field: OpCreateExtraField, value: unknown): { value: unknown } | { error: string } {
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
  if (empty && field.kind !== 'bool') {
    return field.required ? { error: 'กรุณาระบุ' } : { value: null };
  }
  switch (field.kind) {
    case 'text': {
      if (typeof value !== 'string') return { error: 'ต้องเป็นข้อความ' };
      const v = value.trim();
      if (!v && field.required) return { error: 'กรุณาระบุ' };
      if (v.length > MAX_TEXT) return { error: `ยาวเกิน ${MAX_TEXT} ตัวอักษร` };
      return { value: v };
    }
    case 'int':
    case 'float': {
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n) || n < 0) return { error: 'ต้องเป็นตัวเลขไม่ติดลบ' };
      if (field.kind === 'int' && !Number.isInteger(n)) return { error: 'ต้องเป็นจำนวนเต็ม' };
      return { value: n };
    }
    case 'bool':
      if (value === null || value === undefined) return { value: false };
      if (typeof value !== 'boolean') return { error: 'ต้องเป็น true/false' };
      return { value };
    case 'date':
      if (typeof value !== 'string' || !ISO_DATE.test(value)) return { error: 'ต้องเป็นวันที่ YYYY-MM-DD' };
      return { value };
    case 'option':
    case 'options': {
      const list = Array.isArray(value) ? value : [value];
      const ids = Array.from(new Set(list.map((v) => Number(v))));
      const ok = new Set((field.options ?? []).map((o) => o.id));
      if (ids.some((id) => !Number.isInteger(id) || !ok.has(id))) {
        return { error: 'มีตัวเลือกที่ไม่อยู่ในรายการของ myProject' };
      }
      if (field.kind === 'option' && ids.length > 1) return { error: 'เลือกได้ค่าเดียว' };
      return { value: ids };
    }
  }
}

export interface BuildCreateBodyContext {
  info: OpCreateFormInfo;
  customFields: OpenProjectMapping['customFields'];
  assigneeOpId: number | null;
  programmerOpId: number | null;
  hoursPerMd: number;
}

/**
 * Builds the POST body for `/projects/:id/work_packages` (and its form) from the dialog input.
 * SLA dates must already be resolved into `req` by the caller.
 */
export function buildCreateBody(
  req: OpCreateTicketRequest,
  ctx: BuildCreateBodyContext,
): { body: Record<string, unknown>; errors: string[] } {
  const errors: string[] = [];
  const body: Record<string, unknown> = {};
  const links: Record<string, unknown> = {};

  const subject = typeof req.subject === 'string' ? req.subject.trim() : '';
  if (!subject) errors.push('หัวข้อใบงาน: กรุณาระบุ');
  else if (subject.length > MAX_SUBJECT) errors.push(`หัวข้อใบงาน: ยาวเกิน ${MAX_SUBJECT} ตัวอักษร`);
  body['subject'] = subject;

  const typeId = Number(req.typeId);
  if (!Number.isInteger(typeId) || !ctx.info.types.some((t) => t.id === typeId)) {
    errors.push('ประเภทงาน: ไม่อยู่ในรายการของโปรเจกต์นี้');
  } else {
    links['type'] = { href: `/api/v3/types/${typeId}` };
  }

  if (req.priorityId != null) {
    const pid = Number(req.priorityId);
    if (!ctx.info.priorities.some((p) => p.id === pid)) {
      errors.push('ความสำคัญ: ไม่อยู่ในรายการของ myProject');
    } else {
      links['priority'] = { href: `/api/v3/priorities/${pid}` };
    }
  }

  const description = typeof req.description === 'string' ? req.description.trim() : '';
  if (description.length > MAX_DESCRIPTION) errors.push('รายละเอียด: ยาวเกินไป');
  else if (description) body['description'] = { raw: description };

  if (ctx.assigneeOpId) links['assignee'] = { href: `/api/v3/users/${ctx.assigneeOpId}` };
  const programmerCf = mappedCf(ctx.customFields, 'programmer');
  if (ctx.programmerOpId && programmerCf && ctx.info.supports.programmer) {
    links[programmerCf] = { href: `/api/v3/users/${ctx.programmerOpId}` };
  }

  if (req.estimateMd != null) {
    const md = Number(req.estimateMd);
    if (!Number.isFinite(md) || md < 0 || md > 500) errors.push('ประมาณการ MD: ต้องอยู่ระหว่าง 0–500');
    else if (md > 0 && ctx.info.supports.estimatedTime) body['estimatedTime'] = hoursToOpDuration(md * ctx.hoursPerMd);
  }

  const dates: [keyof OpCreateTicketRequest, string, string | null, boolean][] = [
    ['startDate', 'วันเริ่ม', 'startDate', ctx.info.supports.startDate],
    ['dueDate', 'วันครบกำหนด', 'dueDate', ctx.info.supports.dueDate],
    ['receiptDate', 'Receipt Date', mappedCf(ctx.customFields, 'receiptDate'), ctx.info.supports.receiptDate],
    ['alertDate', 'Alert Date', mappedCf(ctx.customFields, 'alertDate'), ctx.info.supports.alertDate],
    ['policyDate', 'Policy Date', mappedCf(ctx.customFields, 'policyDate'), ctx.info.supports.policyDate],
  ];
  for (const [key, label, target, supported] of dates) {
    const v = req[key];
    if (v === null || v === undefined || v === '') continue;
    if (typeof v !== 'string' || !ISO_DATE.test(v)) {
      errors.push(`${label}: ต้องเป็นวันที่ YYYY-MM-DD`);
      continue;
    }
    if (supported && target) body[target] = v;
  }
  const start = typeof req.startDate === 'string' ? req.startDate : '';
  const due = typeof req.dueDate === 'string' ? req.dueDate : '';
  if (ISO_DATE.test(start) && ISO_DATE.test(due) && due < start) {
    errors.push('วันครบกำหนดต้องไม่ก่อนวันเริ่ม');
  }

  const extra = extraFieldsPatch(ctx.info.extraFields, req.extraFields ?? {});
  errors.push(...extra.errors);
  Object.assign(body, extra.body);
  Object.assign(links, extra.links);

  body['_links'] = links;
  return { body, errors };
}

/**
 * Values for required custom fields (by cfKey) as PATCH/POST body parts. Keys outside `fields` are refused;
 * a field without a value falls back to its form default (and fails when required and empty).
 */
export function extraFieldsPatch(
  fields: readonly OpCreateExtraField[],
  values: Record<string, unknown>,
): { body: Record<string, unknown>; links: Record<string, unknown>; errors: string[] } {
  const body: Record<string, unknown> = {};
  const links: Record<string, unknown> = {};
  const errors: string[] = [];
  const known = new Map(fields.map((f) => [f.cfKey, f] as const));
  for (const key of Object.keys(values)) {
    if (!known.has(key)) errors.push(`${key}: ไม่ใช่ฟิลด์บังคับของประเภทนี้`);
  }
  for (const field of fields) {
    const raw = hasKey(values, field.cfKey) ? values[field.cfKey] : field.defaultValue;
    const parsed = coerceExtra(field, raw);
    if ('error' in parsed) {
      errors.push(`${field.name}: ${parsed.error}`);
      continue;
    }
    if (field.kind === 'option') {
      const ids = parsed.value as number[];
      links[field.cfKey] = { href: ids.length ? `/api/v3/custom_options/${ids[0]}` : null };
    } else if (field.kind === 'options') {
      links[field.cfKey] = (parsed.value as number[]).map((id) => ({ href: `/api/v3/custom_options/${id}` }));
    } else {
      body[field.cfKey] = parsed.value;
    }
  }
  return { body, links, errors };
}

/**
 * Required custom fields that a work-package form (e.g. after a type change) reports as invalid:
 * the fields the user must fill before myProject accepts the change.
 */
export function describeMissingRequiredFields(
  schema: OpFormSchema,
  payload: FormPayload,
  validationErrors: unknown,
): OpCreateExtraField[] {
  const invalid = validationErrors && typeof validationErrors === 'object' ? Object.keys(validationErrors) : [];
  const out: OpCreateExtraField[] = [];
  for (const key of invalid) {
    if (!/^customField\d+$/.test(key)) continue;
    const p = prop(schema, key);
    if (!p || !p.required || p.writable === false) continue;
    const kind = opCreateFieldKind(p.type);
    if (!kind) continue;
    const field: OpCreateExtraField = {
      cfKey: key,
      name: p.name ?? key,
      kind,
      required: true,
      defaultValue: payloadDefault(payload, key, kind),
    };
    if (kind === 'option' || kind === 'options') {
      field.options = allowed(p).map((o) => ({ id: o.id, label: o.name }));
    }
    out.push(field);
  }
  return out.sort((a, b) => Number(a.cfKey.slice(11)) - Number(b.cfKey.slice(11)));
}

function hasKey(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Validation errors from a form, labelled with the schema's field names. */
export function createFormValidationMessages(validationErrors: unknown, schema: OpFormSchema): string[] {
  if (!validationErrors || typeof validationErrors !== 'object') return [];
  return Object.entries(validationErrors as Record<string, { message?: string }>).map(([key, err]) => {
    const name = prop(schema, key)?.name ?? key;
    return err?.message ? `${name}: ${err.message}` : `${name}: ไม่ผ่านการตรวจของ myProject`;
  });
}
