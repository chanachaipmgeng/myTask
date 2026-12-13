import { Pipe, PipeTransform } from '@angular/core';
import {
  displayDate,
  displayDateTime,
  displayMonthLabel,
} from '../../../../shared/domain/date-display';

/**
 * Parses an ISO string or Date into a Date object safely.
 * Date-only ISO stays on the local calendar day so display does not shift.
 */
export function parseDate(raw: string | Date | null | undefined): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
  const trimmed = String(raw).trim();
  const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateOnly) {
    const year = Number(isoDateOnly[1]);
    const month = Number(isoDateOnly[2]);
    const day = Number(isoDateOnly[3]);
    const localDate = new Date(year, month - 1, day);
    return isNaN(localDate.getTime()) ? null : localDate;
  }
  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Standard date-time format: DD/MM/YYYY HH:mm (e.g. 23/11/2026 23:00)
 * Angular DatePipe is not used: date-only ISO values shift by timezone, and th-TH
 * renders Buddhist years unless locale and calendar are pinned in every call.
 */
export function formatDateTime(raw: string | Date | null | undefined, _withUnit = true): string {
  return displayDateTime(raw);
}

/**
 * Kept for existing callers. Calendar dates use the shared DD/MM/YYYY standard.
 */
export function formatThaiDate(raw: string | Date | null | undefined, includeTime = false): string {
  return includeTime ? displayDateTime(raw) : displayDate(raw);
}

/**
 * Standard Date-only format: DD/MM/YYYY (e.g. 23/11/2026)
 */
export function formatDateOnly(raw: string | Date | null | undefined): string {
  return displayDate(raw);
}

export { displayMonthLabel };

@Pipe({
  name: 'dateTime',
  standalone: true,
})
export class DateTimePipe implements PipeTransform {
  transform(value: string | Date | null | undefined, withUnit = true): string {
    return formatDateTime(value, withUnit);
  }
}

@Pipe({
  name: 'dateThai',
  standalone: true,
})
export class DateThaiPipe implements PipeTransform {
  transform(value: string | Date | null | undefined, includeTime = false): string {
    return formatThaiDate(value, includeTime);
  }
}

@Pipe({
  name: 'dateOnly',
  standalone: true,
})
export class DateOnlyPipe implements PipeTransform {
  transform(value: string | Date | null | undefined): string {
    return formatDateOnly(value);
  }
}
