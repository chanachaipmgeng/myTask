import type { Ticket } from './models';

/**
 * Ticket counts per type for the shared "ประเภทใบงาน" chart.
 * 'op'    = the myProject type (opType, e.g. DEV-Bugs Fix, CS-Service Request) — what people see in myProject.
 * 'score' = the scoring category (type: Feature, Ops, Bug-Fix, CR, Spike) that the formula uses.
 */
export type TicketTypeMode = 'op' | 'score';

export const TICKET_TYPE_UNSET = 'ไม่ระบุประเภท';
export const TICKET_TYPE_OTHER = 'อื่นๆ';

export interface TicketTypeRow {
  label: string;
  /** Type keys folded into this row (several only for the "อื่นๆ" row). */
  keys: string[];
  total: number;
  open: number;
  closed: number;
  estimateMd: number;
}

export function ticketTypeKey(ticket: Pick<Ticket, 'opType' | 'type'>, mode: TicketTypeMode): string {
  const raw = mode === 'op' ? ticket.opType : ticket.type;
  const key = String(raw ?? '').trim();
  return key || TICKET_TYPE_UNSET;
}

/** Rows sorted by count (desc); types past `top` fold into one "อื่นๆ" row so the chart stays readable. */
export function ticketTypeBreakdown(
  tickets: readonly Ticket[],
  mode: TicketTypeMode,
  top = 10,
): TicketTypeRow[] {
  const byKey = new Map<string, TicketTypeRow>();
  for (const t of tickets) {
    const key = ticketTypeKey(t, mode);
    let row = byKey.get(key);
    if (!row) {
      row = { label: key, keys: [key], total: 0, open: 0, closed: 0, estimateMd: 0 };
      byKey.set(key, row);
    }
    row.total += 1;
    if (t.closed) row.closed += 1;
    else row.open += 1;
    row.estimateMd += Number(t.estimateMd) || 0;
  }
  const unsetLast = (r: TicketTypeRow) => (r.label === TICKET_TYPE_UNSET ? 1 : 0);
  const rows = [...byKey.values()].sort(
    (a, b) => b.total - a.total || unsetLast(a) - unsetLast(b) || a.label.localeCompare(b.label),
  );
  for (const r of rows) r.estimateMd = Math.round(r.estimateMd * 100) / 100;
  if (rows.length <= top + 1) return rows;
  const head = rows.slice(0, top);
  const rest = rows.slice(top);
  const other: TicketTypeRow = { label: TICKET_TYPE_OTHER, keys: [], total: 0, open: 0, closed: 0, estimateMd: 0 };
  for (const r of rest) {
    other.keys.push(...r.keys);
    other.total += r.total;
    other.open += r.open;
    other.closed += r.closed;
    other.estimateMd += r.estimateMd;
  }
  other.estimateMd = Math.round(other.estimateMd * 100) / 100;
  return [...head, other];
}

/** Tickets behind one row (and optionally only open / closed), using the same key rule as the chart. */
export function ticketsOfTypeRow(
  tickets: readonly Ticket[],
  mode: TicketTypeMode,
  row: Pick<TicketTypeRow, 'keys'>,
  state: 'all' | 'open' | 'closed' = 'all',
): Ticket[] {
  const keys = new Set(row.keys);
  return tickets.filter(
    (t) =>
      keys.has(ticketTypeKey(t, mode)) &&
      (state === 'all' || (state === 'open' ? !t.closed : t.closed)),
  );
}
