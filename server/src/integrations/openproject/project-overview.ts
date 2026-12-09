import {
  OP_PROJECT_STATUS,
  type OpProjectStatusId,
  type ProjectAttributeKind,
  type ProjectOverviewAttribute,
  type ProjectOverviewResponse,
  type ProjectOverviewVersion,
} from '../../../../shared/domain/project-overview';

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
 */
export function cleanOpHtml(html: string | null | undefined, baseUrl: string): string | null {
  if (!html || !html.trim()) return null;
  const base = baseUrl.replace(/\/+$/, '');
  return html
    .replace(/<img\b[^>]*>/gi, '<span class="op-img">[รูปภาพ]</span>')
    .replace(/<a\b([^>]*?)href="\/(?!\/)/gi, `<a$1href="${base}/`)
    .replace(/<a\b(?![^>]*\btarget=)/gi, '<a target="_blank" rel="noopener"');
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
    attributes.push({ key, label, kind, value, ...(html ? { html } : {}) });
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
