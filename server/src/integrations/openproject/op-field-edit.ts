import type { OpEditableFieldKey, OpEditableFieldKind, OpEditableFieldView, OpFieldEdits } from '../../../../shared/domain/op-fields';
import { OP_EDITABLE_FIELDS } from '../../../../shared/domain/op-fields';
import { customValue, type OpenProjectMapping, type OpWorkPackage, type OpLink } from './openproject.mapper';

/** One property of an OpenProject work-package form schema (`POST /work_packages/:id/form` → `_embedded.schema`). */
export interface OpSchemaProperty {
  type?: string;
  name?: string;
  writable?: boolean;
  _embedded?: { allowedValues?: { id?: number; value?: string; name?: string }[] };
}

export type OpFormSchema = Record<string, OpSchemaProperty | unknown>;

const MAX_TEXT = 4000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function schemaProp(schema: OpFormSchema, key: string): OpSchemaProperty | null {
  const prop = schema[key];
  return prop && typeof prop === 'object' ? (prop as OpSchemaProperty) : null;
}

/** First mapped CF of the field that exists on this work package's type (primary before fallback). */
export function resolveFieldCfKey(
  mappingKeys: readonly string[],
  customFields: OpenProjectMapping['customFields'],
  schema: OpFormSchema,
): string | null {
  for (const mk of mappingKeys) {
    const cf = (customFields as unknown as Record<string, string | undefined>)[mk]?.trim();
    if (cf && schemaProp(schema, cf)) {
      return cf;
    }
  }
  return null;
}

function optionIdFromHref(href: string | null | undefined): number | null {
  const m = /\/custom_options\/(\d+)$/.exec(href ?? '');
  return m ? Number(m[1]) : null;
}

function currentValue(wp: OpWorkPackage, cfKey: string, kind: OpEditableFieldKind): OpEditableFieldView['value'] {
  if (kind === 'options') {
    const link = wp._links?.[cfKey] as OpLink | OpLink[] | undefined;
    const list = Array.isArray(link) ? link : link ? [link] : [];
    return list.map((l) => optionIdFromHref(l?.href)).filter((id): id is number => id !== null);
  }
  const raw = customValue(wp, cfKey);
  if (raw === null || raw.trim() === '') {
    return kind === 'bool' ? false : null;
  }
  switch (kind) {
    case 'int':
    case 'float': {
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    case 'bool':
      return raw.trim().toLowerCase() === 'true';
    case 'date':
      return raw.slice(0, 10);
    default:
      return raw;
  }
}

/** Lists the editable fields available on this work package, with current values and option lists. */
export function describeEditableFields(
  wp: OpWorkPackage,
  schema: OpFormSchema,
  customFields: OpenProjectMapping['customFields'],
): OpEditableFieldView[] {
  const out: OpEditableFieldView[] = [];
  for (const def of OP_EDITABLE_FIELDS) {
    const cfKey = resolveFieldCfKey(def.mappingKeys, customFields, schema);
    if (!cfKey) {
      continue;
    }
    const prop = schemaProp(schema, cfKey)!;
    const view: OpEditableFieldView = {
      key: def.key,
      label: def.label,
      kind: def.kind,
      group: def.group,
      cfKey,
      cfName: prop.name ?? cfKey,
      writable: prop.writable !== false,
      value: currentValue(wp, cfKey, def.kind),
    };
    if (def.kind === 'options') {
      view.multiple = (prop.type ?? '').startsWith('[]');
      view.options =(prop._embedded?.allowedValues ?? [])
        .filter((o) => typeof o.id === 'number')
        .map((o) => ({ id: o.id as number, label: String(o.value ?? o.name ?? o.id) }));
    }
    out.push(view);
  }
  return out;
}

/**
 * Converts semantic edits into an OpenProject PATCH body (without lockVersion).
 * Only fields present in `available` (from describeEditableFields) may be edited.
 */
export function buildCustomFieldPatch(
  edits: OpFieldEdits,
  available: readonly OpEditableFieldView[],
): { body: Record<string, unknown>; errors: string[]; changedKeys: OpEditableFieldKey[] } {
  const body: Record<string, unknown> = {};
  const links: Record<string, unknown> = {};
  const errors: string[] = [];
  const changedKeys: OpEditableFieldKey[] = [];
  const byKey = new Map(available.map((f) => [f.key, f] as const));

  for (const [key, rawValue] of Object.entries(edits ?? {})) {
    const field = byKey.get(key as OpEditableFieldKey);
    if (!field) {
      errors.push(`${key}: ไม่มีฟิลด์นี้ในประเภทใบงานนี้`);
      continue;
    }
    if (!field.writable) {
      errors.push(`${field.label}: myProject ไม่อนุญาตให้แก้`);
      continue;
    }
    const parsed = coerceEdit(field, rawValue);
    if ('error' in parsed) {
      errors.push(`${field.label}: ${parsed.error}`);
      continue;
    }
    if (field.kind === 'options') {
      const ids = parsed.value as number[];
      if (field.multiple) {
        links[field.cfKey] = ids.map((id) => ({ href: `/api/v3/custom_options/${id}` }));
      } else if (ids.length > 1) {
        errors.push(`${field.label}: เลือกได้ค่าเดียว`);
        continue;
      } else {
        links[field.cfKey] = { href: ids.length ? `/api/v3/custom_options/${ids[0]}` : null };
      }
    } else {
      body[field.cfKey] = parsed.value;
    }
    changedKeys.push(field.key);
  }
  if (Object.keys(links).length > 0) {
    body['_links'] = links;
  }
  return { body, errors, changedKeys };
}

function coerceEdit(field: OpEditableFieldView, value: unknown): { value: unknown } | { error: string } {
  const empty = value === null || value === undefined || value === '';
  switch (field.kind) {
    case 'text': {
      if (empty) return { value: null };
      if (typeof value !== 'string') return { error: 'ต้องเป็นข้อความ' };
      const v = value.trim();
      if (v.length > MAX_TEXT) return { error: `ยาวเกิน ${MAX_TEXT} ตัวอักษร` };
      return { value: v || null };
    }
    case 'int':
    case 'float': {
      if (empty) return { value: null };
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n) || n < 0) return { error: 'ต้องเป็นตัวเลขไม่ติดลบ' };
      if (field.kind === 'int' && !Number.isInteger(n)) return { error: 'ต้องเป็นจำนวนเต็ม' };
      if (n > 100_000) return { error: 'ค่ามากเกินไป' };
      return { value: n };
    }
    case 'bool':
      if (typeof value !== 'boolean') return { error: 'ต้องเป็น true/false' };
      return { value };
    case 'date': {
      if (empty) return { value: null };
      if (typeof value !== 'string' || !ISO_DATE.test(value)) return { error: 'ต้องเป็นวันที่ YYYY-MM-DD' };
      return { value };
    }
    case 'options': {
      if (empty) return { value: [] };
      if (!Array.isArray(value)) return { error: 'ต้องเป็นรายการตัวเลือก' };
      const allowed = new Set((field.options ?? []).map((o) => o.id));
      const ids = Array.from(new Set(value.map((v) => Number(v))));
      if (ids.some((id) => !Number.isInteger(id) || !allowed.has(id))) {
        return { error: 'มีตัวเลือกที่ไม่อยู่ในรายการของ myProject' };
      }
      return { value: ids };
    }
  }
}

/** Flattens an OpenProject form `validationErrors` map into readable messages. */
export function formValidationMessages(validationErrors: unknown): string[] {
  if (!validationErrors || typeof validationErrors !== 'object') {
    return [];
  }
  return Object.entries(validationErrors as Record<string, { message?: string }>).map(
    ([key, err]) => `${key}: ${err?.message ?? 'ไม่ผ่านการตรวจของ myProject'}`,
  );
}
