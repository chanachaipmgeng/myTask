import type { TicketAlert } from './alerts';

/**
 * Teams alert summary (P22-3 part 2). One post per channel: counts per kind, then the most
 * urgent tickets of each kind, cut so the post stays well under the Teams Incoming Webhook
 * limit (~28 KB). Before this every alert was one line, and ~12k alerts made a post Teams
 * would reject.
 */

export type AlertKind = TicketAlert['kind'];

export const DIGEST_KIND_ORDER: readonly AlertKind[] = ['policy-breach', 'policy-alert', 'deadline', 'overrun'];

export const DIGEST_KIND_LABEL: Record<AlertKind, string> = {
  'policy-breach': 'เกิน Policy Date',
  'policy-alert': 'ถึงวัน Alert SLA',
  deadline: 'ใกล้/เกินกำหนดส่ง',
  overrun: 'เวลาจริงเกินประมาณการ',
};

export const DIGEST_MAX_PER_KIND = 10;
/** Characters, not bytes. Thai is 3 bytes in UTF-8, so 8000 chars is at most ~24 KB. */
export const DIGEST_MAX_CHARS = 8000;

export interface DigestItem {
  kind: AlertKind;
  ticketId: string;
  /** One line after the ticket id, e.g. "ชื่อใบงาน · เกินกำหนดส่งแล้ว 2 วันทำการ". */
  detail: string;
  /** Lower comes first within a kind. */
  rank: number;
}

export interface DigestInput {
  channel: string;
  items: readonly DigestItem[];
  /** Shown in the heading, e.g. "สรุปประจำวัน". */
  heading?: string;
  /** Link to see every alert in Scorecard. */
  link?: string;
  maxPerKind?: number;
  maxChars?: number;
}

export function digestCounts(items: readonly DigestItem[]): Record<AlertKind, number> {
  const counts: Record<AlertKind, number> = { 'policy-breach': 0, 'policy-alert': 0, deadline: 0, overrun: 0 };
  for (const item of items) counts[item.kind] += 1;
  return counts;
}

function render(input: DigestInput, perKind: number): string {
  const counts = digestCounts(input.items);
  const total = input.items.length;
  const lines: string[] = [
    `**Man-day Scorecard${input.heading ? ` · ${input.heading}` : ''} · ช่อง ${input.channel}** (${total} รายการ)`,
    DIGEST_KIND_ORDER.filter((k) => counts[k] > 0)
      .map((k) => `${DIGEST_KIND_LABEL[k]} ${counts[k]}`)
      .join(' · '),
  ];
  for (const kind of DIGEST_KIND_ORDER) {
    if (!counts[kind]) continue;
    const ofKind = input.items
      .filter((i) => i.kind === kind)
      .slice()
      .sort((a, b) => a.rank - b.rank || a.ticketId.localeCompare(b.ticketId));
    lines.push('', `**${DIGEST_KIND_LABEL[kind]} (${counts[kind]})**`);
    for (const item of ofKind.slice(0, perKind)) lines.push(`- **${item.ticketId}** ${item.detail}`);
    const rest = ofKind.length - perKind;
    if (rest > 0) lines.push(`- …และอีก ${rest} ใบ`);
  }
  if (input.link) lines.push('', `[ดูทั้งหมดใน Scorecard](${input.link})`);
  return lines.join('\n');
}

/** Builds the post, listing fewer tickets per kind until it fits maxChars (counts always stay). */
export function buildTeamsDigest(input: DigestInput): string {
  const maxChars = input.maxChars ?? DIGEST_MAX_CHARS;
  for (let perKind = input.maxPerKind ?? DIGEST_MAX_PER_KIND; perKind > 0; perKind -= 1) {
    const text = render(input, perKind);
    if (text.length <= maxChars) return text;
  }
  return render(input, 0).slice(0, maxChars);
}

/** Bangkok wall clock (UTC+7, no DST). */
export function bangkokClock(now: Date): { date: string; hour: number; weekday: number } {
  const local = new Date(now.getTime() + 7 * 3_600_000);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours(), weekday: local.getUTCDay() };
}

export interface DigestSchedule {
  digestEnabled?: boolean;
  /** Bangkok hour, 0-23. */
  digestHour?: number;
  digestWeekdaysOnly?: boolean;
}

export const DEFAULT_DIGEST_HOUR = 9;

/**
 * Whether the daily summary is due. It runs from digestHour onwards, once per Bangkok day, so an
 * hour missed while the worker was down is caught up later the same day.
 */
export function digestDue(schedule: DigestSchedule, now: Date, alreadySentToday: boolean): boolean {
  if (!schedule.digestEnabled || alreadySentToday) return false;
  const { hour, weekday } = bangkokClock(now);
  if ((schedule.digestWeekdaysOnly ?? true) && (weekday === 0 || weekday === 6)) return false;
  return hour >= normalizeDigestHour(schedule.digestHour);
}

export function normalizeDigestHour(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : DEFAULT_DIGEST_HOUR;
}
