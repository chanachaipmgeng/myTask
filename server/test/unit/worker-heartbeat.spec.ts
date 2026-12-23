import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { WORKER_HEARTBEAT_FILE, beat, heartbeatIsFresh } from '../../src/common/heartbeat';

describe('worker heartbeat', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'manday-heartbeat-'));
    file = join(dir, 'alive');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is fresh after a beat whose database check passed', async () => {
    assert.equal(await beat(file, async () => 1), true);
    assert.equal(heartbeatIsFresh(file, Date.now(), 60_000), true);
  });

  it('stays stale while the database cannot be reached', async () => {
    writeFileSync(file, '');
    const old = new Date(Date.now() - 300_000);
    utimesSync(file, old, old);
    assert.equal(
      await beat(file, async () => {
        throw new Error('connection refused');
      }),
      false,
    );
    assert.equal(statSync(file).mtimeMs < Date.now() - 200_000, true, 'the failed beat must not touch the file');
    assert.equal(heartbeatIsFresh(file, Date.now(), 120_000), false);
  });

  // A known name in the shared temp folder could be planted by another user as a link to some other file.
  it('is kept in the program folder, not in the shared temp folder', () => {
    assert.match(relative(tmpdir(), WORKER_HEARTBEAT_FILE), /^\.\.|^[A-Za-z]:/);
  });

  it('is not fresh before the first beat', () => {
    assert.equal(heartbeatIsFresh(file, Date.now(), 60_000), false);
  });
});
