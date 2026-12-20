import {
  OP_PROJECT_STATUS,
  type OpProjectStatusId,
  type ProjectAttributeKind,
  type ProjectEditField,
  type ProjectEditKind,
  type ProjectEditValue,
  type ProjectFieldEdits,
  type ProjectOverviewAttribute,
  type ProjectOverviewResponse,
  type ProjectOverviewVersion,
} from '../../../../shared/domain/project-overview';
import { hasSecrets, maskSecrets, maskSecretsInHtml } from './rich-text';

type Link = { href?: string | null; title?: string | null };
type Formattable = { raw?: string | null; html?: string | null } | null | undefined;

/** The parts of GET /api/v3/projects/:id we read. */
export interface OpProjectRaw {
  id: number;
  name?: string;
  identifier?: string;
  active?: boolean;
  public?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
  description?: Formattable;
  statusExplanation?: Formattable;
  _links?: Record<string, Link | Link[] | undefined>;
  [key: string]: unknown;
}

/** One property of the project schema (GET /api/v3/projects/schema). */
export interface OpProjectSchemaProp {
  type?: string;
  name?: string;
}

/** Contact details (phone / e-mail) of customer contacts: only leads and above see them. */
const CONTACT_DETAIL = /phone|e-?mail|tel\b|โทร|อีเมล/i;
/** Section dividers in the attribute list (names like "--------"). */
const SEPARATOR = /^[\s\-_=.]*$/;

function linkList(v: Link | Link[] | undefined): Link[] {
  return Array.isArray(v) ? v : v ? [v] : [];
}

/**
 * Makes myProject HTML fit to show outside myProject: absolute links (opened in a new tab) and no
 * images (they need a myProject login). Angular still sanitizes the result when it is bound.
 * Passwords, tokens and keys are hidden: project descriptions often carry customer server logins,
 * and every role that can open the project page would see them.
 */
export function cleanOpHtml(html: string | null | undefined, baseUrl: string): string | null {
  if (!html || !html.trim()) return null;
  const base = baseUrl.replace(/\/+$/, '');
  return maskSecretsInHtml(
    html
      .replace(/<img\b[^>]*>/gi, '<span class="op-img">[รูปภาพ]</span>')
      .replace(/<a\b([^>]*?)href="\/(?!\/)/gi, `<a$1href="${base}/`)
      .replace(/<a\b(?![^>]*\btarget=)/gi, '<a target="_blank" rel="noopener"'),
  );
}

function kindOf(type: string | undefined): ProjectAttributeKind | null {
  switch ((type ?? '').replace(/^\[\]/, '')) {
    case 'String':
    case 'Link':
      return 'text';
    case 'Integer':
    case 'Float':
      return 'number';
    case 'Date':
      return 'date';
    case 'Boolean':
      return 'bool';
    case 'CustomOption':
    case 'Version':
      return 'option';
    case 'User':
      return 'user';
    case 'Formattable':
      return 'markdown';
    default:
      return null;
  }
}

/** Project attributes (custom fields) in the schema's order, skipping empty ones and dividers. */
export function projectAttributes(
  project: OpProjectRaw,
  schema: Record<string, unknown>,
  opts: { hideContacts: boolean; baseUrl: string },
): { attributes: ProjectOverviewAttribute[]; contactsHidden: boolean } {
  const attributes: ProjectOverviewAttribute[] = [];
  let contactsHidden = false;
  for (const [key, rawProp] of Object.entries(schema)) {
    if (!/^customField\d+$/.test(key)) continue;
    const prop = (rawProp ?? {}) as OpProjectSchemaProp;
    const label = String(prop.name ?? key).trim();
    if (SEPARATOR.test(label)) continue;
    const kind = kindOf(prop.type);
    if (!kind) continue;
    let value = '';
    let html: string | undefined;
    if (kind === 'option' || kind === 'user') {
      value = linkList(project._links?.[key])
        .map((l) => (l?.href ? String(l.title ?? '').trim() : ''))
        .filter(Boolean)
        .join(', ');
    } else if (kind === 'markdown') {
      const f = project[key] as Formattable;
      value = String(f?.raw ?? '').trim();
      html = cleanOpHtml(f?.html, opts.baseUrl) ?? undefined;
    } else {
      const v = project[key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      value =
        kind === 'bool'
          ? v === true || v === 'true'
            ? 'ใช่'
            : 'ไม่ใช่'
          : kind === 'date'
            ? String(v).slice(0, 10)
            : String(v).trim();
    }
    if (!value) continue;
    if (opts.hideContacts && CONTACT_DETAIL.test(label)) {
      contactsHidden = true;
      continue;
    }
    attributes.push({ key, label, kind, value: maskSecrets(value), ...(html ? { html } : {}) });
  }
  return { attributes, contactsHidden };
}

export function buildProjectOverview(input: {
  project: OpProjectRaw;
  schema: Record<string, unknown>;
  versions: { id: number; name?: string; status?: string; startDate?: string | null; endDate?: string | null }[];
  subprojects: { id: number; name?: string }[];
  memberCount: number | null;
  baseUrl: string;
  hideContacts: boolean;
}): ProjectOverviewResponse {
  const { project, baseUrl } = input;
  const base = baseUrl.replace(/\/+$/, '');
  const statusLink = project._links?.['status'] as Link | undefined;
  const statusId = (statusLink?.href ?? '').split('/').pop() ?? '';
  const known = OP_PROJECT_STATUS[statusId as OpProjectStatusId];
  const parentLink = project._links?.['parent'] as Link | undefined;
  const parentId = Number((parentLink?.href ?? '').split('/').pop());
  const { attributes, contactsHidden } = projectAttributes(project, input.schema, {
    hideContacts: input.hideContacts,
    baseUrl,
  });
  const versions: ProjectOverviewVersion[] = input.versions
    .map((v) => ({
      id: v.id,
      name: String(v.name ?? v.id),
      status: String(v.status ?? ''),
      startDate: v.startDate ? String(v.startDate).slice(0, 10) : null,
      endDate: v.endDate ? String(v.endDate).slice(0, 10) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'th'));
  return {
    ok: true,
    opUrl: `${base}/projects/${encodeURIComponent(project.identifier ?? String(project.id))}`,
    name: project.name,
    identifier: project.identifier,
    active: project.active,
    public: project.public,
    createdAt: project.createdAt ?? null,
    updatedAt: project.updatedAt ?? null,
    status: statusId
      ? {
          id: statusId,
          label: known?.label ?? String(statusLink?.title ?? statusId),
          tone: known?.tone ?? 'secondary',
        }
      : null,
    statusExplanationHtml: cleanOpHtml(project.statusExplanation?.html, baseUrl),
    descriptionHtml: cleanOpHtml(project.description?.html, baseUrl),
    attributes,
    contactsHidden,
    versions,
    parent:
      parentLink?.href && Number.isFinite(parentId)
        ? { id: parentId, name: String(parentLink.title ?? parentId) }
        : null,
    subprojects: input.subprojects.map((p) => ({ id: p.id, name: String(p.name ?? p.id) })),
    memberCount: input.memberCount,
  };
}

/** Core project properties editable from this app, besides the project attributes. */
const CORE_EDIT_KEYS = ['name', 'status', 'statusExplanation', 'description'];
const CORE_LABELS: Record<string, string> = {
  name: 'ชื่อโปรเจกต์',
  status: 'สถานะโปรเจกต์',
  statusExplanation: 'คำอธิบายสถานะ',
  description: 'รายละเอียดโปรเจกต์',
};

type SchemaProp = {
  type?: string;
  name?: string;
  required?: boolean;
  writable?: boolean;
  _embedded?: { allowedValues?: { id?: number | string; name?: string; value?: string; _links?: { self?: Link } }[] };
  _links?: { allowedValues?: Link | Link[] };
};

function editKindOf(type: string | undefined): ProjectEditKind | null {
  switch ((type ?? '').replace(/^\[\]/, '')) {
    case 'String':
      return 'text';
    case 'Formattable':
      return 'markdown';
    case 'Integer':
      return 'int';
    case 'Float':
      return 'float';
    case 'Date':
      return 'date';
    case 'Boolean':
      return 'bool';
    case 'CustomOption':
    case 'ProjectStatus':
      return 'option';
    case 'User':
      return 'user';
    default:
      return null;
  }
}

/** The user-allowed-values link of a User attribute (to list who can be picked). */
export function projectUserOptionsHref(schema: Record<string, unknown>, key: string): string | null {
  const al = (schema[key] as SchemaProp | undefined)?._links?.allowedValues;
  const link = Array.isArray(al) ? al[0] : al;
  return link?.href ?? null;
}

/**
 * Editable fields of a project from its form (POST /projects/:id/form): schema order, current values
 * from the form payload. User options are filled by the caller (they need another request).
 */
export function projectEditFields(schema: Record<string, unknown>, payload: Record<string, unknown>): ProjectEditField[] {
  const links = (payload['_links'] ?? {}) as Record<string, Link | Link[] | undefined>;
  const fields: ProjectEditField[] = [];
  for (const [key, raw] of Object.entries(schema)) {
    if (!CORE_EDIT_KEYS.includes(key) && !/^customField\d+$/.test(key)) continue;
    const prop = (raw ?? {}) as SchemaProp;
    if (prop.writable === false) continue;
    const label = CORE_LABELS[key] ?? String(prop.name ?? key).trim();
    if (SEPARATOR.test(label)) continue;
    const kind = editKindOf(prop.type);
    if (!kind) continue;
    const multiple = (prop.type ?? '').startsWith('[]');
    let value: ProjectEditValue = null;
    let locked = false;
    let options: ProjectEditField['options'];
    if (kind === 'option' || kind === 'user') {
      const hrefs = linkList(links[key]).map((l) => l?.href).filter((h): h is string => !!h);
      value = multiple ? hrefs : (hrefs[0] ?? null);
      if (kind === 'option') {
        options = (prop._embedded?.allowedValues ?? [])
          .map((v) => {
            const href = v._links?.self?.href ?? '';
            const statusId = href.split('/').pop() ?? '';
            const known = key === 'status' ? OP_PROJECT_STATUS[statusId as OpProjectStatusId] : undefined;
            return { href, label: known?.label ?? String(v.value ?? v.name ?? v.id ?? href) };
          })
          .filter((o) => o.href);
      } else {
        options = linkList(links[key])
          .filter((l) => l?.href)
          .map((l) => ({ href: String(l.href), label: String(l.title ?? l.href) }));
      }
    } else if (kind === 'markdown') {
      value = String((payload[key] as Formattable)?.raw ?? '');
    } else {
      const v = payload[key];
      value = v === undefined ? null : (v as ProjectEditValue);
    }
    // A text value holding a password is sent masked and locked: saving the masked text back would
    // overwrite the real value in myProject, so such fields are edited on myProject itself.
    if ((kind === 'markdown' || kind === 'text') && typeof value === 'string' && hasSecrets(value)) {
      value = maskSecrets(value);
      locked = true;
    }
    fields.push({
      key,
      label,
      kind,
      ...(multiple ? { multiple } : {}),
      required: prop.required === true,
      ...(options ? { options } : {}),
      ...(locked ? { locked } : {}),
      value,
    });
  }
  return fields;
}

function sameValue(a: ProjectEditValue, b: ProjectEditValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? [...a].sort() : [];
    const y = Array.isArray(b) ? [...b].sort() : [];
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  const norm = (v: ProjectEditValue) => (v === '' || v === undefined ? null : v);
  return norm(a) === norm(b);
}

/** Request body for POST /projects/:id/form and PATCH /projects/:id from the edited values. */
export function buildProjectPatch(
  fields: readonly ProjectEditField[],
  edits: ProjectFieldEdits,
): { body: Record<string, unknown>; errors: string[]; changed: string[] } {
  const body: Record<string, unknown> = {};
  const links: Record<string, unknown> = {};
  const errors: string[] = [];
  const changed: string[] = [];
  // Keys written to the body come from the project form's schema, never from the request.
  const requested = new Map<string, ProjectEditValue>(Object.entries(edits ?? {}));
  const known = new Set(fields.map((f) => f.key));
  for (const name of requested.keys()) {
    if (!known.has(name)) {
      errors.push(`แก้ฟิลด์ ${name} ไม่ได้`);
    }
  }
  for (const f of fields) {
    if (!requested.has(f.key)) continue;
    const key = f.key;
    const value = requested.get(key) ?? null;
    if (sameValue(value, f.value)) continue;
    if (f.locked) {
      errors.push(`${f.label}: มีรหัสผ่านหรือข้อมูลลับ แก้ได้บน myProject เท่านั้น`);
      continue;
    }
    const empty = value === null || value === '' || (Array.isArray(value) && value.length === 0);
    if (empty && f.required) {
      errors.push(`${f.label} ต้องมีค่า`);
      continue;
    }
    if (f.kind === 'option' || f.kind === 'user') {
      const hrefs = empty ? [] : Array.isArray(value) ? value : [value];
      if (!hrefs.every((h) => typeof h === 'string')) {
        errors.push(`${f.label}: ค่าไม่ถูกต้อง`);
        continue;
      }
      const allowed = new Set((f.options ?? []).map((o) => o.href));
      const bad = (hrefs as string[]).filter((h) => !allowed.has(h));
      if (bad.length > 0) {
        errors.push(`${f.label}: ไม่มีตัวเลือกนี้`);
        continue;
      }
      if (f.multiple) {
        links[key] = (hrefs as string[]).map((href) => ({ href }));
      } else if (Array.isArray(value)) {
        errors.push(`${f.label}: เลือกได้ค่าเดียว`);
        continue;
      } else {
        links[key] = { href: (hrefs[0] as string | undefined) ?? null };
      }
    } else if (f.kind === 'markdown') {
      body[key] = { raw: empty ? '' : String(value) };
    } else if (f.kind === 'int' || f.kind === 'float') {
      const n = empty ? null : Number(value);
      if (n !== null && (!Number.isFinite(n) || (f.kind === 'int' && !Number.isInteger(n)))) {
        errors.push(`${f.label}: ต้องเป็นตัวเลข${f.kind === 'int' ? 'จำนวนเต็ม' : ''}`);
        continue;
      }
      body[key] = n;
    } else if (f.kind === 'bool') {
      body[key] = value === true;
    } else if (f.kind === 'date') {
      const d = empty ? null : String(value).slice(0, 10);
      if (d !== null && !/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        errors.push(`${f.label}: วันที่ไม่ถูกต้อง`);
        continue;
      }
      body[key] = d;
    } else {
      const text = empty ? '' : String(value).trim();
      if (text.length > 10_000) {
        errors.push(`${f.label}: ยาวเกินไป`);
        continue;
      }
      body[key] = text;
    }
    changed.push(key);
  }
  if (Object.keys(links).length > 0) body['_links'] = links;
  return { body, errors, changed };
}
