import { SchedulerRegistry } from '@nestjs/schedule';
import { loadEnv, readConfig } from '../config';
import { CloseDateFix, repairCloseDates } from '../integrations/openproject/close-date-repair';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { Db } from './db.service';

/**
 * Corrects close dates that an old sync replaced with the day of the last edit (docs/คู่มือ.md).
 *   node dist/server/src/db/fix-closed-dates-cli.js --since=2026-12-09            lists them only
 *   node dist/server/src/db/fix-closed-dates-cli.js --since=2026-12-09 --apply    saves them
 * Reads the history from myProject and never writes to it.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const since = args.find((a) => a.startsWith('--since='))?.slice('--since='.length) ?? '';
  const apply = args.includes('--apply');
  const unknown = args.filter((a) => a !== '--apply' && !a.startsWith('--since='));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(since)) || unknown.length > 0) {
    throw new Error('usage: fix-closed-dates --since=YYYY-MM-DD [--apply]');
  }
  loadEnv();
  const config = readConfig();
  const db = new Db(config);
  try {
    const client = await new OpenProjectSyncService(db, config, new SchedulerRegistry()).getClient();
    if (!client) {
      throw new Error('the myProject connection is not set up');
    }
    const result = await repairCloseDates(db, client, { since, apply, actorId: null });
    printFixes('to fix', result.fixes);
    printFixes('locked period, not changed', result.locked);
    if (result.noHistory.length > 0) console.log(`no close in the history: ${result.noHistory.join(', ')}`);
    if (result.failed.length > 0) console.log(`history not readable: ${result.failed.join(', ')}`);
    console.log(
      `checked ${result.checked}, to fix ${result.fixes.length}, locked ${result.locked.length}, ` +
        `no history ${result.noHistory.length}, failed ${result.failed.length}, saved ${result.applied}` +
        (apply ? '' : ' (list only, add --apply to save)'),
    );
  } finally {
    await db.onModuleDestroy();
  }
}

function printFixes(title: string, fixes: readonly CloseDateFix[]): void {
  if (fixes.length === 0) return;
  console.log(`${title}:`);
  for (const f of fixes) {
    const late = f.weekOffsetFrom === f.weekOffsetTo ? '' : `  weeks late ${f.weekOffsetFrom} -> ${f.weekOffsetTo}`;
    console.log(`  ${f.ticketId.padEnd(10)} ${(f.assigneeId || '-').padEnd(16)} ${f.from} -> ${f.to}${late}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
