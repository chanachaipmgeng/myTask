import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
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
  close(): Promise<void>;
}

/** Read-only myProject stand-in: work packages, their history and users; the other parts of a ticket are empty. */
export async function startFakeOpenProject(): Promise<FakeOpenProject> {
  const tickets = new Map<number, OpWorkPackage>();
  const activities = new Map<number, OpActivity[]>();
  const activityCalls: number[] = [];
  const failActivitiesFor = new Set<number>();
  const opened: number[] = [];
  const listed = new Map<number, OpWorkPackage>();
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
    if (req.method !== 'GET') return send(405, {});
    if (pathname === '/api/v3/work_packages') {
      return collection(searchParams.get('offset') === '1' ? [...tickets.values()].map((t) => listed.get(t.id) ?? t) : []);
    }
    if (pathname === '/api/v3/time_entries') return collection([]);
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
