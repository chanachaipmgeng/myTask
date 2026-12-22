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
  close(): Promise<void>;
}

/** Read-only myProject stand-in: work packages, their history, users and no time entries. Everything else is 404. */
export async function startFakeOpenProject(): Promise<FakeOpenProject> {
  const tickets = new Map<number, OpWorkPackage>();
  const activities = new Map<number, OpActivity[]>();
  const activityCalls: number[] = [];
  const failActivitiesFor = new Set<number>();

  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) =>
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    const collection = (elements: unknown[]) =>
      send(200, { total: elements.length, count: elements.length, _embedded: { elements } });
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://fake');
    if (req.method !== 'GET') return send(405, {});
    if (pathname === '/api/v3/work_packages') {
      return collection(searchParams.get('offset') === '1' ? [...tickets.values()] : []);
    }
    if (pathname === '/api/v3/time_entries') return collection([]);
    const history = /^\/api\/v3\/work_packages\/(\d+)\/activities$/.exec(pathname);
    if (history) {
      const id = Number(history[1]);
      activityCalls.push(id);
      // 422 is not retried by the client, so a failing ticket does not slow the test down.
      return failActivitiesFor.has(id) ? send(422, {}) : collection(activities.get(id) ?? []);
    }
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
