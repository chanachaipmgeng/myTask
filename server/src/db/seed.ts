import { seedDateFrameWeeks, seedWeekShift, shiftTicketDates } from '../../../shared/domain/seed-shift';
import { todayInBangkok } from '../../../shared/domain/workflow';
import {
  SEED_ACTIVITY_REFERENCE_DATE,
  SEED_ALLOCATIONS,
  SEED_DISPUTES,
  SEED_LEAVES,
  SEED_PEOPLE,
  SEED_STAGE_LOGS,
  SEED_TICKET_REFERENCE_DATE,
  SEED_TICKETS,
  seedDisputesFor,
  seedLeavesFor,
  seedProjectCatalog,
  seedStageLogsFor,
  seedTicketsFor,
} from '../../../shared/seed';
import {
  insertDispute,
  insertStageLog,
  replaceAllocations,
  upsertLeave,
} from '../data/multi-team.repo';
import { peopleCount, upsertDepartment, upsertPerson, upsertTeam } from '../data/people.repo';
import { defaultSettings, getSettings, saveSettings } from '../data/settings.repo';
import { getWorkItem, upsertWorkItem } from '../data/work-items.repo';
import type { Ticket } from '../../../shared/domain/models';
import { Queryable } from './db.service';

/**
 * Seeds org + scorecard demo data when the people table is empty. Safe to call repeatedly.
 * Dates are the seed's dates moved forward by whole weeks to `today`, so closed tickets land inside
 * the recent-closed window instead of ageing with the file.
 */
export async function seedIfEmpty(
  db: Queryable,
  log: (line: string) => void = () => undefined,
  today: string = todayInBangkok(),
): Promise<boolean> {
  const count = await peopleCount(db);
  if (count > 0) {
    log(`seed skipped: ${count} people already present`);
    return false;
  }

  await upsertDepartment(db, { id: 'dev', name: 'Development' });
  await upsertTeam(db, { id: 'implement', departmentId: 'dev', name: 'Implement', leadId: null });
  await upsertTeam(db, { id: 'rd', departmentId: 'dev', name: 'R&D', leadId: null });

  for (const person of SEED_PEOPLE) {
    const teamId = person.track === 'RD' ? 'rd' : 'implement';
    await upsertPerson(db, {
      ...person,
      teamId,
      access: person.access ?? 'member',
    });
  }

  await upsertTeam(db, { id: 'implement', departmentId: 'dev', name: 'Implement', leadId: 'paweena' });
  await upsertTeam(db, { id: 'rd', departmentId: 'dev', name: 'R&D', leadId: 'chanachai' });

  const tickets = seedTicketsFor(today);
  for (const ticket of tickets) {
    await upsertWorkItem(db, { ...ticket, source: ticket.source ?? 'local' });
  }

  await seedEnterpriseRows(db, tickets, today);

  const settings = defaultSettings();
  settings.openprojectProjectCatalog = seedProjectCatalog();
  await saveSettings(db, settings, null);
  log(
    `seeded ${SEED_PEOPLE.length} people, ${SEED_TICKETS.length} tickets, ${SEED_DISPUTES.length} disputes, ${SEED_LEAVES.length} leaves`,
  );
  return true;
}

/** Backfill enterprise demo rows when core seed already exists but multi-team tables are empty. */
export async function seedEnterpriseIfEmpty(
  db: Queryable,
  log: (line: string) => void = () => undefined,
  today: string = todayInBangkok(),
): Promise<boolean> {
  const rows = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ticket_disputes');
  if (Number(rows[0]?.count ?? 0) > 0) {
    log('enterprise seed skipped: disputes already present');
    return false;
  }
  const people = await peopleCount(db);
  if (people === 0) {
    log('enterprise seed skipped: people table empty (run seedIfEmpty first)');
    return false;
  }

  await seedEnterpriseRows(db, await storedSeedFrameTickets(db, today), today);
  log(`enterprise backfill: ${SEED_DISPUTES.length} disputes, ${SEED_LEAVES.length} leaves`);
  return true;
}

async function seedEnterpriseRows(db: Queryable, tickets: readonly Ticket[], today: string): Promise<void> {
  for (const leave of seedLeavesFor(today)) {
    await upsertLeave(db, { ...leave });
  }
  const splitTicket = tickets.find((ticket) => ticket.id === 'IMP-NAT-FEAT');
  if (splitTicket) {
    const allocations = SEED_ALLOCATIONS.map((allocation) => ({ ...allocation }));
    await replaceAllocations(db, splitTicket.id, allocations);
    await upsertWorkItem(db, {
      ...splitTicket,
      source: splitTicket.source ?? 'local',
      isSplitEffort: true,
      allocations,
    });
  }
  for (const logRow of seedStageLogsFor(today)) {
    await insertStageLog(db, { ...logRow });
  }
  for (const dispute of seedDisputesFor(today)) {
    await insertDispute(db, { ...dispute });
  }
}

/** The split-effort seed ticket as stored, so the enterprise backfill keeps whatever dates the row already has. */
async function storedSeedFrameTickets(db: Queryable, today: string): Promise<Ticket[]> {
  const stored = await getWorkItem(db, 'IMP-NAT-FEAT');
  if (stored) {
    return [stored];
  }
  return seedTicketsFor(today).filter((ticket) => ticket.id === 'IMP-NAT-FEAT');
}

export interface RedateResult {
  tickets: { moved: number; current: number; skipped: string[] };
  leaves: number;
  stageLogs: number;
  disputes: number;
}

/**
 * Moves a demo database's seed rows to today's frame. Only rows that still hold the seed's own dates
 * are touched: a local seed ticket whose every date sits the same whole number of weeks from
 * shared/seed and that has no due-shift history. Edited tickets, synced tickets and frozen KPI
 * snapshots are left alone. Run on demand (`npm --prefix server run seed:redate`), never at boot.
 */
export async function redateDemoSeed(
  db: Queryable,
  log: (line: string) => void = () => undefined,
  today: string = todayInBangkok(),
): Promise<RedateResult> {
  const result: RedateResult = { tickets: { moved: 0, current: 0, skipped: [] }, leaves: 0, stageLogs: 0, disputes: 0 };
  const targetWeeks = seedWeekShift(today, SEED_TICKET_REFERENCE_DATE);
  const shifted = await db.query<{ ticket_id: string }>('SELECT DISTINCT ticket_id FROM ticket_due_shifts');
  const dueShifted = new Set(shifted.map((row) => row.ticket_id));

  for (const seed of SEED_TICKETS) {
    const stored = await getWorkItem(db, seed.id);
    if (!stored) continue;
    const frame =
      (stored.source ?? 'local') === 'local' && !dueShifted.has(seed.id) ? seedDateFrameWeeks(stored, seed) : null;
    if (frame === null) {
      if (seedHasDates(seed)) result.tickets.skipped.push(seed.id);
      continue;
    }
    if (frame === targetWeeks) {
      result.tickets.current += 1;
      continue;
    }
    await upsertWorkItem(db, shiftTicketDates(stored, targetWeeks - frame));
    result.tickets.moved += 1;
  }

  const activityWeeks = seedWeekShift(today, SEED_ACTIVITY_REFERENCE_DATE);
  for (const leave of SEED_LEAVES) {
    result.leaves += await shiftSeedRow(db, {
      table: 'employee_leaves',
      id: leave.id,
      column: 'leave_date',
      seedValue: leave.leaveDate,
      others: [],
      targetWeeks: activityWeeks,
    });
  }
  for (const logRow of SEED_STAGE_LOGS) {
    result.stageLogs += await shiftSeedRow(db, {
      table: 'ticket_stage_logs',
      id: logRow.id,
      column: 'entered_at',
      seedValue: logRow.enteredAt,
      others: ['exited_at'],
      targetWeeks: activityWeeks,
    });
  }
  for (const dispute of SEED_DISPUTES) {
    result.disputes += await shiftSeedRow(db, {
      table: 'ticket_disputes',
      id: dispute.id,
      column: 'created_at',
      seedValue: dispute.createdAt,
      others: ['resolved_at'],
      targetWeeks: activityWeeks,
    });
  }

  log(
    `redate: ${result.tickets.moved} tickets moved to week +${targetWeeks}, ${result.tickets.current} already current, ` +
      `${result.tickets.skipped.length} skipped (edited or not local)` +
      (result.tickets.skipped.length ? `: ${result.tickets.skipped.join(', ')}` : ''),
  );
  log(
    `redate: ${result.leaves} leaves, ${result.stageLogs} stage logs, ${result.disputes} disputes moved to week +${activityWeeks}`,
  );
  return result;
}

function seedHasDates(seed: Ticket): boolean {
  return seedDateFrameWeeks(seed, seed) !== null;
}

interface SeedRowShift {
  table: 'employee_leaves' | 'ticket_stage_logs' | 'ticket_disputes';
  id: string;
  column: string;
  seedValue: string;
  others: readonly string[];
  targetWeeks: number;
}

/** Shifts one seeded row when its anchor column still sits a whole number of weeks from the seed value. */
async function shiftSeedRow(db: Queryable, shift: SeedRowShift): Promise<number> {
  const isDate = shift.table === 'employee_leaves';
  const distance = isDate
    ? `(${shift.column} - $2::date)`
    : `EXTRACT(EPOCH FROM (${shift.column} - $2::timestamptz)) / 86400`;
  const rows = await db.query<{ days: string | number | null }>(
    `SELECT ${distance} AS days FROM ${shift.table} WHERE id = $1`,
    [shift.id, shift.seedValue],
  );
  const raw = rows[0]?.days;
  const days = raw === null || raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isInteger(days) || days % 7 !== 0) {
    return 0;
  }
  const deltaDays = (shift.targetWeeks - days / 7) * 7;
  if (deltaDays === 0) {
    return 0;
  }
  const sets = [shift.column, ...shift.others]
    .map((column) =>
      isDate ? `${column} = ${column} + $2::int` : `${column} = ${column} + make_interval(secs => $2::int * 86400)`,
    )
    .join(', ');
  const updated = await db.query<{ id: string }>(
    `UPDATE ${shift.table} SET ${sets} WHERE id = $1 RETURNING id`,
    [shift.id, deltaDays],
  );
  return updated.length;
}

/**
 * Demo databases seeded before access came from shared/seed stored everyone
 * except paweena as member. Restore only those flattened rows, and fill an
 * empty project catalog so health-card links resolve to a real id.
 */
export async function repairDemoSeed(
  db: Queryable,
  log: (line: string) => void = () => undefined,
): Promise<void> {
  let accessFixes = 0;
  for (const person of SEED_PEOPLE) {
    const seededAccess = person.access ?? 'member';
    if (seededAccess === 'member') continue;
    const updated = await db.query<{ id: string }>(
      `UPDATE people SET access = $2
       WHERE id = $1 AND access = 'member'
       RETURNING id`,
      [person.id, seededAccess],
    );
    accessFixes += updated.length;
  }
  if (accessFixes > 0) {
    log(`restored seed access on ${accessFixes} people`);
  }

  const settings = await getSettings(db);
  if ((settings.openprojectProjectCatalog ?? []).length === 0) {
    await saveSettings(
      db,
      { ...settings, openprojectProjectCatalog: seedProjectCatalog() },
      null,
    );
    log(`seeded ${seedProjectCatalog().length} demo projects into an empty catalog`);
  }
}
