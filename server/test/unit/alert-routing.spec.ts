import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CENTRAL_DESTINATION,
  groupByDestination,
  resolveAlertTeam,
  routeAlert,
} from '../../../shared/domain/alert-routing';
import { encryptSecret } from '../../src/common/crypto';
import { readConfig } from '../../src/config';
import { setTeamAlertTarget } from '../../src/data/alert-routes.repo';
import { Db } from '../../src/db/db.service';
import { TeamsOutboxService } from '../../src/integrations/teams/teams-outbox.service';

const people: Record<string, string> = { ann: 'rd', bob: 'qa', carl: '' };
const base = {
  projectRoutes: new Map([['6', 'imp']]),
  projectTeams: new Map([
    ['12', ['qa']],
    ['266', ['rd', 'qa']],
  ]),
  personTeam: (id: string) => people[id] ?? null,
  teamsWithWebhook: new Set(['rd', 'imp']),
};

describe('P22-3 alert routing', () => {
  it('uses the project route first', () => {
    assert.deepEqual(resolveAlertTeam({ id: 'OP-1', opProject: '6', assigneeId: 'ann' }, base), {
      teamId: 'imp',
      via: 'project-route',
    });
  });

  it('uses the project team only when exactly one is assigned', () => {
    assert.deepEqual(resolveAlertTeam({ id: 'OP-2', opProject: '12', assigneeId: 'ann' }, base), {
      teamId: 'qa',
      via: 'project-team',
    });
    assert.deepEqual(resolveAlertTeam({ id: 'OP-3', opProject: '266', assigneeId: 'ann' }, base), {
      teamId: 'rd',
      via: 'assignee-team',
    });
  });

  it('falls back to the assignee team, then to no team', () => {
    assert.equal(resolveAlertTeam({ id: 'L-1', assigneeId: 'bob' }, base).teamId, 'qa');
    assert.deepEqual(resolveAlertTeam({ id: 'L-2', assigneeId: 'carl' }, base), { teamId: null, via: 'none' });
    assert.deepEqual(resolveAlertTeam({ id: 'L-3', assigneeId: '' }, base), { teamId: null, via: 'none' });
  });

  it('sends to the central webhook when the team has none', () => {
    assert.equal(routeAlert({ id: 'A', assigneeId: 'ann' }, base).destination, 'rd');
    const qa = routeAlert({ id: 'B', assigneeId: 'bob' }, base);
    assert.equal(qa.destination, CENTRAL_DESTINATION);
    assert.equal(qa.teamId, 'qa', 'keeps the team for display even without a webhook');
    assert.equal(routeAlert({ id: 'C' }, base).destination, CENTRAL_DESTINATION);
  });

  it('groups by destination in first-seen order', () => {
    const groups = groupByDestination([
      { destination: 'rd', id: 1 },
      { destination: 'central', id: 2 },
      { destination: 'rd', id: 3 },
    ]);
    assert.deepEqual([...groups.keys()], ['rd', 'central']);
    assert.deepEqual(groups.get('rd')!.map((x) => x.id), [1, 3]);
  });
});

describe('P22-3 team webhook storage and outbox', () => {
  const config = { ...readConfig({}), teams: { webhookUrl: 'https://central.example/hook', defaultChannel: 'x' } };

  function fakeDb(teamWebhookEnc: string | null) {
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes('FROM connections')) return [];
        if (sql.includes('SELECT teams_webhook_enc FROM teams')) return [{ teams_webhook_enc: teamWebhookEnc }];
        if (sql.startsWith('INSERT INTO outbound_messages')) return [{ id: '9' }];
        if (sql.startsWith('UPDATE teams')) return [{ id: params[0] }];
        return [];
      },
      audit: async () => undefined,
    } as unknown as Db;
    return { db, queries };
  }

  function recordingFetch(status: number) {
    const urls: string[] = [];
    const impl = (async (url: string) => {
      urls.push(url);
      return new Response('x', { status });
    }) as unknown as typeof fetch;
    return { urls, impl };
  }

  it("posts to the team's own webhook when it has one", async () => {
    const { db } = fakeDb(encryptSecret('https://team.example/hook', config.tokenEncKey));
    const f = recordingFetch(200);
    const out = await new TeamsOutboxService(db, config, f.impl).sendTeams('hi', 'teams.alerts', null, { teamId: 'rd' });
    assert.equal(out.sent, true);
    assert.deepEqual(f.urls, ['https://team.example/hook']);
  });

  it('falls back to the central webhook when the team has none or it cannot be decrypted', async () => {
    for (const sealed of [null, 'not-a-sealed-value']) {
      const { db } = fakeDb(sealed);
      const f = recordingFetch(200);
      await new TeamsOutboxService(db, config, f.impl).sendTeams('hi', 't', null, { teamId: 'qa' });
      assert.deepEqual(f.urls, ['https://central.example/hook']);
    }
  });

  it('queues the team id (not the URL) so a retry follows the current team webhook', async () => {
    const { db, queries } = fakeDb(encryptSecret('https://team.example/hook', config.tokenEncKey));
    const f = recordingFetch(503);
    const out = await new TeamsOutboxService(db, config, f.impl).sendTeams('hi', 't', null, { teamId: 'rd' });
    assert.equal(out.queued, true);
    const insert = queries.find((q) => q.sql.startsWith('INSERT INTO outbound_messages'))!;
    assert.deepEqual(JSON.parse(String(insert.params[1])), { text: 'hi', teamId: 'rd' });
    assert.ok(!JSON.stringify(insert.params).includes('team.example'), 'webhook URL is not persisted');
  });

  it('stores the team webhook encrypted, and only touches the fields given', async () => {
    const { db, queries } = fakeDb(null);
    assert.equal(await setTeamAlertTarget(db, 'rd', { webhookUrl: 'https://team.example/hook', channel: ' rd-alerts ' }, config.tokenEncKey), true);
    const update = queries.at(-1)!;
    assert.match(update.sql, /teams_webhook_enc = \$2, teams_channel = \$3/);
    assert.ok(!String(update.params[1]).includes('team.example'), 'URL is encrypted');
    assert.equal(update.params[2], 'rd-alerts');

    await setTeamAlertTarget(db, 'rd', { webhookUrl: null }, config.tokenEncKey);
    assert.match(queries.at(-1)!.sql, /^UPDATE teams SET teams_webhook_enc = \$2 WHERE/);
    assert.equal(queries.at(-1)!.params[1], null);
  });
});
