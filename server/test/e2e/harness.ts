import { ChildProcess, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { Pool } from 'pg';

/**
 * End-to-end harness: resets a dedicated test database, starts the built API as a real
 * process (migrations + demo seed run on boot) and talks to it over HTTP.
 *
 * Needs TEST_DATABASE_URL. The database name must contain "test" or "e2e" so a real
 * database can never be wiped by accident.
 */

export const E2E_PORT = Number(process.env['E2E_API_PORT'] ?? 3199);
export const BASE = `http://127.0.0.1:${E2E_PORT}`;

export function testDatabaseUrl(): string {
  const url = (process.env['TEST_DATABASE_URL'] ?? '').trim();
  if (!url) {
    throw new Error('TEST_DATABASE_URL is required for e2e tests');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/test|e2e/i.test(dbName)) {
    throw new Error(`refusing to reset database "${dbName}": its name must contain "test" or "e2e"`);
  }
  return url;
}

export async function resetDatabase(url: string): Promise<void> {
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
    await pool.query('CREATE SCHEMA public');
  } finally {
    await pool.end();
  }
}

export async function startApi(url: string, env: Record<string, string> = {}): Promise<ChildProcess> {
  const main = resolve(__dirname, '../../src/main.js');
  const child = spawn(process.execPath, [main], {
    cwd: resolve(__dirname, '../../../..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: url,
      PORT: String(E2E_PORT),
      HOST: '127.0.0.1',
      APP_URL: BASE,
      AUTH_DEV_LOGIN: 'true',
      DISABLE_AUTO_SEED: 'false',
      OPENPROJECT_SYNC_CRON: '',
      OPENPROJECT_URL: '',
      GITLAB_URL: '',
      GEMINI_API_KEY: '',
      AI_CORE_API_KEY: '',
      RUBRIC_REQUIRE_APPROVAL: 'true',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (log += c.toString()));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API exited early (${child.exitCode}):\n${log.slice(-2000)}`);
    }
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return child;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`API did not become healthy:\n${log.slice(-2000)}`);
}

export function stopApi(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.once('exit', () => done());
    child.kill();
    setTimeout(done, 5_000);
  });
}

/** Minimal cookie-keeping client that sends the Origin header the CSRF check expects. */
export class Client {
  private cookie = '';

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: T }> {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Origin: BASE,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      this.cookie = setCookie.split(';')[0] ?? '';
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // keep text
    }
    return { status: res.status, body: parsed as T };
  }

  get<T = unknown>(path: string) {
    return this.request<T>('GET', path);
  }

  post<T = unknown>(path: string, body: unknown = {}) {
    return this.request<T>('POST', path, body);
  }

  async login(personId: string): Promise<void> {
    const res = await this.post<{ ok?: boolean }>('/api/auth/dev', { personId });
    if (res.status >= 300 || !res.body?.ok) {
      throw new Error(`dev login as ${personId} failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
  }
}

/** Waits until the Score Ledger has scored the seeded tickets (it runs right after boot). */
export async function waitForLedger(client: Client): Promise<number> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const meta = await client.get<{ ticketCount?: number }>('/api/scores/meta');
    if ((meta.body?.ticketCount ?? 0) > 0) return meta.body.ticketCount!;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('score ledger did not populate');
}
