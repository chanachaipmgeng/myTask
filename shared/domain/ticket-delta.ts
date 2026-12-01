import { Ticket } from './models';

/**
 * Applies a delta from GET /api/bootstrap/tickets?updatedSince= to the tickets already held
 * by the client: changed rows replace their old copy (keeping position), new rows are
 * appended, and `removedIds` drop out. Returns a new array; inputs are not mutated.
 */
export function mergeTicketDelta(
  current: readonly Ticket[],
  changed: readonly Ticket[],
  removedIds: readonly string[],
): Ticket[] {
  if (changed.length === 0 && removedIds.length === 0) {
    return [...current];
  }
  const removed = new Set(removedIds);
  const incoming = new Map(changed.map((t) => [t.id, t]));
  const out: Ticket[] = [];
  for (const ticket of current) {
    if (removed.has(ticket.id)) continue;
    const next = incoming.get(ticket.id);
    if (next) {
      out.push({ ...next });
      incoming.delete(ticket.id);
    } else {
      out.push(ticket);
    }
  }
  for (const ticket of incoming.values()) {
    if (!removed.has(ticket.id)) out.push({ ...ticket });
  }
  return out;
}
