/**
 * One display standard for dates shown to people.
 * Persistence and API payloads stay ISO (YYYY-MM-DD or ISO timestamps).
 *
 * Calendar dates: DD/MM/YYYY, Gregorian year.
 * Date-times: DD/MM/YYYY HH:mm, Gregorian year, Asia/Bangkok when a timezone applies.
 * Chart months: Thai abbreviation plus Gregorian year, for example ม.ค. 2026.
 */

export const DISPLAY_TIME_ZONE = 'Asia/Bangkok';

const THAI_MONTH_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

const THAI_MONTH_LONG = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

const THAI_WEEKDAY_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

interface DateParts {
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
  weekday: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function bangkokParts(date: Date): DateParts | null {
  if (Number.isNaN(date.getTime())) return null;
  const bag: Record<string, string> = {};
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: DISPLAY_TIME_ZONE,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  for (const part of parts) {
    if (part.type !== 'literal') bag[part.type] = part.value;
  }
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = Number(bag['hour']);
  return {
    day: Number(bag['day']),
    month: Number(bag['month']),
    year: Number(bag['year']),
    hour: hour === 24 ? 0 : hour,
    minute: Number(bag['minute']),
    weekday: weekdayMap[bag['weekday'] ?? ''] ?? 0,
  };
}

function localParts(date: Date): DateParts | null {
  if (Number.isNaN(date.getTime())) return null;
  return {
    day: date.getDate(),
    month: date.getMonth() + 1,
    year: date.getFullYear(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    weekday: date.getDay(),
  };
}

function formatDay(parts: DateParts): string {
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}`;
}

function formatStamp(parts: DateParts): string {
  return `${formatDay(parts)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

function calendarFromIsoDate(text: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const local = new Date(year, month - 1, day);
  if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== day) return null;
  return localParts(local);
}

function looksLikeTimestamp(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}[T\s]/.test(text) || /Z$|[+-]\d{2}:?\d{2}$/.test(text);
}

/** DD/MM/YYYY with a Gregorian year. Empty values become an em dash. */
export function displayDate(raw: string | Date | null | undefined): string {
  if (raw == null || raw === '') return '—';
  if (raw instanceof Date) {
    const parts = localParts(raw);
    return parts ? formatDay(parts) : '—';
  }
  const text = String(raw).trim();
  if (!text || text === '—' || text === '-') return text === '-' ? '—' : text || '—';
  const already = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (already) return text;
  const calendar = calendarFromIsoDate(text.slice(0, 10) === text ? text : '');
  if (calendar) return formatDay(calendar);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split('-');
    return `${day}/${month}/${year}`;
  }
  if (looksLikeTimestamp(text) || text.length > 10) {
    const parsed = new Date(text);
    const parts = bangkokParts(parsed);
    if (parts && !Number.isNaN(parsed.getTime())) return formatDay(parts);
    const prefix = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (prefix) return `${prefix[3]}/${prefix[2]}/${prefix[1]}`;
  }
  return text;
}

/** DD/MM/YYYY HH:mm with a Gregorian year. Timestamps use Asia/Bangkok. */
export function displayDateTime(raw: string | Date | null | undefined): string {
  if (raw == null || raw === '') return '—';
  if (raw instanceof Date) {
    const parts = bangkokParts(raw);
    return parts ? formatStamp(parts) : '—';
  }
  const text = String(raw).trim();
  if (!text) return '—';
  const calendar = calendarFromIsoDate(text);
  if (calendar) return `${formatDay(calendar)} 00:00`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    const prefix = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})/.exec(text);
    if (prefix) return `${prefix[3]}/${prefix[2]}/${prefix[1]} ${prefix[4]}:${prefix[5]}`;
    return text;
  }
  const parts = bangkokParts(parsed);
  return parts ? formatStamp(parts) : text;
}

/** Thai month abbreviation plus Gregorian year, for example ม.ค. 2026. */
export function displayMonthLabel(yearMonth: string): string {
  const [year, month] = String(yearMonth ?? '').split('-');
  const label = THAI_MONTH_SHORT[Number(month) - 1];
  if (!label || !year) return yearMonth;
  return `${label} ${Number(year)}`;
}

/** Full Thai month name plus Gregorian year, for calendar headings. */
export function displayMonthLong(raw: Date | string): string {
  const parts = raw instanceof Date ? localParts(raw) : calendarFromIsoDate(String(raw).slice(0, 10));
  if (!parts) return typeof raw === 'string' ? raw : '—';
  return `${THAI_MONTH_LONG[parts.month - 1] ?? ''} ${parts.year}`.trim();
}

/** Long Thai month name for a zero-based month index. */
export function displayMonthLongName(monthIndex: number): string {
  return THAI_MONTH_LONG[monthIndex] ?? '';
}

/** Weekday abbreviation plus DD/MM/YYYY, for schedule day labels. */
export function displayWeekdayDate(raw: Date | string): string {
  if (raw instanceof Date) {
    const parts = localParts(raw);
    if (!parts) return '—';
    return `${THAI_WEEKDAY_SHORT[parts.weekday] ?? ''} ${formatDay(parts)}`.trim();
  }
  const calendar = calendarFromIsoDate(String(raw).slice(0, 10));
  if (!calendar) return displayDate(raw);
  return `${THAI_WEEKDAY_SHORT[calendar.weekday] ?? ''} ${formatDay(calendar)}`.trim();
}
