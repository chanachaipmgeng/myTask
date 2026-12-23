import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { Ticket } from '../../../shared/domain/models';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

interface Report {
  syncHygiene: { totalTickets: number };
  coachingInsights: { personId: string }[];
}

const HOME = { 'X-Team-Scope': 'home' };

// Seed accounts: chanachai = admin and nakarin = member of R&D, itsara = member of Implement.
describe('e2e: the data report counts the same tickets as the page that shows it', () => {
  let api: ChildProcess | undefined;
  let db: Db;
  const admin = new Client();
  const year = Number(todayInBangkok().slice(0, 4));

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
    db = new Db(readConfig({ DATABASE_URL: url }));
    await admin.login('chanachai');
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
  });

  const run = async (headers = {}) =>
    (await admin.request<Report>('POST', '/api/analytics/run', {}, headers)).body.syncHygiene.totalTickets;
  const report = async (headers = {}) =>
    (await admin.request<Report>('GET', '/api/analytics/report', undefined, headers)).body.syncHygiene.totalTickets;
  const add = async (id: string, patch: Partial<Ticket>) => {
    const base = (await getWorkItem(db, 'RD-NAK-SP'))!;
    await upsertWorkItem(db, { ...base, id, closed: false, closedOn: null, workflowStatus: undefined, ...patch });
  };

  it('leaves out other teams, tickets without an owner and tickets closed before this year', async () => {
    const [team, company] = [await run(HOME), await run()];
    assert.ok(team > 0 && team < company, `team ${team}, company ${company}`);

    await add('T-OTHER-TEAM', { assigneeId: 'itsara' });
    await add('T-NO-OWNER', { assigneeId: '' });
    await add('T-LAST-YEAR', { closed: true, closedOn: `${year - 1}-12-31` });
    assert.equal(await run(HOME), team);

    await add('T-THIS-YEAR', { closed: true, closedOn: `${year}-01-01` });
    assert.equal(await run(HOME), team + 1);
    assert.equal(await run(), company + 3);
  });

  it('gives the saved report of the scope that asked', async () => {
    const [team, company] = [await run(HOME), await run()];
    assert.deepEqual([await report(HOME), await report()], [team, company]);
  });
});
