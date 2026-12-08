import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  OpenProjectClient,
  OpenProjectHttpError,
  isTransientOpenProjectError,
  pageRetryDelayMs,
} from '../../src/integrations/openproject/openproject.client';

/** Each test uses its own base URL: the circuit breaker is shared per base URL. */
let seq = 0;
const baseUrl = () => `https://op-page-${++seq}.example`;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function page(ids: number[]): Response {
  return json({ total: ids.length, count: ids.length, _embedded: { elements: ids.map((id) => ({ id })) } });
}

/**
 * The circuit breaker reads Date.now, so tests advance a fake clock when the client "sleeps"
 * (in production the 30s retry delay outlasts the breaker's 30s cooldown in real time).
 */
async function withFakeClock<T>(fn: (advance: (ms: number) => void) => Promise<T>): Promise<T> {
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    return await fn((ms) => {
      now += ms;
    });
  } finally {
    Date.now = realNow;
  }
}

function timeoutError(): Error {
  const err = new Error('The operation was aborted due to timeout');
  err.name = 'TimeoutError';
  return err;
}

describe('OpenProject page retry (full sync)', () => {
  it('waits out a slow patch and keeps paging instead of failing the run', () =>
    withFakeClock(async (advance) => {
    const waits: number[] = [];
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      // 6 failures in a row — more than the old 4-try budget allowed
      if (calls <= 6) throw timeoutError();
      return page([1, 2]);
    };
    const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, {
      pageRetries: 6,
      sleepImpl: async (ms) => {
        waits.push(ms);
        advance(ms);
      },
    });
    const ids: number[] = [];
    for await (const wp of client.paginateWorkPackages({ pageSize: 100 })) ids.push(wp.id);
    assert.deepEqual(ids, [1, 2]);
    assert.equal(calls, 7);
    assert.deepEqual(waits, [2_000, 5_000, 10_000, 20_000, 30_000, 30_000]);
    }));

  it('retries 5xx and 429 pages', async () => {
    const statuses = [502, 429, 503];
    const fetchImpl: typeof fetch = async () => {
      const s = statuses.shift();
      return s ? json({ message: 'busy' }, s) : page([7]);
    };
    const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, { sleepImpl: async () => {} });
    const res = await client.listWorkPackages({ pageSize: 100 });
    assert.equal(res._embedded?.elements?.[0]?.id, 7);
  });

  it('does not retry a 4xx page (bad filter is not transient)', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return json({ message: 'Id Operator is not set to one of the allowed values.' }, 400);
    };
    const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, { sleepImpl: async () => {} });
    await assert.rejects(client.listWorkPackages({}), (err: unknown) => {
      assert.ok(err instanceof OpenProjectHttpError);
      assert.equal(err.status, 400);
      return true;
    });
    assert.equal(calls, 1);
  });

  it('gives up after pageRetries extra rounds and rethrows the last error', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw timeoutError();
    };
    const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, { pageRetries: 2, sleepImpl: async () => {} });
    await assert.rejects(client.listTimeEntries({}), /aborted due to timeout/);
    assert.equal(calls, 3);
  });

  it('a page waits out an open circuit breaker', async () => {
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now; // the breaker reads Date.now; sleeping advances this fake clock
    try {
      let calls = 0;
      const fetchImpl: typeof fetch = async () => {
        calls += 1;
        return calls <= 5 ? json({}, 500) : page([9]);
      };
      const waits: number[] = [];
      const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, {
        sleepImpl: async (ms) => {
          waits.push(ms);
          now += ms;
        },
      });
      // 5 × 500 opens the breaker (threshold 5, cooldown 30s); later rounds wait it out.
      const res = await client.listWorkPackages({ pageSize: 100 });
      assert.equal(res._embedded?.elements?.[0]?.id, 9);
      assert.equal(calls, 6);
      // 5 rounds failed (breaker opened on the 5th); the 30s wait outlasted the cooldown
      assert.deepEqual(waits, [2_000, 5_000, 10_000, 20_000, 30_000]);
    } finally {
      Date.now = realNow;
    }
  });

  it('classifies transient errors', () => {
    assert.equal(isTransientOpenProjectError(new Error('OpenProject circuit breaker open — retrying in ~30s')), true);
    assert.equal(isTransientOpenProjectError(new OpenProjectHttpError(404, 'x')), false);
    assert.equal(isTransientOpenProjectError(new OpenProjectHttpError(503, 'x')), true);
  });

  it('sends a per-page timeout signal and a stable id sort', async () => {
    let seenUrl = '';
    let seenSignal: AbortSignal | null | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenSignal = init?.signal;
      return page([]);
    };
    const client = new OpenProjectClient(baseUrl(), 'tok', fetchImpl, { pageTimeoutMs: 45_000 });
    await client.listWorkPackages({ pageSize: 100, offset: 3 });
    const q = new URL(seenUrl).searchParams;
    assert.equal(q.get('offset'), '3');
    assert.deepEqual(JSON.parse(q.get('sortBy') ?? 'null'), [['id', 'asc']]);
    assert.ok(seenSignal instanceof AbortSignal);
  });

  it('retry delays grow then cap at 30s', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 9].map(pageRetryDelayMs), [2_000, 5_000, 10_000, 20_000, 30_000, 30_000]);
  });
});
