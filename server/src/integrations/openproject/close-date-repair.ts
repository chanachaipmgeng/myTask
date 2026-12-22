import { quarterKeyOf } from '../../../../shared/domain/kpi-snapshot';
import { buildMasterMapperRules } from '../../../../shared/domain/master-registry';
import { Ticket } from '../../../../shared/domain/models';
import { mapPool } from '../../common/ttl-cache';
import { getMasterRegistrySnapshot } from '../../data/master-registry.repo';
import { getSettings } from '../../data/settings.repo';
import { WorkItemRow, ticketFromRow } from '../../data/types';
import { Db } from '../../db/db.service';
import { OpenProjectClient } from './openproject.client';
import { closedOnFromActivities, weekOffset } from './openproject.mapper';

export interface CloseDateFix {
  ticketId: string;
  assigneeId: string;
  from: string;
  to: string;
  weekOffsetFrom: number;
  weekOffsetTo: number;
  /** The reply date was filled in from the wrong close date, so it moves with it. */
  replyDateMoves: boolean;
}

export interface CloseDateRepairResult {
  /** Closed tickets whose history was asked for. */
  checked: number;
  fixes: CloseDateFix[];
  /** The history was read but shows no close. */
  noHistory: string[];
  /** The history could not be read. */
  failed: string[];
  /** Wrong, but the old or new date is in a locked period. */
  locked: CloseDateFix[];
  applied: number;
}

/**
 * Closed tickets used to get the day of their last edit as the close date when a sync read them
 * again without their history. Reads the history from myProject (read-only) and corrects the close
 * date, plus the lateness and the auto-filled reply date when they were worked out from that date. Nothing is written unless `apply`.
 */
export async function repairCloseDates(
  db: Db,
  client: OpenProjectClient,
  options: { since: string; apply: boolean; actorId: string | null },
): Promise<CloseDateRepairResult> {
  const mapping = (await getSettings(db)).openprojectMapping;
  const masterRules = buildMasterMapperRules(await getMasterRegistrySnapshot(db, { activeOnly: false }));
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items
     WHERE source = 'openproject' AND op_id IS NOT NULL AND closed AND closed_on IS NOT NULL AND deleted_at IS NULL
       AND NULLIF(data->>'opUpdatedAt', '')::timestamptz >= $1::date::timestamp AT TIME ZONE 'Asia/Bangkok'
     ORDER BY op_id`,
    [options.since],
  );
  const result: CloseDateRepairResult = {
    checked: rows.length,
    fixes: [],
    noHistory: [],
    failed: [],
    locked: [],
    applied: 0,
  };

  const readAt = new Map<string, string>();
  const wrong: CloseDateFix[] = [];
  const closes = await mapPool(rows, 3, async (row) => {
    try {
      return { to: closedOnFromActivities(await client.getActivities(row.op_id!), mapping, masterRules) };
    } catch {
      return null;
    }
  });
  rows.forEach((row, i) => {
    const ticket = ticketFromRow(row);
    const from = ticket.closedOn!;
    const read = closes[i];
    if (!read) {
      result.failed.push(ticket.id);
    } else if (!read.to) {
      result.noHistory.push(ticket.id);
    } else if (read.to !== from) {
      readAt.set(ticket.id, ticket.opUpdatedAt!);
      wrong.push({
        ticketId: ticket.id,
        assigneeId: ticket.assigneeId,
        from,
        to: read.to,
        weekOffsetFrom: ticket.weekOffset,
        weekOffsetTo: correctedWeekOffset(ticket, from, read.to),
        replyDateMoves: replyDateFromClose(ticket, from),
      });
    }
  });

  await db.tx(async (tx) => {
    const lockedKeys = new Set(
      (await tx.query<{ period_key: string }>('SELECT DISTINCT period_key FROM kpi_snapshots')).map((r) => r.period_key),
    );
    const isLocked = (day: string) => lockedKeys.has(day.slice(0, 7)) || lockedKeys.has(quarterKeyOf(day));
    for (const fix of wrong) {
      (isLocked(fix.from) || isLocked(fix.to) ? result.locked : result.fixes).push(fix);
    }
    if (!options.apply) {
      return;
    }
    for (const fix of result.fixes) {
      // Only the ticket that was checked: a newer edit or another correction wins.
      const updated = await tx.query(
        `UPDATE work_items
         SET closed_on = $2::date,
             data = data || jsonb_build_object('closedOn', $2::text, 'weekOffset', $3::int)
                  || CASE WHEN $7::boolean THEN jsonb_build_object('replyDate', $2::text) ELSE '{}'::jsonb END,
             updated_at = now()
         WHERE id = $1 AND closed AND deleted_at IS NULL AND closed_on = $4::date
           AND data->>'opUpdatedAt' = $5 AND (data->>'weekOffset')::numeric = $6::numeric
         RETURNING id`,
        [fix.ticketId, fix.to, fix.weekOffsetTo, fix.from, readAt.get(fix.ticketId), fix.weekOffsetFrom, fix.replyDateMoves],
      );
      if (updated.length === 0) {
        continue;
      }
      await tx.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1, $2, $3, $4)', [
        options.actorId,
        'work_item.close_date_repair',
        fix.ticketId,
        JSON.stringify({
          from: fix.from,
          to: fix.to,
          weekOffsetFrom: fix.weekOffsetFrom,
          weekOffsetTo: fix.weekOffsetTo,
          replyDateMoved: fix.replyDateMoves,
        }),
      ]);
      result.applied += 1;
    }
  });
  return result;
}

/** Lateness follows the close date only when nothing else says when the work was delivered. */
function correctedWeekOffset(ticket: Ticket, from: string, to: string): number {
  const fromCloseDate =
    !ticket.readyForQaAt &&
    !ticket.devDeliveredOn &&
    (!ticket.replyDate || replyDateFromClose(ticket, from)) &&
    ticket.weekOffset === weekOffset(ticket.firstDueOn, from);
  return fromCloseDate ? weekOffset(ticket.firstDueOn, to) : ticket.weekOffset;
}

/** Auto-SLA fills an empty reply date with the close date when no delivery date is known. */
function replyDateFromClose(ticket: Ticket, from: string): boolean {
  return (
    !ticket.readyForQaAt &&
    !ticket.devDeliveredOn &&
    ticket.slaAutoFilled?.reply === true &&
    ticket.replyDate === from
  );
}
