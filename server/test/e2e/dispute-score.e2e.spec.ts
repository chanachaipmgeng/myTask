import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl, waitForLedger } from './harness';

const REQUESTER = 'nakarin';
const REVIEWER = 'chanachai';
// Closed late (week 20/40), everything else full: 80 now, 100 once BLK exempts the deadline.
const TICKET = 'RD-NAK-SLIP';

describe('e2e: dispute approval updates the official score', () => {
  let api: ChildProcess | undefined;
  const requester = new Client();
  const reviewer = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
    await requester.login(REQUESTER);
    await reviewer.login(REVIEWER);
    await waitForLedger(reviewer);
  });

  after(async () => {
    await stopApi(api);
  });

  async function officialTotal(): Promise<number | null | undefined> {
    const res = await reviewer.get<{ totals: { ticketId: string; total: number | null }[] }>('/api/scores/totals');
    return res.body.totals.find((row) => row.ticketId === TICKET)?.total;
  }

  async function submit(): Promise<string> {
    const res = await requester.post<{ ok: boolean; dispute: { id: string } }>('/api/v2/disputes', {
      ticketId: TICKET,
      requestedFlag: 'BLK',
      reason: 'e2e: waited for the customer spec',
      opinionStars: 3,
    });
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    return res.body.dispute.id;
  }

  it('leaves the score alone when the request is rejected', async () => {
    assert.equal(await officialTotal(), 80);
    const res = await reviewer.request<{ ok: boolean; scoreTotal?: number | null }>(
      'PATCH',
      `/api/v2/disputes/${await submit()}/resolve`,
      { status: 'REJECTED' },
    );
    assert.equal(res.body.ok, true);
    assert.equal(res.body.scoreTotal, undefined);
    assert.equal(await officialTotal(), 80);
  });

  it('shows the new score as soon as the request is approved', async () => {
    const res = await reviewer.request<{ ok: boolean; scoreTotal?: number | null }>(
      'PATCH',
      `/api/v2/disputes/${await submit()}/resolve`,
      { status: 'APPROVED' },
    );
    assert.equal(res.body.ok, true);
    assert.equal(await officialTotal(), 100);
    assert.equal(res.body.scoreTotal, 100);

    const history = await reviewer.get<{ rows?: unknown[]; history?: unknown[] }>(`/api/scores/history/${TICKET}`);
    assert.match(JSON.stringify(history.body), /dispute:input/);
  });
});
