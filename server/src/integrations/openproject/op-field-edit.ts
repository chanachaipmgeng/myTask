import type {
  OpEditableFieldDef,
  OpEditableFieldKey,
  OpEditableFieldKind,
  OpEditableFieldView,
  OpFieldEdits,
} from '../../../../shared/domain/op-fields';
import { OP_EDITABLE_FIELDS } from '../../../../shared/domain/op-fields';
import { customValue, isoDurationToHours, type OpenProjectMapping, type OpWorkPackage, type OpLink } from './openproject.mapper';
import { hasSecrets, maskSecrets } from './rich-text';

/**
 * A text value holding a password, token or key is sent masked and the field becomes read-only:
 * saving the masked text back would overwrite the real value in myProject.
 */
function lockSecrets(view: OpEditableFieldView): OpEditableFieldView {
  if ((view.kind === 'text' || view.kind === 'markdown') && typeof view.value === 'string' && hasSecrets(view.value)) {
    view.value = maskSecrets(view.value);
    view.writable = false;
    view.locked = true;
  }
  return view;
}

/** One property of an OpenProject work-package form schema (`POST /work_packages/:id/form` → `_embedded.schema`). */
export interface OpSchemaProperty {
  type?: string;
  name?: string;
  writable?: boolean;
  required?: boolean;
  maxLength?: number;
  _embedded?: {
    allowedValues?: { id?: number; value?: string; name?: string; _links?: { self?: { href?: string } } }[];
  };
  /** User-typed properties list their choices behind a link (e.g. /projects/:id/available_assignees). */
  _links?: { allowedValues?: { href?: string } };
}

/** One element of a principals / available_assignees collection. */
export interface OpPrincipal {
  _type?: string;
  id?: number;
  name?: string;
  _links?: { self?: { href?: string } };
}

export type OpFormSchema = Record<string, OpSchemaProperty | unknown>;

const MAX_TEXT = 4000;
const MAX_SUBJECT = 255;
const MAX_DESCRIPTION = 50_000;
const MAX_ESTIMATE_HOURS = 10_000;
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

function trailingId(href: string | null | undefined): number | null {
  const m = /\/(\d+)$/.exec(href ?? '');
  return m ? Number(m[1]) : null;
}

/** Current value of a built-in property (subject, description, priority, estimatedTime, type). */
function coreValue(wp: OpWorkPackage, def: OpEditableFieldDef): OpEditableFieldView['value'] {
  switch (def.kind) {
    case 'text':
      return typeof wp.subject === 'string' ? wp.subject : null;
    case 'markdown': {
      const raw = (wp as { description?: { raw?: string | null } | null }).description?.raw;
      return typeof raw === 'string' && raw !== '' ? raw.replace(/\r\n/g, '\n') : null;
    }
    case 'hours':
      return wp.estimatedTime ? isoDurationToHours(wp.estimatedTime) : null;
    case 'link': {
      const link = wp._links?.[def.coreProp!] as OpLink | undefined;
      return trailingId(link?.href);
    }
    case 'date': {
      const raw = (wp as unknown as Record<string, unknown>)[def.coreProp!];
      return typeof raw === 'string' && raw !== '' ? raw.slice(0, 10) : null;
    }
    default:
      return null;
  }
}

/** Hours → ISO 8601 duration as OpenProject expects it (PT6H, PT1.5H). */
export function hoursToIsoDuration(hours: number): string {
  return `PT${Math.round(hours * 100) / 100}H`;
}

function currentValue(wp: OpWorkPackage, cfKey: string, kind: OpEditableFieldKind): OpEditableFieldView['value'] {
  if (kind === 'link') {
    const link = wp._links?.[cfKey] as OpLink | undefined;
    return trailingId(link?.href);
  }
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
    if (def.coreProp) {
      const prop = schemaProp(schema, def.coreProp);
      if (!prop) {
        continue;
      }
      const view: OpEditableFieldView = {
        key: def.key,
        label: def.label,
        kind: def.kind,
        group: def.group,
        cfKey: def.coreProp,
        cfName: prop.name ?? def.coreProp,
        writable: prop.writable !== false,
        required: prop.required === true,
        value: coreValue(wp, def),
      };
      if (def.restricted) {
        view.restricted = true;
      }
      if (def.principal) {
        view.options = []; // filled from the members list by fillPrincipalOptions
      } else if (def.kind === 'link') {
        const collection = def.coreProp === 'type' ? 'types' : 'priorities';
        view.options = (prop._embedded?.allowedValues ?? [])
          .filter((o) => typeof o.id === 'number')
          .map((o) => ({
            id: o.id as number,
            label: String(o.name ?? o.value ?? o.id),
            href: o._links?.self?.href ?? `/api/v3/${collection}/${o.id}`,
          }));
      }
      out.push(lockSecrets(view));
      continue;
    }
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
    if (def.restricted) {
      view.restricted = true;
    }
    if (def.principal) {
      view.options = []; // filled from the members list by fillPrincipalOptions
    }
    if (def.kind === 'options') {
      view.multiple = (prop.type ?? '').startsWith('[]');
      view.options =(prop._embedded?.allowedValues ?? [])
        .filter((o) => typeof o.id === 'number')
        .map((o) => ({ id: o.id as number, label: String(o.value ?? o.name ?? o.id) }));
    }
    out.push(lockSecrets(view));
  }
  return out;
}

const PRINCIPAL_KEYS = new Set(OP_EDITABLE_FIELDS.filter((d) => d.principal).map((d) => d.key));

/** Fields whose choices are myProject users (assignee, Programmer) and the link that lists them. */
export function principalFieldLinks(
  views: readonly OpEditableFieldView[],
  schema: OpFormSchema,
): { view: OpEditableFieldView; href: string }[] {
  const out: { view: OpEditableFieldView; href: string }[] = [];
  for (const view of views) {
    if (!PRINCIPAL_KEYS.has(view.key)) continue;
    const href = schemaProp(schema, view.cfKey)?._links?.allowedValues?.href;
    if (href) out.push({ view, href });
  }
  return out;
}

/**
 * Dropdown choices from a members list: people only (groups / placeholders cannot own scored work),
 * sorted by name. The current value stays selectable even if that user has left the project.
 */
export function principalOptions(
  elements: readonly OpPrincipal[],
  current: { id: number | null; title?: string | null; href?: string | null },
): { id: number; label: string; href: string }[] {
  const options = elements
    .filter((e) => (e._type ?? 'User') === 'User' && typeof e.id === 'number')
    .map((e) => ({
      id: e.id as number,
      label: String(e.name ?? e.id),
      href: e._links?.self?.href ?? `/api/v3/users/${e.id}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'th'));
  if (current.id !== null && !options.some((o) => o.id === current.id)) {
    options.unshift({
      id: current.id,
      label: `${current.title || `ผู้ใช้ #${current.id}`} (ไม่อยู่ในสมาชิกโปรเจกต์)`,
      href: current.href || `/api/v3/users/${current.id}`,
    });
  }
  return options;
}

/**
 * Converts semantic edits into an OpenProject PATCH body (without lockVersion).
 * Only fields present in `available` (from describeEditableFields) may be edited, and restricted
 * fields (estimate, type) only when `allowRestricted` is set (admin / manager / lead).
 */
export function buildCustomFieldPatch(
  edits: OpFieldEdits,
  available: readonly OpEditableFieldView[],
  options: { allowRestricted?: boolean } = {},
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
    if (field.locked) {
      errors.push(`${field.label}: มีรหัสผ่านหรือข้อมูลลับ แก้ได้บน myProject เท่านั้น`);
      continue;
    }
    if (!field.writable) {
      errors.push(`${field.label}: myProject ไม่อนุญาตให้แก้`);
      continue;
    }
    if (field.restricted && !options.allowRestricted) {
      errors.push(`${field.label}: แก้ได้เฉพาะหัวหน้าทีมหรือผู้ดูแลระบบ เพราะมีผลกับคะแนน`);
      continue;
    }
    const parsed = coerceEdit(field, rawValue);
    if ('error' in parsed) {
      errors.push(`${field.label}: ${parsed.error}`);
      continue;
    }
    if (field.kind === 'link') {
      const opt = (field.options ?? []).find((o) => o.id === parsed.value);
      links[field.cfKey] = { href: opt?.href ?? null };
    } else if (field.kind === 'markdown') {
      body[field.cfKey] = { raw: (parsed.value as string | null) ?? '' };
    } else if (field.kind === 'hours') {
      body[field.cfKey] = parsed.value === null ? null : hoursToIsoDuration(parsed.value as number);
    } else if (field.kind === 'options') {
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
      if (empty) return field.required ? { error: 'ต้องระบุ' } : { value: null };
      if (typeof value !== 'string') return { error: 'ต้องเป็นข้อความ' };
      const v = value.trim();
      const max = field.cfKey === 'subject' ? MAX_SUBJECT : MAX_TEXT;
      if (v.length > max) return { error: `ยาวเกิน ${max} ตัวอักษร` };
      if (!v && field.required) return { error: 'ต้องระบุ' };
      return { value: v || null };
    }
    case 'markdown': {
      if (empty) return { value: null };
      if (typeof value !== 'string') return { error: 'ต้องเป็นข้อความ' };
      // Keep the author's formatting (Markdown, image references); only unify line ends and drop trailing space.
      const v = value.replace(/\r\n/g, '\n').trimEnd();
      if (v.length > MAX_DESCRIPTION) return { error: `ยาวเกิน ${MAX_DESCRIPTION.toLocaleString('en-US')} ตัวอักษร` };
      return { value: v || null };
    }
    case 'link': {
      if (empty) return field.required ? { error: 'ต้องเลือก' } : { value: null };
      const id = typeof value === 'number' ? value : Number(value);
      if (!Number.isInteger(id) || !(field.options ?? []).some((o) => o.id === id)) {
        return { error: 'ไม่อยู่ในรายการของ myProject' };
      }
      return { value: id };
    }
    case 'hours': {
      if (empty) return { value: null };
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n) || n < 0) return { error: 'ต้องเป็นตัวเลขไม่ติดลบ' };
      if (n > MAX_ESTIMATE_HOURS) return { error: 'ค่ามากเกินไป' };
      return { value: n };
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
