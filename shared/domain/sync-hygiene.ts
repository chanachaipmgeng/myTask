import type { Ticket } from './models';

/** How many tickets lack the fields the score needs from myProject (the «ความพร้อมข้อมูลซิงก์» hints). */
export interface SyncHygieneStats {
  total: number;
  missingEstimate: number;
  missingDue: number;
  /** No track, or the default Implement track, which usually means the track field is not mapped. */
  missingTrack: number;
}

export function syncHygieneStats(tickets: readonly Ticket[]): SyncHygieneStats {
  const stats: SyncHygieneStats = { total: tickets.length, missingEstimate: 0, missingDue: 0, missingTrack: 0 };
  for (const ticket of tickets) {
    if (!(ticket.estimateMd > 0)) stats.missingEstimate += 1;
    if (!ticket.dueOn && !ticket.firstDueOn) stats.missingDue += 1;
    const track = String(ticket.track ?? '');
    if (!track || track === 'Implement') stats.missingTrack += 1;
  }
  return stats;
}
