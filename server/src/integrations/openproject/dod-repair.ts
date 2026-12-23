import { lockedPeriodCheck } from '../../data/kpi-snapshots.repo';
import { getSettings } from '../../data/settings.repo';
import { WorkItemRow, ticketFromRow } from '../../data/types';
import { Db } from '../../db/db.service';
import { OpenProjectClient } from './openproject.client';
import { dodPassedOnClose } from './openproject.mapper';

export interface DodFix {
  ticketId: string;
  assigneeId: string;
  type: string;
  closedOn: string;
}

export interface DodRepairResult {
  /** Closed tickets stored as not passed. */
  checked: number;
  fixes: DodFix[];
  /** myProject says they did not pass. */
  notPassed: string[];
  /** The ticket could not be read. */
  failed: string[];
  /** Wrong, but closed in a locked period. */
  locked: DodFix[];
  applied: number;
}

/**
 * The sync used to take a "Check pass" box nobody ticked as a failed DoD, but only on tickets it had
 * read while they were still open. Marks those closed tickets as passed by the rule new syncs use.
 * Reads the DoD and unit test fields from myProject and never writes to it. Nothing is stored unless `apply`.
 */
export async function repairDodPassed(
  db: Db,
  client: OpenProjectClient,
  options: { closedFrom: string; only: readonly string[] | null; apply: boolean; approvedBy: string },
): Promise<DodRepairResult> {
  const mapping = (await getSettings(db)).openprojectMapping;
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items
     WHERE source = 'openproject' AND op_id IS NOT NULL AND deleted_at IS NULL
       AND closed AND closed_on >= $1::date
       AND ($2::text[] IS NULL OR id = ANY($2::text[]))
       AND COALESCE(data->>'dodPassed', 'false') <> 'true'
     ORDER BY op_id`,
    [options.closedFrom, options.only],
  );
  const result: DodRepairResult = { checked: rows.length, fixes: [], notPassed: [], failed: [], locked: [], applied: 0 };

  const passed = new Map<number, boolean>();
  await client.readWorkPackages(
    rows.map((row) => row.op_id!),
    (wp) => void passed.set(wp.id, dodPassedOnClose(wp, mapping)),
  );

  await db.tx(async (tx) => {
    const inLockedPeriod = await lockedPeriodCheck(tx);
    for (const row of rows) {
      const ticket = ticketFromRow(row);
      const answer = passed.get(row.op_id!);
      if (answer === undefined) result.failed.push(ticket.id);
      else if (!answer) result.notPassed.push(ticket.id);
      else {
        const closedOn = ticket.closedOn!;
        (inLockedPeriod(closedOn) ? result.locked : result.fixes).push({
          ticketId: ticket.id,
          assigneeId: ticket.assigneeId,
          type: ticket.type,
          closedOn,
        });
      }
    }
    if (!options.apply) {
      return;
    }
    for (const fix of result.fixes) {
      // Only the ticket that was checked: a newer edit wins.
      const updated = await tx.query(
        `UPDATE work_items
         SET data = data || '{"dodPassed": true}'::jsonb, updated_at = now()
         WHERE id = $1 AND closed AND closed_on = $2::date AND deleted_at IS NULL
           AND COALESCE(data->>'dodPassed', 'false') <> 'true'
         RETURNING id`,
        [fix.ticketId, fix.closedOn],
      );
      if (updated.length === 0) {
        continue;
      }
      await tx.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1, $2, $3, $4)', [
        options.approvedBy,
        'work_item.dod_repair',
        fix.ticketId,
        JSON.stringify({ closedOn: fix.closedOn, from: false, to: true }),
      ]);
      result.applied += 1;
    }
  });
  return result;
}
