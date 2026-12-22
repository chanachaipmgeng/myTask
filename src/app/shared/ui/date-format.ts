import { Pipe, PipeTransform } from '@angular/core';
import { displayDate, displayDateTime } from '../../../../shared/domain/date-display';

/**
 * Standard date-time format: DD/MM/YYYY HH:mm (e.g. 23/11/2026 23:00)
 * Angular DatePipe is not used: date-only ISO values shift by timezone, and th-TH
 * renders Buddhist years unless locale and calendar are pinned in every call.
 */
export function formatDateTime(raw: string | Date | null | undefined, _withUnit = true): string {
  return displayDateTime(raw);
}

/**
 * Standard Date-only format: DD/MM/YYYY (e.g. 23/11/2026)
 */
export function formatDateOnly(raw: string | Date | null | undefined): string {
  return displayDate(raw);
}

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
  name: 'dateOnly',
  standalone: true,
})
export class DateOnlyPipe implements PipeTransform {
  transform(value: string | Date | null | undefined): string {
    return formatDateOnly(value);
  }
}
