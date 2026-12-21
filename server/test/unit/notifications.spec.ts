import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Ticket, TicketDispute } from '../../../shared/domain/models';
import {
  BellScopeContext,
  bellScopesFor,
  defaultBellScope,
  isQaBounce,
  scopeAlerts,
} from '../../../shared/domain/notifications';
import { NotificationsController } from '../../src/api/notifications.controller';
import { readConfig } from '../../src/config';
import { resetOpsAlertCooldownForTest, sendOpsAlert } from '../../src/common/ops-alert';
import { markAlertsRead } from '../../src/data/notifications.repo';
import { mergeAlertRules } from '../../src/data/settings.repo';
import { Db } from '../../src/db/db.service';
import { TeamsOutboxService } from '../../src/integrations/teams/teams-outbox.service';
import { NotificationsService } from '../../src/notifications/notifications.service';

describe('P22-3 notifications - domain', () => {
  it('detects a QA bounce only from a QA stage back to development', () => {
    assert.equal(isQaBounce('Ready for QA', 'In Progress'), true);
    assert.equal(isQaBounce('In QA', 'Reopened'), true);
    assert.equal(isQaBounce('In QA', 'Done'), false);
    assert.equal(isQaBounce('In Progress', 'Reopened'), false);
    assert.equal(isQaBounce('Code Review', 'In Progress'), false);
    assert.equal(isQaBounce(null, 'In Progress'), false);
  });

  const ctx: BellScopeContext = {
    meId: 'me',
    myTeamIds: new Set(['rd']),
    personTeam: (id) => ({ me: 'rd', mate: 'rd', other: 'qa' })[id as 'me'] ?? null,
    ticketPeople: (id) => ({ T1: ['me'], T2: ['mate'], T3: ['other'], T4: [] })[id as 'T1'] ?? [],
  };
  const alerts = ['T1', 'T2', 'T3', 'T4'].map((ticketId) => ({ ticketId }));

  it('scopes ticket alerts to my work, my teams or everything', () => {
    assert.deepEqual(scopeAlerts(alerts, 'mine', ctx).map((a) => a.ticketId), ['T1']);
    assert.deepEqual(scopeAlerts(alerts, 'team', ctx).map((a) => a.ticketId), ['T1', 'T2']);
    assert.equal(scopeAlerts(alerts, 'all', ctx).length, 4);
  });

  it('members only get their own scope; leads default to their team', () => {
    assert.deepEqual(bellScopesFor('member'), ['mine']);
    assert.deepEqual(bellScopesFor('lead'), ['mine', 'team', 'all']);
    assert.equal(defaultBellScope('member', true), 'mine');
    assert.equal(defaultBellScope('lead', true), 'team');
    assert.equal(defaultBellScope('admin', false), 'all');
  });

  it('event switches default on and can be turned off', () => {
    const on = mergeAlertRules({});
    assert.equal(on.notifyDisputes, true);
    assert.equal(on.notifyRubricChanges, true);
    assert.equal(on.notifyQaBounce, true);
    const off = mergeAlertRules({ notifyDisputes: false, notifyQaBounce: false });
    assert.equal(off.notifyDisputes, false);
    assert.equal(off.notifyRubricChanges, true);
    assert.equal(off.notifyQaBounce, false);
  });
});

interface Inserted {
  recipients: string[];
  kind: string;
  dedupeKey: string | null;
  body: string;
}

function person(id: string, access: string, teamId: string | null) {
  return {
    id,
    nickname: id.toUpperCase(),
    full_name: id,
    role_title: '',
    level: 'L2',
    track: 'RND',
    planned_md: 5,
    team_id: teamId,
    access,
    email: null,
    gitlab_username: null,
    openproject_user_id: null,
    active: true,
  };
}

/** Routes the service's SQL by table; records notification inserts. */
function fakeDb(opts: { settings?: Record<string, unknown> } = {}) {
  const inserted: Inserted[] = [];
  const people = [
    person('lead1', 'lead', 'rd'),
    person('dev1', 'member', 'rd'),
    person('admin1', 'admin', 'ops'),
    person('admin2', 'admin', 'ops'),
  ];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO notifications')) {
        inserted.push({
          recipients: params[0] as string[],
          kind: params[1] as string,
          body: params[3] as string,
          dedupeKey: (params[6] as string | null) ?? null,
        });
        return (params[0] as string[]).map((_, i) => ({ id: String(i + 1) }));
      }
      if (sql.includes('FROM settings')) {
        return opts.settings ? [{ value: { alertRules: opts.settings } }] : [];
      }
      if (sql.includes('FROM people')) return people;
      if (sql.includes('has_webhook')) return [{ id: 'rd', name: 'RD', teams_channel: null, has_webhook: true }];
      if (sql.includes('FROM teams')) return [{ id: 'rd', department_id: 'd', name: 'RD', lead_id: 'lead1' }];
      if (sql.includes('project_alert_routes')) return [];
      return [];
    },
    one: async () => null,
    audit: async () => undefined,
  } as unknown as Db;
  return { db, inserted };
}

function fakeOutbox(hasWebhook: boolean) {
  const posts: { text: string; teamId: string | null | undefined }[] = [];
  const outbox = {
    webhookUrl: async () => (hasWebhook ? 'https://teams.example/hook' : ''),
    sendTeams: async (text: string, _s: string, _a: string | null, o: { teamId?: string | null } = {}) => {
      posts.push({ text, teamId: o.teamId });
      return { sent: true, queued: false };
    },
  } as unknown as TeamsOutboxService;
  return { outbox, posts };
}

const ticket = { id: 'OP-1', title: 'งานทดสอบ', assigneeId: 'dev1', programmerId: 'dev1' } as Ticket;

describe('P22-3 notifications - service', () => {
  it('sends a score review request to the team lead, not the requester', async () => {
    const { db, inserted } = fakeDb();
    const { outbox, posts } = fakeOutbox(true);
    const dispute = {
      disputeCode: 'DSP-1',
      requesterId: 'dev1',
      requestedFlag: 'onTime',
      scoreBefore: 60,
      scoreProjected: 80,
      reason: 'รอคิว QA',
    } as unknown as TicketDispute;
    await new NotificationsService(db, outbox).disputeOpened(dispute, ticket);
    assert.equal(inserted.length, 1);
    assert.deepEqual(inserted[0]!.recipients, ['lead1']);
    assert.equal(inserted[0]!.dedupeKey, 'dispute:DSP-1');
    assert.match(inserted[0]!.body, /^DEV1 /, 'uses the nickname, not the id');
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.teamId, 'rd');
  });

  it('tells the requester the outcome of a score review request, on the bell only', async () => {
    const { db, inserted } = fakeDb();
    const { outbox, posts } = fakeOutbox(true);
    const service = new NotificationsService(db, outbox);
    const resolved = {
      disputeCode: 'DSP-2',
      ticketId: 'OP-1',
      requesterId: 'dev1',
      requestedFlag: 'BLK',
      status: 'APPROVED',
      reviewerId: 'lead1',
      reviewerComment: 'หลักฐานครบ',
    } as unknown as TicketDispute;
    await service.disputeResolved(resolved);
    assert.equal(inserted.length, 1);
    assert.deepEqual(inserted[0]!.recipients, ['dev1']);
    assert.equal(inserted[0]!.kind, 'dispute-resolved');
    assert.equal(inserted[0]!.dedupeKey, 'dispute-resolved:DSP-2');
    assert.match(inserted[0]!.body, /^LEAD1 อนุมัติ/, 'names the reviewer by nickname');
    assert.match(inserted[0]!.body, /BLK/);
    assert.match(inserted[0]!.body, /หลักฐานครบ/);
    assert.equal(posts.length, 0, 'a personal outcome is not posted to the team channel');

    await service.disputeResolved({ ...resolved, disputeCode: 'DSP-3', status: 'REJECTED', reviewerComment: '' } as TicketDispute);
    assert.match(inserted[1]!.body, /ปฏิเสธ.*คะแนนใบงานคงเดิม/);

    await service.disputeResolved({ ...resolved, status: 'PENDING' } as TicketDispute);
    await service.disputeResolved({ ...resolved, reviewerId: 'dev1' } as TicketDispute);
    assert.equal(inserted.length, 2, 'nothing for a pending request or a self-resolved one');
  });

  it('keeps the bell but skips Teams when the switch is off', async () => {
    const { db, inserted } = fakeDb({ settings: { notifyRubricChanges: false } });
    const { outbox, posts } = fakeOutbox(true);
    await new NotificationsService(db, outbox).rubricChangeProposed({
      requestId: 7,
      rubricId: 'rnd-default',
      kind: 'update',
      proposedBy: 'admin1',
    });
    assert.deepEqual(inserted[0]!.recipients, ['admin2']);
    assert.equal(inserted[0]!.dedupeKey, 'rubric-change:7');
    assert.equal(posts.length, 0);
  });

  it('tells the assignee about a QA bounce unless they moved it themselves', async () => {
    const { db, inserted } = fakeDb();
    const { outbox, posts } = fakeOutbox(false);
    const service = new NotificationsService(db, outbox);
    await service.qaBounced([{ ticket, from: 'In QA', to: 'Reopened', actorId: 'lead1', dedupeKey: 'qa-bounce:OP-1:op:1' }]);
    assert.deepEqual(inserted[0]!.recipients, ['dev1']);
    assert.equal(posts.length, 0, 'no webhook, no post');
    await service.qaBounced([{ ticket, from: 'In QA', to: 'In Progress', actorId: 'dev1', dedupeKey: 'qa-bounce:OP-1:op:2' }]);
    assert.equal(inserted.length, 1, 'no bell item for my own move');
  });

  it('never throws when the database fails', async () => {
    const db = { query: async () => { throw new Error('down'); } } as unknown as Db;
    const { outbox } = fakeOutbox(true);
    await new NotificationsService(db, outbox).qaBounced([
      { ticket, from: 'In QA', to: 'Reopened', actorId: null, dedupeKey: 'k' },
    ]);
  });
});

describe('P22-3 notifications - read state', () => {
  it('stores only well-formed alert keys', async () => {
    let stored: string[] = [];
    const db = {
      query: async (_sql: string, params: unknown[]) => {
        stored = params[1] as string[];
        return stored.map((alert_key) => ({ alert_key }));
      },
    } as unknown as Db;
    const added = await markAlertsRead(db, 'me', ['OP-1:deadline', 'OP-1:deadline', 'bad key:x', "OP-2:overrun'--", 'OP-3:policy-breach']);
    assert.equal(added, 2);
    assert.deepEqual(stored, ['OP-1:deadline', 'OP-3:policy-breach']);
  });

  it('reads and writes only the caller’s own rows', async () => {
    const seen: unknown[][] = [];
    const db = {
      query: async (_sql: string, params: unknown[]) => {
        seen.push(params);
        return [];
      },
    } as unknown as Db;
    const controller = new NotificationsController(db);
    const req = { authUser: { person: { id: 'me' } } } as never;
    await controller.read(req, { ids: [1, 2, 'x'] });
    await controller.alertReads(req);
    assert.ok(seen.every((params) => params[0] === 'me'));
    await assert.rejects(() => controller.list({} as never), /Unauthorized/);
  });
});

describe('P22-3 ops alerts through the outbox', () => {
  it('queues the alert when Teams is down instead of losing it', async () => {
    resetOpsAlertCooldownForTest();
    const audits: string[] = [];
    const db = {
      query: async (sql: string) => (sql.includes('INSERT INTO outbound_messages') ? [{ id: '9' }] : []),
      one: async () => null,
      audit: async (_a: string | null, action: string) => {
        audits.push(action);
      },
    } as unknown as Db;
    const config = { ...readConfig({}), teams: { webhookUrl: 'https://teams.example/hook', defaultChannel: 'x' } };
    const fetchImpl = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch;
    const result = await sendOpsAlert(db, config, { key: 'openproject-sync', title: 't', detail: 'd' }, 1_000, fetchImpl);
    assert.equal(result, 'queued');
    assert.deepEqual(audits, ['ops.alert', 'outbox.queued']);
  });
});
