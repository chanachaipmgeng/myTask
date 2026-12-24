import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import type { OpTimeEntry, OpUser } from '../../src/integrations/openproject/openproject.client';
import type { OpActivity, OpWorkPackage } from '../../src/integrations/openproject/openproject.mapper';

export interface FakeOpenProject {
  url: string;
  tickets: Map<number, OpWorkPackage>;
  activities: Map<number, OpActivity[]>;
  /** Work package ids whose history was read, in order. */
  activityCalls: number[];
  failActivitiesFor: Set<number>;
  /** Single tickets read (GET /work_packages/:id), in order. */
  opened: number[];
  /** Answer every request with an error, as when myProject cannot be used. */
  down: boolean;
  /** Accept requests but never answer. */
  hang: boolean;
  /** What the list pages say when it differs from the ticket itself, as when a page was read earlier. */
  listed: Map<number, OpWorkPackage>;
  /** Tickets no list page has, as when myProject has not changed them since the last sync. */
  notOnPages: Set<number>;
  /** Attachment id → href of what it is attached to; the file content is `file <id>`. */
  attachments: Map<number, string>;
  timeEntries: OpTimeEntry[];
  /** Filters each list of time entries was asked with, in order. */
  timeEntryCalls: string[];
  /** Accounts the user list has. */
  users: OpUser[];
  /** Status list; while it is empty the type, status and role lists cannot be read. */
  statuses: { id: number; name: string; isClosed?: boolean }[];
  /** Project members a ticket can be assigned to; while it is empty nothing can be written. */
  members: OpUser[];
  /** Changes and comments written, in order. */
  written: { path: string; body: Record<string, unknown> }[];
  close(): Promise<void>;
}

const memberLinks = { allowedValues: { href: '/api/v3/projects/7/available_assignees' } };
const ownerSchema = {
  assignee: { type: 'User', name: 'Assignee', writable: true, _links: memberLinks },
  customField42: { type: 'User', name: 'Programmer', writable: true, _links: memberLinks },
};

/**
 * myProject stand-in: work packages, their history and users; the other parts of a ticket are empty.
 * Read-only until it has `members`, which let the Assignee and Programmer be changed and comments be added.
 */
export async function startFakeOpenProject(): Promise<FakeOpenProject> {
  const tickets = new Map<number, OpWorkPackage>();
  const activities = new Map<number, OpActivity[]>();
  const activityCalls: number[] = [];
  const failActivitiesFor = new Set<number>();
  const opened: number[] = [];
  const listed = new Map<number, OpWorkPackage>();
  const notOnPages = new Set<number>();
  const attachments = new Map<number, string>();
  const timeEntries: OpTimeEntry[] = [];
  const timeEntryCalls: string[] = [];
  const statuses: FakeOpenProject['statuses'] = [];
  const users: OpUser[] = [];
  const members: OpUser[] = [];
  const written: FakeOpenProject['written'] = [];
  const state = { down: false, hang: false };

  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) =>
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    const collection = (elements: unknown[]) =>
      send(200, { total: elements.length, count: elements.length, _embedded: { elements } });
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://fake');
    if (state.hang) return;
    // 422 is not retried by the client, so failures do not slow the tests down.
    if (state.down) return send(422, {});
    if (req.method !== 'GET') {
      const target = /^\/api\/v3\/work_packages\/(\d+)(\/form|\/activities)?$/.exec(pathname);
      const ticket = target ? tickets.get(Number(target[1])) : undefined;
      if (!target || !ticket || members.length === 0) return send(405, {});
      let text = '';
      req.on('data', (chunk: Buffer) => (text += chunk.toString()));
      req.on('end', () => {
        const body = JSON.parse(text || '{}') as Record<string, unknown>;
        if (target[2] === '/form') return send(200, { _embedded: { schema: ownerSchema, payload: {}, validationErrors: {} } });
        written.push({ path: pathname, body });
        if (target[2]) return send(201, {});
        const links = Object.fromEntries(
          Object.entries((body['_links'] ?? {}) as Record<string, { href: string }>).map(([key, link]) => [
            key,
            { ...link, title: members.find((m) => link.href.endsWith(`/${m.id}`))?.name },
          ]),
        );
        const saved = { ...ticket, updatedAt: new Date().toISOString(), _links: { ...ticket._links, ...links } } as OpWorkPackage;
        tickets.set(ticket.id, saved);
        return send(200, saved);
      });
      return;
    }
    if (pathname === '/api/v3/projects/7/available_assignees') return collection(members);
    if (pathname === '/api/v3/work_packages') {
      if (searchParams.get('offset') !== '1') return collection([]);
      const wanted = (JSON.parse(searchParams.get('filters') ?? '[]') as { id?: { values: string[] } }[]).find((f) => f.id)?.id?.values;
      if (wanted) {
        return collection([...tickets.values()].filter((t) => wanted.includes(String(t.id))));
      }
      if (searchParams.get('select')) return collection([...tickets.keys()].map((id) => ({ id })));
      return collection([...tickets.values()].filter((t) => !notOnPages.has(t.id)).map((t) => listed.get(t.id) ?? t));
    }
    if (pathname === '/api/v3/time_entries') {
      if (searchParams.get('offset') !== '1') return collection([]);
      const filters = searchParams.get('filters') ?? '[]';
      timeEntryCalls.push(filters);
      const changed = (JSON.parse(filters) as { updatedAt?: { values: string[] } }[]).find((f) => f.updatedAt)?.updatedAt?.values;
      return collection(timeEntries.filter((e) => !changed || (e.updatedAt ?? '') >= changed[0]!));
    }
    if (statuses.length > 0) {
      if (pathname === '/api/v3/statuses') return collection(statuses);
      if (/^\/api\/v3\/(types|roles|priorities)$/.test(pathname)) return collection([]);
    }
    const history = /^\/api\/v3\/work_packages\/(\d+)\/activities$/.exec(pathname);
    if (history) {
      const id = Number(history[1]);
      activityCalls.push(id);
      return failActivitiesFor.has(id) ? send(422, {}) : collection(activities.get(id) ?? []);
    }
    const one = /^\/api\/v3\/work_packages\/(\d+)$/.exec(pathname);
    if (one) {
      const id = Number(one[1]);
      opened.push(id);
      return tickets.has(id) ? send(200, tickets.get(id)) : send(404, {});
    }
    if (/^\/api\/v3\/work_packages\/\d+\/(relations|attachments|watchers)$/.test(pathname)) return collection([]);
    const file = /^\/api\/v3\/attachments\/(\d+)(\/content)?$/.exec(pathname);
    if (file && attachments.has(Number(file[1]))) {
      if (file[2]) return res.writeHead(200, { 'Content-Type': 'image/png' }).end(`file ${file[1]}`);
      return send(200, {
        id: Number(file[1]),
        fileName: 'image.png',
        contentType: 'image/png',
        _links: { container: { href: attachments.get(Number(file[1])) } },
      });
    }
    if (pathname === '/api/v3/users') return collection(users);
    const user = /^\/api\/v3\/users\/(\d+)$/.exec(pathname);
    if (user) return send(200, { id: Number(user[1]), name: `User ${user[1]}` });
    return send(404, {});
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', () => ready()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    tickets,
    activities,
    activityCalls,
    failActivitiesFor,
    opened,
    get down() {
      return state.down;
    },
    set down(value: boolean) {
      state.down = value;
    },
    get hang() {
      return state.hang;
    },
    set hang(value: boolean) {
      state.hang = value;
    },
    listed,
    notOnPages,
    attachments,
    timeEntries,
    timeEntryCalls,
    statuses,
    users,
    members,
    written,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

export function fakeTicket(id: number, updatedAt: string, status: 'Closed' | 'In progress'): OpWorkPackage {
  return {
    id,
    subject: `Ticket ${id}`,
    estimatedTime: 'PT6H',
    dueDate: '2026-11-20',
    createdAt: '2026-11-01T03:00:00Z',
    updatedAt,
    _links: {
      status: { href: '/api/v3/statuses/1', title: status },
      type: { href: '/api/v3/types/1', title: 'Bug' },
      project: { href: '/api/v3/projects/7', title: 'Demo' },
      assignee: { href: '/api/v3/users/10', title: 'Itsara' },
    },
  };
}

export function closedAt(at: string): OpActivity[] {
  return [{ createdAt: at, details: [{ raw: 'Status changed from In progress to Closed' }] }];
}
