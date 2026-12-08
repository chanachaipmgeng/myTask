import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { alertKindEnabled } from '../../../shared/domain/alerts';
import { Ticket } from '../../../shared/domain/models';
import {
  bangkokClock,
  buildTeamsDigest,
  DigestItem,
  digestDue,
  DIGEST_MAX_CHARS,
  normalizeDigestHour,
} from '../../../shared/domain/teams-digest';
import { readConfig } from '../../src/config';
import { mergeAlertRules, mergeSettings } from '../../src/data/settings.repo';
import { Db } from '../../src/db/db.service';
import { TeamsAlertsService } from '../../src/integrations/teams/teams-alerts.service';
import { TeamsOutboxService } from '../../src/integrations/teams/teams-outbox.service';

function items(kind: DigestItem['kind'], n: number, detail = 'งานทดสอบ · เกินกำหนด 1 วันทำการ'): DigestItem[] {
  return Array.from({ length: n }, (_, i) => ({ kind, ticketId: `OP-${kind}-${i}`, detail, rank: i }));
}

describe('P22-3 part 2 - alert switches', () => {
  it('policy switches follow deadline until set', () => {
    const old = { deadline: false, overrun: true };
    assert.equal(alertKindEnabled('policy-alert', old), false);
    assert.equal(alertKindEnabled('policy-breach', old), false);
    const split = { deadline: false, overrun: false, policyAlert: true, policyBreach: false };
    assert.equal(alertKindEnabled('policy-alert', split), true);
    assert.equal(alertKindEnabled('policy-breach', split), false);
    assert.equal(alertKindEnabled('deadline', split), false);
  });

  it('fills new rule fields for settings saved before P22-3', () => {
    const r = mergeAlertRules({ deadline: false, overrun: true, overrunLimit: 2 });
    assert.equal(r.policyAlert, false, 'follows the old deadline switch');
    assert.equal(r.policyBreach, false);
    assert.equal(r.digestEnabled, false, 'daily summary is off until an admin turns it on');
    assert.equal(r.digestHour, 9);
    assert.equal(r.digestWeekdaysOnly, true);
    assert.equal(r.overrunLimit, 2);
    assert.equal(mergeAlertRules({ digestHour: 30 as number }).digestHour, 9);
    assert.equal(mergeSettings({ alertRules: { deadline: true, overrun: true, overrunLimit: 1.5, digestHour: 17 } as never }).alertRules.digestHour, 17);
  });
});

describe('P22-3 part 2 - digest post', () => {
  it('shows counts per kind and the top tickets, most urgent first', () => {
    const text = buildTeamsDigest({
      channel: 'rd-alerts',
      heading: 'สรุปประจำวัน 2026-12-09',
      items: [...items('deadline', 25), ...items('policy-breach', 2)],
      link: 'http://app/work/list',
    });
    const lines = text.split('\n');
    assert.match(lines[0]!, /สรุปประจำวัน 2026-12-09 · ช่อง rd-alerts\*\* \(27 รายการ\)/);
    assert.equal(lines[1], 'เกิน Policy Date 2 · ใกล้/เกินกำหนดส่ง 25');
    assert.ok(text.indexOf('เกิน Policy Date (2)') < text.indexOf('ใกล้/เกินกำหนดส่ง (25)'), 'policy breach first');
    assert.ok(text.includes('OP-deadline-0') && text.includes('OP-deadline-9'));
    assert.ok(!text.includes('OP-deadline-10'));
    assert.ok(text.includes('…และอีก 15 ใบ'));
    assert.ok(text.endsWith('[ดูทั้งหมดใน Scorecard](http://app/work/list)'));
  });

  it('stays under the size cap with thousands of alerts and long titles', () => {
    const long = 'ก'.repeat(400);
    const text = buildTeamsDigest({
      channel: 'central',
      items: [...items('deadline', 12000, long), ...items('overrun', 500, long), ...items('policy-alert', 300, long)],
    });
    assert.ok(text.length <= DIGEST_MAX_CHARS, `length ${text.length}`);
    assert.ok(text.includes('ใกล้/เกินกำหนดส่ง 12000'), 'counts are kept even when lists shrink');
    assert.ok(Buffer.byteLength(text, 'utf8') < 28_000, 'under the Teams webhook limit');
  });

  it('is due from the set hour, once per Bangkok day, weekdays by default', () => {
    // 2026-12-09 is a Wednesday. 02:00Z = 09:00 Bangkok.
    const wed9 = new Date('2026-12-09T02:00:00Z');
    const wed8 = new Date('2026-12-09T01:59:00Z');
    const on = { digestEnabled: true, digestHour: 9 };
    assert.deepEqual(bangkokClock(wed9), { date: '2026-12-09', hour: 9, weekday: 3 });
    assert.equal(digestDue(on, wed9, false), true);
    assert.equal(digestDue(on, wed8, false), false);
    assert.equal(digestDue(on, new Date('2026-12-09T10:00:00Z'), false), true, 'catches up later the same day');
    assert.equal(digestDue(on, wed9, true), false, 'already sent today');
    assert.equal(digestDue({ ...on, digestEnabled: false }, wed9, false), false);
    const sat = new Date('2026-12-12T03:00:00Z');
    assert.equal(digestDue(on, sat, false), false);
    assert.equal(digestDue({ ...on, digestWeekdaysOnly: false }, sat, false), true);
    // 17:30Z Tuesday = 00:30 Wednesday in Bangkok.
    assert.equal(bangkokClock(new Date('2026-12-08T17:30:00Z')).date, '2026-12-09');
    assert.equal(normalizeDigestHour('7'), 7);
    assert.equal(normalizeDigestHour(-1), 9);
  });
});

function ticket(overrides: Partial<Ticket>): Ticket {
  return {
    id: 'T-1',
    track: 'Implement',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 0,
    weekOffset: 0,
    reviewRounds: 0,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: false,
    dodPassed: false,
    inTimeBox: false,
    childTicketsSized: false,
    unplanned: false,
    assigneeId: 'ann',
    closedOn: null,
    workingDaysLeft: 0,
    note: '',
    ...overrides,
  } as Ticket;
}

describe('P22-3 part 2 - daily summary job', () => {
  function setup(opts: { alertRules: Record<string, unknown>; sentToday?: number; tickets: Ticket[]; centralEnabled?: boolean }) {
    const posts: { url: string; text: string }[] = [];
    const runs: { trigger: unknown }[] = [];
    const audits: string[] = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.startsWith('SELECT value FROM settings')) return [{ value: { alertRules: opts.alertRules } }];
        if (sql.includes('FROM sync_runs') && sql.includes("trigger = 'schedule'")) return [{ n: opts.sentToday ?? 0 }];
        if (sql.includes('FROM work_items')) {
          return opts.tickets.map((t) => ({ id: t.id, data: t, assignee_id: t.assigneeId, closed: t.closed, closed_on: null, source: 'local', op_id: null }));
        }
        if (sql.includes('FROM connections')) {
          return opts.centralEnabled === false ? [{ id: 'teams', base_url: 'central', token_enc: null, enabled: false }] : [];
        }
        if (sql.includes('INSERT INTO sync_runs')) {
          runs.push({ trigger: params[1] });
          return [{ id: '41' }];
        }
        return [];
      },
      audit: async (_a: unknown, action: string) => {
        audits.push(action);
      },
    } as unknown as Db;
    const webhookUrl = opts.centralEnabled === false ? '' : 'https://central.example/hook';
    const config = { ...readConfig({}), appUrl: 'http://app', teams: { webhookUrl, defaultChannel: 'central' } };
    const fetchImpl = (async (url: string, init: { body: string }) => {
      posts.push({ url, text: JSON.parse(init.body).text });
      return new Response('1', { status: 200 });
    }) as unknown as typeof fetch;
    const outbox = new TeamsOutboxService(db, config, fetchImpl);
    return { svc: new TeamsAlertsService(db, config, outbox), posts, runs, audits };
  }

  const wed9 = new Date('2026-12-09T02:05:00Z');
  const tickets = [
    ticket({ id: 'OP-1', title: 'แก้รายงาน', workingDaysLeft: 0 }),
    ticket({ id: 'OP-2', workingDaysLeft: -3 }),
    ticket({ id: 'OP-3', closed: true, workingDaysLeft: -1 }),
  ];

  it('sends one summary when due and records a schedule run', async () => {
    const { svc, posts, runs, audits } = setup({ alertRules: { digestEnabled: true, digestHour: 9 }, tickets });
    const out = await svc.runDailyDigest(wed9);
    assert.equal(out.status, 'sent');
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.url, 'https://central.example/hook');
    assert.match(posts[0]!.text, /สรุปประจำวัน 2026-12-09 · ช่อง central\*\* \(2 รายการ\)/);
    assert.ok(posts[0]!.text.indexOf('OP-1') < posts[0]!.text.indexOf('OP-2'), 'just-due before long overdue');
    assert.ok(posts[0]!.text.includes('แก้รายงาน · วันสุดท้ายของสัปดาห์ที่ commit'));
    assert.deepEqual(runs, [{ trigger: 'schedule' }]);
    assert.deepEqual(audits, ['teams.digest']);
  });

  it('does nothing when off, before the hour or already sent today', async () => {
    for (const s of [
      setup({ alertRules: { digestEnabled: false }, tickets }),
      setup({ alertRules: { digestEnabled: true, digestHour: 10 }, tickets }),
      setup({ alertRules: { digestEnabled: true, digestHour: 9 }, tickets, sentToday: 1 }),
    ]) {
      assert.deepEqual(await s.svc.runDailyDigest(wed9), { status: 'not-due' });
      assert.equal(s.posts.length, 0);
      assert.equal(s.runs.length, 0);
    }
  });

  it('respects the kind switches', async () => {
    const { svc, posts } = setup({ alertRules: { digestEnabled: true, digestHour: 9, deadline: false }, tickets });
    const out = await svc.runDailyDigest(wed9);
    assert.equal(out.status, 'sent');
    assert.equal(posts.length, 0, 'no deadline alerts, nothing to post');
  });

  it('skips the central channel when it is switched off instead of failing', async () => {
    const { svc, posts } = setup({ alertRules: { digestEnabled: true, digestHour: 9 }, tickets, centralEnabled: false });
    const out = await svc.runDailyDigest(wed9);
    assert.equal(out.status, 'sent');
    if (out.status === 'sent') assert.deepEqual(out.errors, []);
    assert.equal(posts.length, 0);
  });
});
