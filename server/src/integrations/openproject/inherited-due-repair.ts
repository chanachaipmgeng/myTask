import { randomUUID } from 'node:crypto';
import { workSentOn } from '../../../../shared/domain/late-opening';
import { Ticket } from '../../../../shared/domain/models';
import { weeksLate, workingDaysInRange } from '../../../../shared/domain/work-calendar';
import { todayInBangkok } from '../../../../shared/domain/workflow';
import { lockedPeriodCheck } from '../../data/kpi-snapshots.repo';
import { insertDueShift } from '../../data/multi-team.repo';
import { WorkItemRow, ticketFromRow } from '../../data/types';
import { Db } from '../../db/db.service';
import { OpenProjectClient } from './openproject.client';

export interface InheritedDueFix {
  ticketId: string;
  assigneeId: string;
  openedOn: string;
  from: string;
  to: string;
  weekOffsetFrom: number;
  weekOffsetTo: number;
}

export interface InheritedDueRepairResult {
  /** Tickets whose opening day was asked for. */
  checked: number;
  fixes: InheritedDueFix[];
  /** The ticket could not be read. */
  failed: string[];
  /** Wrong, but closed in a locked period. */
  locked: InheritedDueFix[];
  applied: number;
}

/**
 * Sub-tickets opened in myProject took over their parent's due date, and the sync locked it as the
 * first due date although it was long past when the ticket was opened: on-time points were lost
 * whatever the developer did. Moves the first due date of those tickets to the Policy Date typed in
 * myProject, as an approved shift so later syncs keep it. Open tickets are only looked at with
 * `withOpen`. Reads the opening day from myProject and never writes to it. Nothing is stored unless `apply`.
 */
export async function repairInheritedDueDates(
  db: Db,
  client: OpenProjectClient,
  options: {
    closedFrom: string;
    withOpen?: boolean;
    only: readonly string[] | null;
    tracks?: readonly string[];
    apply: boolean;
    approvedBy: string;
  },
): Promise<InheritedDueRepairResult> {
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items w
     WHERE source = 'openproject' AND op_id IS NOT NULL AND deleted_at IS NULL
       AND (closed_on >= $1::date AND closed OR $4::boolean AND NOT closed)
       AND ($2::text[] IS NULL OR id = ANY($2::text[]))
       AND ($3::text[] IS NULL OR track = ANY($3::text[]))
       AND NULLIF(data->>'firstDueOn', '') < data->>'policyDate'
       AND COALESCE(data->'slaAutoFilled'->>'policy', 'false') <> 'true'
       AND NOT EXISTS (SELECT 1 FROM ticket_due_shifts s WHERE s.ticket_id = w.id AND s.status = 'APPROVED')
     ORDER BY op_id`,
    [options.closedFrom, options.only, options.tracks ?? null, options.withOpen ?? false],
  );
  const result: InheritedDueRepairResult = { checked: rows.length, fixes: [], failed: [], locked: [], applied: 0 };

  const opened = new Map<number, string>();
  await client.readWorkPackages(
    rows.map((row) => row.op_id!),
    (wp) => {
      if (wp.createdAt) opened.set(wp.id, todayInBangkok(new Date(wp.createdAt)));
    },
  );
  const wrong: InheritedDueFix[] = [];
  /** Empty for an open ticket. */
  const closedOn = new Map<string, string | null>();
  rows.forEach((row) => {
    const ticket = ticketFromRow(row);
    const openedOn = opened.get(row.op_id!);
    const from = ticket.firstDueOn!.slice(0, 10);
    const to = ticket.policyDate!.slice(0, 10);
    if (!openedOn) {
      result.failed.push(ticket.id);
    } else if (from < openedOn && openedOn <= to) {
      closedOn.set(ticket.id, ticket.closed ? ticket.closedOn : null);
      wrong.push({
        ticketId: ticket.id,
        assigneeId: ticket.assigneeId,
        openedOn,
        from,
        to,
        weekOffsetFrom: ticket.weekOffset,
        weekOffsetTo: movedWeekOffset(ticket, from, to),
      });
    }
  });

  await db.tx(async (tx) => {
    const inLockedPeriod = await lockedPeriodCheck(tx);
    for (const fix of wrong) {
      const day = closedOn.get(fix.ticketId);
      (day && inLockedPeriod(day) ? result.locked : result.fixes).push(fix);
    }
    if (!options.apply) {
      return;
    }
    const now = new Date().toISOString();
    for (const fix of result.fixes) {
      // Only the ticket that was checked: a newer edit wins.
      const updated = await tx.query(
        `UPDATE work_items
         SET data = data
               || jsonb_build_object('firstDueOn', $3::text, 'originalFirstDueOn', $2::text, 'weekOffset', $5::int)
               || CASE WHEN data->>'dueOn' = $2 THEN jsonb_build_object('dueOn', $3::text) ELSE '{}'::jsonb END,
             updated_at = now()
         WHERE id = $1 AND closed = $6::boolean AND deleted_at IS NULL
           AND data->>'firstDueOn' = $2 AND data->>'policyDate' = $3 AND (data->>'weekOffset')::numeric = $4::numeric
         RETURNING id`,
        [fix.ticketId, fix.from, fix.to, fix.weekOffsetFrom, fix.weekOffsetTo, closedOn.get(fix.ticketId) !== null],
      );
      if (updated.length === 0) {
        continue;
      }
      await insertDueShift(tx, {
        id: `shift-${fix.ticketId}-${randomUUID()}`,
        ticketId: fix.ticketId,
        previousFirstDueOn: fix.from,
        newFirstDueOn: fix.to,
        // The column holds at most 999.99.
        shiftDays: Math.min(999, workingDaysInRange(fix.from, fix.to).length - 1),
        reason: `วันส่งเดิมอยู่ก่อนวันเปิดใบ (${fix.openedOn}) จึงใช้ Policy Date แทน`,
        status: 'APPROVED',
        approvedBy: options.approvedBy,
        approvedAt: now,
        createdAt: now,
      });
      await tx.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1, $2, $3, $4)', [
        options.approvedBy,
        'work_item.first_due_repair',
        fix.ticketId,
        JSON.stringify({
          openedOn: fix.openedOn,
          from: fix.from,
          to: fix.to,
          weekOffsetFrom: fix.weekOffsetFrom,
          weekOffsetTo: fix.weekOffsetTo,
        }),
      ]);
      result.applied += 1;
    }
  });
  return result;
}

/** Lateness moves with the first due date unless it was given some other way, such as a myProject field. */
function movedWeekOffset(ticket: Ticket, from: string, to: string): number {
  const sent = workSentOn(ticket);
  return ticket.weekOffset === weeksLate(from, sent) ? weeksLate(to, sent) : ticket.weekOffset;
}
