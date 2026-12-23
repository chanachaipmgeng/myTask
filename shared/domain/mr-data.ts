import type { Ticket } from './models';

/**
 * Whether GitLab repositories are linked, seen from the tickets: at least one carries an MR link.
 * Until then "no MR" is true of every ticket and says nothing, so MR checks and columns stay out.
 */
export function hasMrData(tickets: readonly Pick<Ticket, 'mrLink'>[]): boolean {
  return tickets.some((ticket) => !!ticket.mrLink?.trim());
}
