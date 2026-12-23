import { DiscoveredOpCustomField, idFromHref, OpActivity, OpWorkPackage } from './openproject.mapper';
import type { TimeActivity } from '../../../../shared/domain/ticket-writes';
import { outgoingTraceHeaders } from '../../common/request-context';
import { updatedWindowEnd } from './sync-window';
import {
  backoffWithJitterMs,
  CircuitBreaker,
  isIdempotentMethod,
  parseRetryAfterMs,
} from '../../common/http-resilience';

const opCircuitBreakers = new Map<string, CircuitBreaker>();
function breakerFor(baseUrl: string): CircuitBreaker {
  const key = baseUrl.replace(/\/+$/, '').toLowerCase();
  let cb = opCircuitBreakers.get(key);
  if (!cb) {
    cb = new CircuitBreaker(5, 30_000);
    opCircuitBreakers.set(key, cb);
  }
  return cb;
}
export function resetOpenProjectCircuitBreakers(): void {
  opCircuitBreakers.clear();
}

export interface OpCollection<T> {
  _embedded?: { elements?: T[] };
  total?: number;
  count?: number;
  pageSize?: number;
  offset?: number;
}

export interface OpUser {
  id: number;
  name?: string;
  login?: string;
  email?: string;
  status?: string;
  admin?: boolean;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  _links?: {
    customField1?: { title?: string; href?: string };
    customField2?: { title?: string; href?: string };
    customField3?: { title?: string; href?: string };
    [key: string]: unknown;
  };
}

export interface OpTimeEntry {
  id: number;
  hours?: string | null;
  spentOn?: string;
  comment?: { raw?: string; html?: string } | string | null;
  _links?: {
    workPackage?: { href?: string | null; title?: string };
    user?: { href?: string | null; title?: string };
    project?: { href?: string | null; title?: string };
    activity?: { href?: string | null; title?: string };
  };
}

export interface OpRelation {
  id: number;
  type?: string;
  reverseType?: string;
  _links?: {
    from?: { href?: string | null; title?: string };
    to?: { href?: string | null; title?: string };
  };
}

export interface OpAttachment {
  id: number;
  fileName?: string;
  fileSize?: number;
  contentType?: string;
  createdAt?: string;
  _links?: {
    container?: { href?: string | null };
    downloadLocation?: { href?: string | null };
    staticDownloadLocation?: { href?: string | null };
  };
}

export interface OpProject {
  id: number;
  name?: string;
  identifier?: string;
  active?: boolean;
  _links?: { self?: { href?: string } };
}

export interface OpStatus {
  id: number;
  name?: string;
  isClosed?: boolean;
  color?: string;
  _links?: { self?: { href?: string } };
}

export interface OpType {
  id: number;
  name?: string;
  color?: string;
  isMilestone?: boolean;
  _links?: { self?: { href?: string } };
}

export interface OpVersion {
  id: number;
  name?: string;
  status?: string;
  startDate?: string | null;
  endDate?: string | null;
  _links?: { self?: { href?: string }; definingProject?: { href?: string } };
}

export interface OpMembership {
  id: number;
  _links?: {
    self?: { href?: string };
    project?: { href?: string | null; title?: string };
    principal?: { href?: string | null; title?: string };
    roles?: { href?: string | null; title?: string }[];
  };
}

export interface OpGroup {
  id: number;
  name?: string;
  _links?: {
    self?: { href?: string };
    memberships?: { href?: string | null };
    members?: { href?: string | null; title?: string }[] | { href?: string | null };
  };
  _embedded?: {
    members?: OpUser[];
    elements?: OpUser[];
  };
}

export interface OpEnumeration {
  id: number;
  name?: string;
  active?: boolean;
  /** เช่น Priority, TimeEntryActivity, DocumentCategory */
  _type?: string;
  color?: string;
  _links?: {
    self?: { href?: string };
  };
}

export interface OpRole {
  id: number;
  name?: string;
  _type?: string;
  _links?: {
    self?: { href?: string };
  };
}

/** Timeouts/retries for OpenProject calls. Page fetches drive long syncs, so they wait longer. */
export interface OpenProjectClientOptions {
  /** Per-request timeout for ordinary calls (ms). */
  timeoutMs?: number;
  /** Per-request timeout for one page of work packages / time entries (ms). */
  pageTimeoutMs?: number;
  /** Extra rounds for a page after the first try fails with a transient error. */
  pageRetries?: number;
  /** Test seam for waiting between page retries. */
  sleepImpl?: (ms: number) => Promise<void>;
  /** Ends every call of this client, waits and retries included: for when a person is waiting. */
  deadline?: AbortSignal;
}

export const OPENPROJECT_DEFAULT_TIMEOUT_MS = 15_000;
export const OPENPROJECT_DEFAULT_PAGE_TIMEOUT_MS = 45_000;
export const OPENPROJECT_DEFAULT_PAGE_RETRIES = 6;

/** Error for an HTTP response from OpenProject; `status` tells transient (429/5xx) from permanent (4xx). */
export class OpenProjectHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'OpenProjectHttpError';
  }
}

/** Timeouts, network errors, 429/5xx and an open circuit breaker are worth retrying; other 4xx are not. */
export function isTransientOpenProjectError(err: unknown): boolean {
  if (err instanceof OpenProjectHttpError) {
    return err.status === 429 || err.status >= 500;
  }
  return true;
}

/** Wait before page retry `round` (0-based): 2s, 5s, 10s, 20s, then 30s — long enough to outlast the breaker cooldown. */
export function pageRetryDelayMs(round: number): number {
  const steps = [2_000, 5_000, 10_000, 20_000];
  return steps[round] ?? 30_000;
}

export class OpenProjectClient {
  private readonly timeoutMs: number;
  private readonly pageTimeoutMs: number;
  private readonly pageRetries: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly deadline: AbortSignal | undefined;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    options: OpenProjectClientOptions = {},
  ) {
    this.timeoutMs = positiveOr(options.timeoutMs, OPENPROJECT_DEFAULT_TIMEOUT_MS);
    this.deadline = options.deadline;
    this.pageTimeoutMs = positiveOr(options.pageTimeoutMs, OPENPROJECT_DEFAULT_PAGE_TIMEOUT_MS);
    this.pageRetries = Math.max(0, Math.floor(options.pageRetries ?? OPENPROJECT_DEFAULT_PAGE_RETRIES));
    this.sleepImpl = options.sleepImpl ?? sleep;
  }

  async listWorkPackages(params: {
    pageSize?: number;
    offset?: number;
    updatedSince?: string | null;
    projects?: string[];
    assigneeIds?: string[];
    /** Only tickets with this yes/no custom field ticked. */
    ticked?: string;
    /** Only these tickets; few enough for one address line. */
    ids?: readonly number[];
    /** Fields to answer with, far quicker than whole tickets; empty = everything. */
    select?: string;
  }): Promise<OpCollection<OpWorkPackage>> {
    const filters: unknown[] = [];
    if (params.updatedSince) {
      // Upper bound a day ahead: OpenProject stamps updatedAt with its own clock, so when ours
      // runs slow, bounding by our "now" would drop the freshest updates.
      filters.push({
        updatedAt: { operator: '<>d', values: [params.updatedSince, updatedWindowEnd(new Date())] },
      });
    }
    // Only pass project list if reasonable in size (<= 30) to avoid HTTP 414 Request-URI Too Large
    if (params.projects && params.projects.length > 0 && params.projects.length <= 30) {
      filters.push({ project: { operator: '=', values: params.projects } });
    }
    if (params.assigneeIds && params.assigneeIds.length > 0) {
      filters.push({ assignee: { operator: '=', values: params.assigneeIds } });
    }
    if (params.ticked) {
      // myProject leaves closed tickets out of a filtered list unless every status is asked for.
      filters.push({ [params.ticked]: { operator: '=', values: ['t'] } }, { status: { operator: '*', values: [] } });
    }
    if (params.ids) {
      filters.push({ id: { operator: '=', values: params.ids.map(String) } }, { status: { operator: '*', values: [] } });
    }
    const query = new URLSearchParams({
      pageSize: String(params.pageSize ?? 100),
      offset: String(params.offset ?? 1),
    });
    if (filters.length > 0) {
      query.set('filters', JSON.stringify(filters));
    }
    if (params.select) {
      query.set('select', params.select);
    }
    // Stable order across a long paged run: new work packages land on the last page.
    query.set('sortBy', JSON.stringify([['id', 'asc']]));
    return this.getPage<OpCollection<OpWorkPackage>>(`/api/v3/work_packages?${query.toString()}`);
  }

  /** Only the ids of the tickets a list would return, 1,000 a request. */
  async listWorkPackageIds(params: { updatedSince?: string | null; projects?: string[]; assigneeIds?: string[] }): Promise<number[]> {
    const ids: number[] = [];
    for (let offset = 1; ; offset += 1) {
      const page = await this.listWorkPackages({ ...params, pageSize: 1000, offset, select: 'total,elements/id' });
      const elements = page._embedded?.elements ?? [];
      ids.push(...elements.map((wp) => wp.id));
      // The server may allow fewer per page than asked for.
      if (elements.length === 0 || ids.length >= (page.total ?? 0)) return ids;
    }
  }

  async *paginateWorkPackages(params: {
    updatedSince?: string | null;
    projects?: string[];
    assigneeIds?: string[];
    ticked?: string;
    pageSize?: number;
  }): AsyncGenerator<OpWorkPackage> {
    const pageSize = params.pageSize ?? 100;
    let offset = 1;
    for (;;) {
      const page = await this.listWorkPackages({ ...params, pageSize, offset });
      const elements = page._embedded?.elements ?? [];
      for (const item of elements) {
        yield item;
      }
      if (elements.length < pageSize) {
        break;
      }
      offset += 1;
    }
  }

  /**
   * Reads chosen tickets in full. Small lists one after another: myProject answers 25 in about two
   * seconds, but 100 at once, or several lists together, can take longer than the page timeout.
   * Returns the tickets it could not read.
   */
  async readWorkPackages(ids: readonly number[], visit: (wp: OpWorkPackage) => Promise<void> | void): Promise<number[]> {
    const unread = new Set(ids);
    for (let i = 0; i < ids.length; i += 25) {
      let page: OpWorkPackage[] = [];
      try {
        page = (await this.listWorkPackages({ ids: ids.slice(i, i + 25) }))._embedded?.elements ?? [];
      } catch {
        // Reported as unread.
      }
      for (const wp of page) {
        unread.delete(wp.id);
        await visit(wp);
      }
    }
    return [...unread];
  }

  async listTimeEntries(params: {
    pageSize?: number;
    offset?: number;
    spentFrom?: string | null;
    spentTo?: string | null;
    userId?: number | null;
    workPackageId?: number | null;
  }): Promise<OpCollection<OpTimeEntry>> {
    const filters: unknown[] = [];
    if (params.spentFrom || params.spentTo) {
      filters.push({
        spentOn: {
          operator: '<>d',
          values: [params.spentFrom ?? '1970-01-01', params.spentTo ?? new Date().toISOString().slice(0, 10)],
        },
      });
    }
    if (params.userId) {
      filters.push({ user: { operator: '=', values: [String(params.userId)] } });
    }
    if (params.workPackageId) {
      filters.push({ workPackage: { operator: '=', values: [String(params.workPackageId)] } });
    }
    const query = new URLSearchParams({
      pageSize: String(params.pageSize ?? 200),
      offset: String(params.offset ?? 1),
    });
    if (filters.length > 0) {
      query.set('filters', JSON.stringify(filters));
    }
    return this.getPage<OpCollection<OpTimeEntry>>(`/api/v3/time_entries?${query.toString()}`);
  }

  async *paginateTimeEntries(params: {
    spentFrom?: string | null;
    spentTo?: string | null;
    userId?: number | null;
    workPackageId?: number | null;
    pageSize?: number;
  }): AsyncGenerator<OpTimeEntry> {
    const pageSize = params.pageSize ?? 200;
    let offset = 1;
    for (;;) {
      const page = await this.listTimeEntries({ ...params, pageSize, offset });
      const elements = page._embedded?.elements ?? [];
      for (const item of elements) {
        yield item;
      }
      if (elements.length < pageSize) {
        break;
      }
      offset += 1;
    }
  }

  async searchWorkPackages(queryText: string, params?: { pageSize?: number }): Promise<OpWorkPackage[]> {
    const q = queryText.trim();
    if (!q) {
      return [];
    }
    const filters = [{ subjectOrId: { operator: '**', values: [q] } }];
    const query = new URLSearchParams({
      pageSize: String(params?.pageSize ?? 20),
      offset: '1',
      filters: JSON.stringify(filters),
    });
    const page = await this.get<OpCollection<OpWorkPackage>>(`/api/v3/work_packages?${query.toString()}`);
    return page._embedded?.elements ?? [];
  }

  async getWorkPackageRelations(wpId: number): Promise<OpRelation[]> {
    const data = await this.get<OpCollection<OpRelation>>(
      `/api/v3/work_packages/${wpId}/relations?pageSize=100`,
    );
    return data._embedded?.elements ?? [];
  }

  async getWorkPackageAttachments(wpId: number): Promise<OpAttachment[]> {
    const data = await this.get<OpCollection<OpAttachment>>(
      `/api/v3/work_packages/${wpId}/attachments?pageSize=100`,
    );
    return data._embedded?.elements ?? [];
  }

  /** Watchers ของ work package — best-effort (บาง instance อาจไม่มี endpoint) */
  async listWorkPackageWatchers(
    wpId: number,
  ): Promise<{ id: number; name: string; href?: string }[]> {
    try {
      const data = await this.get<
        OpCollection<{ id?: number; name?: string; _links?: { self?: { href?: string; title?: string } } }>
      >(`/api/v3/work_packages/${wpId}/watchers?pageSize=100`);
      return (data._embedded?.elements ?? [])
        .map((w) => {
          const href = w._links?.self?.href ?? undefined;
          const id = typeof w.id === 'number' ? w.id : idFromHref(href);
          if (id == null) return null;
          return {
            id,
            name: (w.name || w._links?.self?.title || `User ${id}`).trim(),
            ...(href ? { href } : {}),
          };
        })
        .filter((row): row is { id: number; name: string; href?: string } => row != null);
    } catch {
      return [];
    }
  }

  async listWorkPackageTimeEntries(wpId: number): Promise<OpTimeEntry[]> {
    const entries: OpTimeEntry[] = [];
    for await (const entry of this.paginateTimeEntries({ workPackageId: wpId })) {
      entries.push(entry);
    }
    return entries;
  }

  async createTimeEntry(payload: {
    workPackageId: number;
    hours: string;
    spentOn: string;
    comment?: string;
    activityId?: number;
    /** myProject user the hours belong to; without it they are logged for the owner of the API token. */
    opUserId?: number;
  }): Promise<OpTimeEntry> {
    const body: Record<string, unknown> = {
      hours: payload.hours,
      spentOn: payload.spentOn,
      _links: {
        workPackage: { href: `/api/v3/work_packages/${payload.workPackageId}` },
      },
    };
    if (payload.comment) {
      body['comment'] = { raw: payload.comment };
    }
    if (payload.activityId) {
      (body['_links'] as Record<string, unknown>)['activity'] = {
        href: `/api/v3/time_entries/activities/${payload.activityId}`,
      };
    }
    if (payload.opUserId) {
      (body['_links'] as Record<string, unknown>)['user'] = { href: `/api/v3/users/${payload.opUserId}` };
    }
    return this.request<OpTimeEntry>('/api/v3/time_entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /** Kinds of work (Development, Testing, …) hours can be logged under on this ticket. Nothing is saved. */
  async getTimeActivities(workPackageId: number): Promise<TimeActivity[]> {
    const form = await this.request<{
      _embedded?: {
        schema?: { activity?: { _embedded?: { allowedValues?: { id?: number; name?: string; default?: boolean }[] } } };
      };
    }>('/api/v3/time_entries/form', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ _links: { workPackage: { href: `/api/v3/work_packages/${workPackageId}` } } }),
    });
    return (form?._embedded?.schema?.activity?._embedded?.allowedValues ?? [])
      .filter((a): a is { id: number; name?: string; default?: boolean } => typeof a.id === 'number')
      .map((a) => ({ id: a.id, name: String(a.name ?? a.id), isDefault: a.default === true }));
  }

  /** The account the API token belongs to: myProject shows it as the author of everything written here. */
  async getCurrentUser(): Promise<{ id: number; name: string }> {
    const me = await this.request<{ id: number; name?: string }>('/api/v3/users/me', { method: 'GET' });
    return { id: me.id, name: me.name ?? '' };
  }

  async createWorkPackage(
    projectId: string | number,
    payload: {
      subject: string;
      description?: string;
      typeId?: number;
      priorityId?: number;
      assigneeId?: number;
      estimatedHours?: number;
      startDate?: string | null;
      dueDate?: string | null;
      customFields?: Record<string, string | null | undefined>;
    },
  ): Promise<OpWorkPackage> {
    const body: Record<string, unknown> = {
      subject: payload.subject,
    };
    if (payload.description) {
      body['description'] = { raw: payload.description };
    }
    if (payload.estimatedHours && payload.estimatedHours > 0) {
      const totalMinutes = Math.max(1, Math.round(payload.estimatedHours * 60));
      const h = Math.floor(totalMinutes / 60);
      const m = totalMinutes % 60;
      body['estimatedTime'] = h > 0 && m > 0 ? `PT${h}H${m}M` : h > 0 ? `PT${h}H` : `PT${m}M`;
    }
    if (payload.startDate) {
      body['startDate'] = payload.startDate;
    }
    if (payload.dueDate) {
      body['dueDate'] = payload.dueDate;
    }
    if (payload.customFields) {
      for (const [k, v] of Object.entries(payload.customFields)) {
        if (/^customField\d+$/.test(k) && v) {
          body[k] = v;
        }
      }
    }
    const links: Record<string, unknown> = {};
    if (payload.typeId) {
      links['type'] = { href: `/api/v3/types/${payload.typeId}` };
    }
    if (payload.priorityId) {
      links['priority'] = { href: `/api/v3/priorities/${payload.priorityId}` };
    }
    if (payload.assigneeId) {
      links['assignee'] = { href: `/api/v3/users/${payload.assigneeId}` };
    }
    if (Object.keys(links).length > 0) {
      body['_links'] = links;
    }
    const encoded = encodeURIComponent(String(projectId));
    return this.request<OpWorkPackage>(`/api/v3/projects/${encoded}/work_packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async listProjects(params?: { pageSize?: number }): Promise<OpProject[]> {
    const projects: OpProject[] = [];
    const pageSize = params?.pageSize ?? 100;
    let offset = 1;
    for (;;) {
      const query = new URLSearchParams({ pageSize: String(pageSize), offset: String(offset) });
      const page = await this.get<OpCollection<OpProject>>(`/api/v3/projects?${query.toString()}`);
      const elements = page._embedded?.elements ?? [];
      projects.push(...elements);
      if (elements.length < pageSize) {
        break;
      }
      offset += 1;
    }
    return projects;
  }

  async listStatuses(): Promise<OpStatus[]> {
    const data = await this.get<OpCollection<OpStatus>>('/api/v3/statuses?pageSize=200');
    return data._embedded?.elements ?? [];
  }

  async listTypes(): Promise<OpType[]> {
    const data = await this.get<OpCollection<OpType>>('/api/v3/types?pageSize=200');
    return data._embedded?.elements ?? [];
  }

  async listRoles(): Promise<OpRole[]> {
    const roles: OpRole[] = [];
    const pageSize = 200;
    let offset = 1;
    for (;;) {
      const query = new URLSearchParams({ pageSize: String(pageSize), offset: String(offset) });
      const page = await this.get<OpCollection<OpRole>>(`/api/v3/roles?${query.toString()}`);
      const elements = page._embedded?.elements ?? [];
      roles.push(...elements);
      if (elements.length < pageSize) break;
      offset += 1;
    }
    return roles;
  }

  async listGroups(params?: { pageSize?: number }): Promise<OpGroup[]> {
    const groups: OpGroup[] = [];
    const pageSize = params?.pageSize ?? 100;
    let offset = 1;
    for (;;) {
      const query = new URLSearchParams({ pageSize: String(pageSize), offset: String(offset) });
      const page = await this.get<OpCollection<OpGroup>>(`/api/v3/groups?${query.toString()}`);
      const elements = page._embedded?.elements ?? [];
      groups.push(...elements);
      if (elements.length < pageSize) break;
      offset += 1;
    }
    return groups;
  }

  async getGroup(groupId: number): Promise<OpGroup | null> {
    try {
      return await this.get<OpGroup>(`/api/v3/groups/${groupId}`);
    } catch {
      return null;
    }
  }

  /**
   * ดึง user id สมาชิกในกลุ่ม — จาก _embedded.members, _links.members หรือ memberships ของกลุ่ม
   */
  async listGroupMemberUserIds(groupId: number): Promise<number[]> {
    const ids = new Set<number>();

    const collectFromGroup = (group: OpGroup | null | undefined) => {
      if (!group) return;
      for (const member of group._embedded?.members ?? group._embedded?.elements ?? []) {
        if (typeof member?.id === 'number') ids.add(member.id);
      }
      const memberLinks = group._links?.members;
      if (Array.isArray(memberLinks)) {
        for (const link of memberLinks) {
          const id = idFromHref(link?.href);
          if (id != null) ids.add(id);
        }
      }
    };

    collectFromGroup(await this.getGroup(groupId));
    if (ids.size === 0) {
      try {
        collectFromGroup(
          await this.get<OpGroup>(`/api/v3/groups/${groupId}?select=id,name,members,_links,_embedded`),
        );
      } catch {
        // ignore select variants
      }
    }

    return [...ids];
  }

  /** รวม Priority + TimeEntryActivity + /enumerations (ถ้ามี) */
  async listEnumerations(): Promise<OpEnumeration[]> {
    const out: OpEnumeration[] = [];
    const seen = new Set<number>();

    const pushAll = (items: OpEnumeration[], fallbackType: string) => {
      for (const item of items) {
        if (typeof item?.id !== 'number' || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push({
          ...item,
          _type: item._type || fallbackType,
          name: item.name ?? `Enumeration ${item.id}`,
          active: item.active !== false,
        });
      }
    };

    for (const path of [
      { href: '/api/v3/enumerations?pageSize=200', type: 'Enumeration' },
      { href: '/api/v3/priorities?pageSize=200', type: 'Priority' },
      { href: '/api/v3/time_entries/activities?pageSize=200', type: 'TimeEntryActivity' },
    ]) {
      try {
        const page = await this.get<OpCollection<OpEnumeration>>(path.href);
        pushAll(page._embedded?.elements ?? [], path.type);
      } catch {
        // endpoint may not exist on older OP — skip
      }
    }
    return out;
  }

  /**
   * Scans recent work package schemas on OpenProject API v3 to discover all customField* keys, labels, and data types.
   */
  async discoverCustomFieldsFromSchemas(sampleSize = 40): Promise<DiscoveredOpCustomField[]> {
    const query = new URLSearchParams({
      pageSize: String(sampleSize),
      offset: '1',
      sortBy: JSON.stringify([['updatedAt', 'desc']]),
    });
    const page = await this.get<OpCollection<OpWorkPackage>>(`/api/v3/work_packages?${query.toString()}`);
    const elements = page._embedded?.elements ?? [];
    const seenSchemas = new Set<string>();
    const discovered = new Map<string, DiscoveredOpCustomField>();

    for (const wp of elements) {
      const schemaLink = wp._links?.['schema'];
      const href = Array.isArray(schemaLink) ? schemaLink[0]?.href : schemaLink?.href;
      if (!href || seenSchemas.has(href)) continue;
      seenSchemas.add(href);
      try {
        const schemaObj = await this.get<
          Record<
            string,
            {
              name?: string;
              type?: string;
              _links?: {
                allowedValues?:
                  | { href?: string | null; title?: string }[]
                  | { href?: string | null };
              };
              allowedValues?: { id?: number; name?: string; value?: string; title?: string }[];
            }
          >
        >(href);
        const typeLink = wp._links?.['type'];
        const sampleWpType = (Array.isArray(typeLink) ? typeLink[0]?.title : typeLink?.title) ?? undefined;
        for (const [key, meta] of Object.entries(schemaObj ?? {})) {
          if (!/^customField\d+$/.test(key) || discovered.has(key)) continue;
          const name = String(meta?.name ?? key).trim();
          // Skip visual separator dummy fields like "--------------"
          if (/^[-_=]{3,}$/.test(name)) continue;
          const options: { id?: number; name: string }[] = [];
          if (Array.isArray(meta.allowedValues)) {
            for (const opt of meta.allowedValues) {
              const label = String(opt?.name ?? opt?.title ?? opt?.value ?? '').trim();
              if (!label) continue;
              options.push({
                ...(typeof opt.id === 'number' ? { id: opt.id } : {}),
                name: label,
              });
            }
          }
          const allowedLink = meta._links?.allowedValues;
          if (Array.isArray(allowedLink) && options.length === 0) {
            for (const link of allowedLink) {
              const label = String(link?.title ?? '').trim();
              const id = idFromHref(link?.href);
              if (!label && id == null) continue;
              options.push({
                ...(id != null ? { id } : {}),
                name: label || `Option ${id}`,
              });
            }
          }
          discovered.set(key, {
            key,
            name,
            type: String(meta?.type ?? 'String'),
            sampleWpType,
            ...(options.length ? { options } : {}),
          });
        }
      } catch {
        // Ignore individual inaccessible schema links
      }
    }

    return Array.from(discovered.values()).sort((a, b) => {
      const na = Number(a.key.replace('customField', '')) || 0;
      const nb = Number(b.key.replace('customField', '')) || 0;
      return na - nb;
    });
  }

  async listVersions(projectId: number): Promise<OpVersion[]> {
    const data = await this.get<OpCollection<OpVersion>>(
      `/api/v3/projects/${projectId}/versions?pageSize=200`,
    );
    return data._embedded?.elements ?? [];
  }

  /**
   * สมาชิกของโปรเจกต์ (หรือทั้งหมดถ้าไม่ระบุ) — OpenProject `/api/v3/memberships`
   * `project` รับ identifier หรือ numeric id
   */
  async listMemberships(params?: { project?: string; pageSize?: number }): Promise<OpMembership[]> {
    const memberships: OpMembership[] = [];
    const pageSize = params?.pageSize ?? 100;
    let offset = 1;
    const filters: unknown[] = [];
    if (params?.project?.trim()) {
      filters.push({ project: { operator: '=', values: [params.project.trim()] } });
    }
    for (;;) {
      const query = new URLSearchParams({ pageSize: String(pageSize), offset: String(offset) });
      if (filters.length) {
        query.set('filters', JSON.stringify(filters));
      }
      const page = await this.get<OpCollection<OpMembership>>(`/api/v3/memberships?${query.toString()}`);
      const elements = page._embedded?.elements ?? [];
      memberships.push(...elements);
      if (elements.length < pageSize) {
        break;
      }
      offset += 1;
    }
    return memberships;
  }

  async patchStatus(opId: number, statusId: number, lockVersion: number): Promise<OpWorkPackage> {
    return this.request<OpWorkPackage>(`/api/v3/work_packages/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lockVersion,
        _links: {
          status: { href: `/api/v3/statuses/${statusId}` },
        },
      }),
    });
  }

  userIdFromTimeEntry(entry: OpTimeEntry): number | null {
    return idFromHref(entry._links?.user?.href);
  }

  async listUsers(params?: {
    pageSize?: number;
    offset?: number;
    status?: string;
  }): Promise<OpCollection<OpUser>> {
    const filters: unknown[] = [];
    if (params?.status) {
      filters.push({ status: { operator: '=', values: [params.status] } });
    }
    const query = new URLSearchParams({
      pageSize: String(params?.pageSize ?? 100),
      offset: String(params?.offset ?? 1),
    });
    if (filters.length > 0) {
      query.set('filters', JSON.stringify(filters));
    }
    return this.get<OpCollection<OpUser>>(`/api/v3/users?${query.toString()}`);
  }

  async *paginateUsers(params?: {
    status?: string;
    pageSize?: number;
  }): AsyncGenerator<OpUser> {
    const pageSize = params?.pageSize ?? 100;
    let offset = 1;
    for (;;) {
      const page = await this.listUsers({ ...params, pageSize, offset });
      const elements = page._embedded?.elements ?? [];
      for (const item of elements) {
        yield item;
      }
      if (elements.length < pageSize) {
        break;
      }
      offset += 1;
    }
  }

  async getActivities(workPackageId: number): Promise<OpActivity[]> {
    const data = await this.get<OpCollection<OpActivity>>(
      `/api/v3/work_packages/${workPackageId}/activities?pageSize=200`,
    );
    return data._embedded?.elements ?? [];
  }

  async getUser(userId: number): Promise<OpUser | null> {
    try {
      return await this.get<OpUser>(`/api/v3/users/${userId}`);
    } catch {
      return null;
    }
  }

  async getWorkPackage(id: number): Promise<OpWorkPackage> {
    return this.get<OpWorkPackage>(`/api/v3/work_packages/${id}`);
  }

  /** PATCH assignee on a work package. Caller must pass the current lockVersion. */
  async patchAssignee(opId: number, opUserId: number, lockVersion: number): Promise<OpWorkPackage> {
    return this.request<OpWorkPackage>(`/api/v3/work_packages/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lockVersion,
        _links: {
          assignee: { href: `/api/v3/users/${opUserId}` },
        },
      }),
    });
  }

  /** PATCH startDate / dueDate on a work package. Caller must pass the current lockVersion. */
  async patchDates(
    opId: number,
    dates: { startDate?: string | null; dueDate?: string | null },
    lockVersion: number,
  ): Promise<OpWorkPackage> {
    const payload: Record<string, unknown> = { lockVersion };
    if (dates.startDate !== undefined) {
      payload['startDate'] = dates.startDate;
    }
    if (dates.dueDate !== undefined) {
      payload['dueDate'] = dates.dueDate;
    }
    return this.request<OpWorkPackage>(`/api/v3/work_packages/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  /** Unified PATCH for Work Package (used when OPENPROJECT_WRITEBACK=true). Caller must pass lockVersion. */
  async patchWorkPackage(
    opId: number,
    patch: {
      subject?: string;
      descriptionRaw?: string;
      statusId?: number;
      typeId?: number;
      priorityId?: number;
      assigneeOpUserId?: number | null;
      startDate?: string | null;
      dueDate?: string | null;
    },
    lockVersion: number,
  ): Promise<OpWorkPackage> {
    const payload: Record<string, unknown> = { lockVersion };
    const links: Record<string, unknown> = {};
    if (patch.subject !== undefined) payload['subject'] = patch.subject;
    if (patch.descriptionRaw !== undefined) payload['description'] = { raw: patch.descriptionRaw };
    if (patch.startDate !== undefined) payload['startDate'] = patch.startDate;
    if (patch.dueDate !== undefined) payload['dueDate'] = patch.dueDate;
    if (patch.statusId !== undefined) links['status'] = { href: `/api/v3/statuses/${patch.statusId}` };
    if (patch.typeId !== undefined) links['type'] = { href: `/api/v3/types/${patch.typeId}` };
    if (patch.priorityId !== undefined) links['priority'] = { href: `/api/v3/priorities/${patch.priorityId}` };
    if (patch.assigneeOpUserId !== undefined) {
      links['assignee'] =
        patch.assigneeOpUserId === null ? { href: null } : { href: `/api/v3/users/${patch.assigneeOpUserId}` };
    }
    if (Object.keys(links).length > 0) {
      payload['_links'] = links;
    }
    return this.request<OpWorkPackage>(`/api/v3/work_packages/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  /** A server-absolute API link (/api/v3/…) as a request path; drops the base URL's own path prefix. */
  private apiPath(href: string): string {
    let path = href;
    const basePath = new URL(this.baseUrl).pathname.replace(/\/+$/, '');
    if (basePath && path.startsWith(basePath + '/')) {
      path = path.slice(basePath.length);
    }
    if (!path.startsWith('/api/v3/')) {
      throw new Error(`unexpected myProject API link: ${href}`);
    }
    return path;
  }

  /** Read-only GET of an API link taken from another resource (e.g. a project's schema link). */
  async getApiResource<T>(href: string): Promise<T> {
    return this.get<T>(this.apiPath(href));
  }

  /** One project as myProject returns it (description, status, custom fields). */
  async getProjectRaw<T>(projectId: number): Promise<T> {
    return this.get<T>(`/api/v3/projects/${projectId}`);
  }

  /** Project form (`POST /projects/:id/form`): schema with allowed values, payload, validation. Saves nothing. */
  async getProjectForm(
    projectId: number,
    body: Record<string, unknown>,
  ): Promise<{ schema: Record<string, unknown>; validationErrors: Record<string, unknown>; payload: Record<string, unknown> }> {
    const form = await this.request<{
      _embedded?: {
        schema?: Record<string, unknown>;
        validationErrors?: Record<string, unknown>;
        payload?: Record<string, unknown>;
      };
    }>(`/api/v3/projects/${projectId}/form`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      schema: form?._embedded?.schema ?? {},
      validationErrors: form?._embedded?.validationErrors ?? {},
      payload: form?._embedded?.payload ?? {},
    };
  }

  /** PATCH a project (name, status, description, project attributes). */
  async patchProject(projectId: number, body: Record<string, unknown>): Promise<unknown> {
    return this.request<unknown>(`/api/v3/projects/${projectId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /** Direct sub-projects of a project. */
  async listSubprojects(projectId: number): Promise<OpProject[]> {
    const filters = encodeURIComponent(JSON.stringify([{ parent_id: { operator: '=', values: [String(projectId)] } }]));
    const data = await this.get<OpCollection<OpProject>>(`/api/v3/projects?pageSize=100&filters=${filters}`);
    return data._embedded?.elements ?? [];
  }

  /** Number of memberships of a project (reads one row, uses the collection total). */
  async countProjectMemberships(projectId: number): Promise<number | null> {
    const filters = encodeURIComponent(JSON.stringify([{ project: { operator: '=', values: [String(projectId)] } }]));
    const data = await this.get<OpCollection<unknown>>(`/api/v3/memberships?pageSize=1&filters=${filters}`);
    return typeof data.total === 'number' ? data.total : null;
  }

  /**
   * Members behind a form schema's allowedValues link (assignee: /projects/:id/available_assignees,
   * user custom fields: /principals?filters=…). Read-only; asks for one large page.
   */
  async getAllowedPrincipals(href: string): Promise<
    { _type?: string; id?: number; name?: string; _links?: { self?: { href?: string } } }[]
  > {
    let path = this.apiPath(href);
    if (!/[?&]pageSize=/.test(path)) {
      path += `${path.includes('?') ? '&' : '?'}pageSize=500`;
    }
    const res = await this.get<{ _embedded?: { elements?: { _type?: string; id?: number; name?: string; _links?: { self?: { href?: string } } }[] } }>(path);
    return res._embedded?.elements ?? [];
  }

  /**
   * Validates a change without saving it (`POST /work_packages/:id/form`).
   * Returns the type-specific schema (with allowed option values) and any validation errors.
   */
  async getWorkPackageForm(
    opId: number,
    body: Record<string, unknown>,
  ): Promise<{
    schema: Record<string, unknown>;
    validationErrors: Record<string, unknown>;
    payload?: Record<string, unknown>;
  }> {
    const form = await this.request<{
      _embedded?: {
        schema?: Record<string, unknown>;
        validationErrors?: Record<string, unknown>;
        payload?: Record<string, unknown>;
      };
    }>(`/api/v3/work_packages/${opId}/form`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      schema: form?._embedded?.schema ?? {},
      validationErrors: form?._embedded?.validationErrors ?? {},
      payload: form?._embedded?.payload ?? {},
    };
  }

  /** PATCH a prepared body (custom fields etc.). Body must include the current lockVersion. */
  async patchWorkPackageRaw(opId: number, body: Record<string, unknown>): Promise<OpWorkPackage> {
    return this.request<OpWorkPackage>(`/api/v3/work_packages/${opId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /** Create form of a project (`POST /projects/:id/work_packages/form`): validates without creating anything. */
  async getCreateForm(
    projectId: string | number,
    body: Record<string, unknown>,
  ): Promise<{
    schema: Record<string, unknown>;
    validationErrors: Record<string, unknown>;
    payload: Record<string, unknown>;
  }> {
    const encoded = encodeURIComponent(String(projectId));
    const form = await this.request<{
      _embedded?: {
        schema?: Record<string, unknown>;
        validationErrors?: Record<string, unknown>;
        payload?: Record<string, unknown>;
      };
    }>(`/api/v3/projects/${encoded}/work_packages/form`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      schema: form?._embedded?.schema ?? {},
      validationErrors: form?._embedded?.validationErrors ?? {},
      payload: form?._embedded?.payload ?? {},
    };
  }

  /** POST a prepared body (validated with getCreateForm) to create a work package. */
  async createWorkPackageRaw(projectId: string | number, body: Record<string, unknown>): Promise<OpWorkPackage> {
    const encoded = encodeURIComponent(String(projectId));
    return this.request<OpWorkPackage>(`/api/v3/projects/${encoded}/work_packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async getAttachment(attachmentId: number): Promise<OpAttachment> {
    return this.get<OpAttachment>(`/api/v3/attachments/${attachmentId}`);
  }

  /** Fetches raw attachment bytes (capped at 25 MB) via OpenProject Basic Auth; never sends credentials off-origin. */
  async fetchAttachmentContent(
    attachmentId: number,
    downloadHref?: string | null,
  ): Promise<{ ok: boolean; status: number; contentType: string; bytes: Buffer | null; tooLarge?: boolean }> {
    const MAX_BYTES = 25 * 1024 * 1024;
    const base = this.baseUrl.replace(/\/+$/, '');
    const defaultUrl = `${base}/api/v3/attachments/${attachmentId}/content`;
    let url = defaultUrl;
    const rawHref = (downloadHref ?? '').trim();
    if (rawHref.startsWith('/')) {
      url = `${base}${rawHref}`;
    } else if (/^https?:\/\//i.test(rawHref)) {
      try {
        if (new URL(rawHref).origin === new URL(base).origin) {
          url = rawHref;
        }
      } catch {
        url = defaultUrl;
      }
    }

    const auth = Buffer.from(`apikey:${this.token}`).toString('base64');
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: '*/*',
        Authorization: `Basic ${auth}`,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, contentType: '', bytes: null };
    }
    const lenHeader = Number(response.headers.get('content-length') ?? 0);
    if (Number.isFinite(lenHeader) && lenHeader > MAX_BYTES) {
      return { ok: false, status: 413, contentType: '', bytes: null, tooLarge: true };
    }
    const ab = await response.arrayBuffer();
    if (ab.byteLength > MAX_BYTES) {
      return { ok: false, status: 413, contentType: '', bytes: null, tooLarge: true };
    }
    return {
      ok: true,
      status: response.status,
      contentType: (response.headers.get('content-type') || 'application/octet-stream').trim(),
      bytes: Buffer.from(ab),
    };
  }

  /** `notify: false` adds the comment without mailing the ticket's watchers. */
  async postActivityComment(wpId: number, commentMarkdown: string, options: { notify?: boolean } = {}): Promise<void> {
    const query = options.notify === false ? '?notify=false' : '';
    await this.request<unknown>(`/api/v3/work_packages/${wpId}/activities${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment: { raw: commentMarkdown } }),
    });
  }

  workPackageIdFromTimeEntry(entry: OpTimeEntry): number | null {
    return idFromHref(entry._links?.workPackage?.href);
  }

  /** Fetches raw avatar bytes from `/api/v3/users/:id/avatar` using API token Basic Auth. */
  async fetchUserAvatar(
    opUserId: number,
  ): Promise<{ ok: boolean; status: number; contentType: string; bytes: Buffer | null }> {
    const url = `${this.baseUrl.replace(/\/+$/, '')}/api/v3/users/${opUserId}/avatar`;
    const auth = Buffer.from(`apikey:${this.token}`).toString('base64');
    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'image/*,*/*;q=0.8',
        Authorization: `Basic ${auth}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, contentType: '', bytes: null };
    }
    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const ab = await response.arrayBuffer();
    return {
      ok: true,
      status: response.status,
      contentType,
      bytes: Buffer.from(ab),
    };
  }

  private async get<T>(path: string): Promise<T> {
    return this.request<T>(path, { method: 'GET' });
  }

  /**
   * One page of a long paged read (sync). A page failing ends the whole sync run, so it gets a longer
   * timeout and more, slower retries (2s → 30s) that also wait out an open circuit breaker.
   */
  private async getPage<T>(path: string): Promise<T> {
    let lastError: unknown;
    for (let round = 0; round <= this.pageRetries; round++) {
      try {
        return await this.request<T>(path, { method: 'GET' }, 0, { timeoutMs: this.pageTimeoutMs, retries: 0 });
      } catch (err) {
        lastError = err;
        if (!isTransientOpenProjectError(err) || round === this.pageRetries) {
          break;
        }
        await this.sleepImpl(pageRetryDelayMs(round));
      }
    }
    throw lastError;
  }

  private async request<T>(
    path: string,
    init: RequestInit,
    attempt = 0,
    policy: { timeoutMs: number; retries: number } = { timeoutMs: this.timeoutMs, retries: 3 },
  ): Promise<T> {
    const breaker = breakerFor(this.baseUrl);
    breaker.assertClosed('OpenProject');

    const method = (init.method ?? 'GET').toUpperCase();
    const retryable = isIdempotentMethod(method);
    const url = `${this.baseUrl.replace(/\/+$/, '')}${path}`;
    const auth = Buffer.from(`apikey:${this.token}`).toString('base64');

    const timeout = init.signal ?? AbortSignal.timeout(policy.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        signal: this.deadline ? AbortSignal.any([timeout, this.deadline]) : timeout,
        headers: {
          Accept: 'application/hal+json, application/json',
          Authorization: `Basic ${auth}`,
          ...outgoingTraceHeaders(),
          ...(init.headers ?? {}),
        },
      });
    } catch (err) {
      if (retryable && attempt < policy.retries && !this.deadline?.aborted) {
        await sleep(backoffWithJitterMs(attempt), this.deadline);
        return this.request<T>(path, init, attempt + 1, policy);
      }
      breaker.recordFailure();
      throw err;
    }

    if (response.status === 429 || response.status >= 500) {
      if (retryable && attempt < policy.retries) {
        const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
        await sleep(backoffWithJitterMs(attempt, retryAfter), this.deadline);
        return this.request<T>(path, init, attempt + 1, policy);
      }
      if (response.status >= 500) {
        breaker.recordFailure();
      }
      const body = await response.text().catch(() => '');
      throw new OpenProjectHttpError(response.status, `OpenProject ${response.status} ${path}: ${body.slice(0, 300)}`);
    }

    breaker.recordSuccess();
    if (!response.ok) {
      const body = await response.text();
      throw new OpenProjectHttpError(response.status, `OpenProject ${response.status} ${path}: ${body.slice(0, 300)}`);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }
}

function positiveOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function sleep(ms: number, until?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (until?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      until?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    until?.addEventListener('abort', done, { once: true });
  });
}
