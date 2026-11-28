/**
 * Human opinion stars, 1–5.
 * These values are never inputs to scoreTicket, scorePerson, or developmentIndex.
 */
export function opinionStarsOrNull(value: unknown): number | null {
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5) return null;
  return n;
}
