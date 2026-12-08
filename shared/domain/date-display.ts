/**
 * One date style for text built outside Angular templates (alert messages, Teams posts):
 * dd/MM/yyyy, Gregorian year — the same as `formatDateOnly` in the web app (UX audit item 6).
 */
export function displayDate(raw: string | null | undefined): string {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw ?? '').trim());
  if (!iso) return raw ? String(raw) : '—';
  return `${iso[3]}/${iso[2]}/${iso[1]}`;
}
