import { SchedulerRegistry } from '@nestjs/schedule';
import { loadEnv, readConfig } from '../config';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { Db } from './db.service';

/**
 * Stores which R&D tickets were opened after the work was done, for tickets synced before that was kept
 * (docs/คู่มือ.md). Run once after updating:
 *   node dist/server/src/db/fill-late-openings-cli.js --closed-from=2026-01-01            lists them only
 *   node dist/server/src/db/fill-late-openings-cli.js --closed-from=2026-01-01 --apply    saves them
 * Reads myProject and never writes to it. On-time points change where the real day counts.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const closedFrom = args.find((a) => a.startsWith('--closed-from='))?.slice('--closed-from='.length) ?? '';
  const only = (args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '').split(',').filter(Boolean);
  const apply = args.includes('--apply');
  const unknown = args.filter((a) => a !== '--apply' && !/^--(closed-from|only)=./.test(a));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closedFrom) || Number.isNaN(Date.parse(closedFrom)) || unknown.length > 0) {
    throw new Error('usage: fill-late-openings --closed-from=YYYY-MM-DD [--only=OP-1,OP-2] [--apply]');
  }
  loadEnv();
  const config = readConfig();
  const db = new Db(config);
  try {
    const sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    const result = await sync.fillLateOpenings({ closedFrom, only: only.length > 0 ? only : null, apply });
    for (const c of result.changes) {
      console.log(
        `  ${c.ticketId.padEnd(10)} ${(c.assigneeId || '-').padEnd(24)} opened ${c.openedOn}  sent ${c.sentOn ?? '-'.padEnd(10)}` +
          `  ${(c.state ?? 'removed').padEnd(8)}  weeks late ${c.weekOffsetFrom} -> ${c.weekOffsetTo}`,
      );
    }
    for (const message of result.errors) console.log(message);
    console.log(
      `read ${result.read}, found ${result.changes.length}, saved ${result.updated}, failed ${result.errors.length}` +
        (apply ? '' : ' (list only, add --apply to save)'),
    );
    if (result.errors.length > 0) process.exitCode = 1;
  } finally {
    await db.onModuleDestroy();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
