import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl, waitForLedger } from './harness';

// Two seed admins are needed for four-eyes: chanachai proposes, paweena decides.
const MAKER = 'chanachai';
const CHECKER = 'paweena';
const MEMBER = 'itsara';

interface Change {
  id: number;
  status: string;
  rubricId: string;
  effectiveFrom: string | null;
}

function isoDay(offsetDays: number): string {
  const d = new Date(Date.now() + 7 * 3_600_000 + offsetDays * 86_400_000); // Asia/Bangkok
  return d.toISOString().slice(0, 10);
}

describe('e2e: rubric maker-checker', () => {
  let api: ChildProcess | undefined;
  const maker = new Client();
  const checker = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
    await maker.login(MAKER);
    await checker.login(CHECKER);
    await waitForLedger(maker);
  });

  after(async () => {
    await stopApi(api);
  });

  async function maxRatio(): Promise<number> {
    const res = await maker.get<{ rubrics: { rubric_id: string; params: { max_ratio: number } }[] }>('/api/rubrics');
    return res.body.rubrics.find((r) => r.rubric_id === 'RUB-SIZE-M')!.params.max_ratio;
  }

  it('turns an edit into a pending request and leaves the rubric unchanged', async () => {
    const before = await maxRatio();
    const res = await maker.request<{ pending: boolean; request: Change }>('PUT', '/api/rubrics/RUB-SIZE-M', {
      params: { story_point: 3, base_md: 1, focus_hours: 6, tolerance_mode: 'RATIO', min_ratio: 0.8, max_ratio: 1.6 },
      reason: 'e2e: widen M upper band',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.pending, true);
    assert.equal(res.body.request.status, 'pending');
    assert.equal(await maxRatio(), before);
  });

  it('refuses self-approval, a second open request, and non-admins', async () => {
    const list = await maker.get<{ changes: Change[] }>('/api/rubrics/changes?status=open');
    const req = list.body.changes.find((c) => c.rubricId === 'RUB-SIZE-M')!;
    assert.equal((await maker.post(`/api/rubrics/changes/${req.id}/approve`)).status, 403);
    const again = await maker.request('PUT', '/api/rubrics/RUB-SIZE-M', { title: 'x' });
    assert.equal(again.status, 409);
    const member = new Client();
    await member.login(MEMBER);
    assert.equal((await member.get('/api/rubrics/changes')).status, 403);
  });

  it('applies on approval by another admin and re-versions the score ledger', async () => {
    const metaBefore = await maker.get<{ rubricVersion: string }>('/api/scores/meta');
    const list = await checker.get<{ changes: Change[] }>('/api/rubrics/changes?status=pending');
    const req = list.body.changes.find((c) => c.rubricId === 'RUB-SIZE-M')!;
    const res = await checker.post<{ request: Change }>(`/api/rubrics/changes/${req.id}/approve`, { note: 'ok' });
    assert.equal(res.status, 201);
    assert.equal(res.body.request.status, 'applied');
    assert.equal(await maxRatio(), 1.6);
    const metaAfter = await maker.get<{ rubricVersion: string }>('/api/scores/meta');
    assert.notEqual(metaAfter.body.rubricVersion, metaBefore.body.rubricVersion);
  });

  it('holds a future-dated approval until its effective date and rejects backdating', async () => {
    const backdated = await maker.request('PUT', '/api/rubrics/RUB-SIZE-L', {
      title: 'L backdated',
      effectiveFrom: isoDay(-1),
    });
    assert.equal(backdated.status, 400);

    const proposed = await maker.request<{ request: Change }>('PUT', '/api/rubrics/RUB-SIZE-L', {
      title: 'L from tomorrow',
      effectiveFrom: isoDay(1),
    });
    const approved = await checker.post<{ request: Change }>(`/api/rubrics/changes/${proposed.body.request.id}/approve`);
    assert.equal(approved.body.request.status, 'approved');
    const rubrics = await maker.get<{ rubrics: { rubric_id: string; title: string }[] }>('/api/rubrics');
    assert.notEqual(rubrics.body.rubrics.find((r) => r.rubric_id === 'RUB-SIZE-L')!.title, 'L from tomorrow');
  });

  it('lets the checker reject and the maker cancel their own request', async () => {
    const a = await maker.request<{ request: Change }>('PUT', '/api/rubrics/RUB-SIZE-XS', { title: 'XS rejected' });
    const rejected = await checker.post<{ request: Change }>(`/api/rubrics/changes/${a.body.request.id}/reject`, {
      note: 'no',
    });
    assert.equal(rejected.body.request.status, 'rejected');

    const b = await maker.request<{ request: Change }>('PUT', '/api/rubrics/RUB-SIZE-XS', { title: 'XS cancelled' });
    assert.equal((await checker.post(`/api/rubrics/changes/${b.body.request.id}/cancel`)).status, 403);
    const cancelled = await maker.post<{ request: Change }>(`/api/rubrics/changes/${b.body.request.id}/cancel`);
    assert.equal(cancelled.body.request.status, 'cancelled');
  });
});
