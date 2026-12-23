import { closeSync, openSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The worker has no HTTP port, so it proves it is alive by touching this file. It sits next to the compiled
 * code, which only the app's own user can write to, not in the shared temp folder.
 */
export const WORKER_HEARTBEAT_FILE = join(__dirname, 'worker-alive');
export const HEARTBEAT_EVERY_MS = 30_000;
/** Older than this = unhealthy (three beats missed). */
export const HEARTBEAT_MAX_AGE_MS = 120_000;

/** Touches the file when `check` passes. False (file untouched) when it does not. */
export async function beat(file: string, check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
  } catch {
    return false;
  }
  closeSync(openSync(file, 'a', 0o600));
  const now = new Date();
  utimesSync(file, now, now);
  return true;
}

export function heartbeatIsFresh(file: string, nowMs: number, maxAgeMs: number): boolean {
  try {
    return nowMs - statSync(file).mtimeMs <= maxAgeMs;
  } catch {
    return false;
  }
}
