import { SchedulerRegistry } from '@nestjs/schedule';
import { loadEnv, readConfig } from '../config';
import { DodFix, repairDodPassed } from '../integrations/openproject/dod-repair';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { Db } from './db.service';

const USAGE = 'usage: fix-dod-passed --closed-from=YYYY-MM-DD [--only=OP-1,OP-2] [--apply --approved-by=<person id>]';

/**
 * Marks closed tickets as passed when only an unticked "Check pass" box said otherwise (docs/คู่มือ.md).
 * Lists the tickets only, unless --apply. Reads myProject and never writes to it.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3).trim() ?? '';
  const closedFrom = value('closed-from');
  const approvedBy = value('approved-by');
  const only = value('only').split(',').map((v) => v.trim()).filter(Boolean);
  const apply = args.includes('--apply');
  const unknown = args.filter((a) => a !== '--apply' && !/^--(closed-from|only|approved-by)=./.test(a));
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(closedFrom) ||
    Number.isNaN(Date.parse(closedFrom)) ||
    unknown.length > 0 ||
    (apply && !approvedBy)
  ) {
    throw new Error(USAGE);
  }
  loadEnv();
  const config = readConfig();
  const db = new Db(config);
  try {
    if (apply && !(await db.one('SELECT id FROM people WHERE id = $1', [approvedBy]))) {
      throw new Error(`no person "${approvedBy}"`);
    }
    const client = await new OpenProjectSyncService(db, config, new SchedulerRegistry()).getClient();
    if (!client) {
      throw new Error('the myProject connection is not set up');
    }
    const result = await repairDodPassed(db, client, { closedFrom, only: only.length > 0 ? only : null, apply, approvedBy });
    printFixes('to mark as passed', result.fixes);
    printFixes('locked period, not changed', result.locked);
    if (result.notPassed.length > 0) console.log(`not passed in myProject, kept: ${result.notPassed.join(', ')}`);
    if (result.failed.length > 0) console.log(`not readable: ${result.failed.join(', ')}`);
    console.log(
      `checked ${result.checked}, to fix ${result.fixes.length}, kept ${result.notPassed.length}, locked ${result.locked.length}, ` +
        `failed ${result.failed.length}, saved ${result.applied}` +
        (apply ? '' : ' (list only, add --apply --approved-by=<person id> to save)'),
    );
  } finally {
    await db.onModuleDestroy();
  }
}

function printFixes(title: string, fixes: readonly DodFix[]): void {
  if (fixes.length === 0) return;
  console.log(`${title}:`);
  for (const f of fixes) {
    console.log(`  ${f.ticketId.padEnd(10)} ${(f.assigneeId || '-').padEnd(24)} ${f.type.padEnd(16)} closed ${f.closedOn}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
