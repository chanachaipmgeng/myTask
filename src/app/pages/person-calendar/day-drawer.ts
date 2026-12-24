import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { displayWeekdayDate } from '../../../../shared/domain/date-display';
import type { CalendarDueTicket } from '../../../../shared/domain/person-calendar';
import { ticketsToLogTimeOn } from '../../../../shared/domain/time-log';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { todayInBangkok } from '../../core/workflow';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfDialogComponent, SfDialogOptions } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { StatusBadgeComponent } from '../../shared/ui';
import { FormFieldComponent } from '../../shared/ui/form-field/form-field';
import { TicketTimeFormComponent } from '../../shared/ui/ticket-time-form/ticket-time-form';
import { DUE_LABEL, DUE_TONE, dayStatusBadge } from './calendar-labels';

/** One day of one person, as the calendar or the team's time table shows it. */
export interface DrawerDay {
  personId: string;
  nickname: string;
  date: string;
  /** Null when the hours are not known, or not for the reader to see. */
  hours: number | null;
  target: number;
  ticketIds: readonly string[];
  hasGit: boolean;
  /** Why the day is off, in full; '' on a working day. */
  offNote: string;
  due: readonly CalendarDueTicket[];
}

/** What a person did and had due on one day; on their own days, the form that logs more hours. */
@Component({
  selector: 'app-day-drawer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormFieldComponent,
    SfButtonComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfMessageComponent,
    StatusBadgeComponent,
    TicketTimeFormComponent,
  ],
  templateUrl: './day-drawer.html',
  styleUrl: './day-drawer.scss',
})
export class DayDrawerComponent {
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);

  readonly day = input.required<DrawerDay | null>();
  readonly visible = input(false);
  /** Whether hours may be sent to myProject from here. */
  readonly writeback = input(false);
  readonly closed = output<void>();
  /** Hours were saved: the page around reloads its own. */
  readonly logged = output<void>();

  protected readonly dueLabel = DUE_LABEL;
  protected readonly dueTone = DUE_TONE;
  protected readonly options: SfDialogOptions = {
    width: '480px',
    isModal: true,
    showCloseIcon: true,
    allowDragging: false,
    closeOnEscape: true,
    cssClass: 'app-right-drawer',
    fullscreenOnMobile: true,
  };

  protected readonly title = computed(() => {
    const day = this.day();
    return day ? `${displayWeekdayDate(day.date)} · ${day.nickname}` : 'รายละเอียดรายวัน';
  });
  protected readonly status = computed(() => {
    const day = this.day();
    return day ? dayStatusBadge(day) : null;
  });

  /** Hours go in under the name of the person signed in, so only on their own days and not ahead of time. */
  protected readonly canLog = computed(() => {
    const day = this.day();
    return (
      !!day &&
      day.personId === (currentSession()?.person.id ?? currentViewer().id) &&
      day.date <= todayInBangkok() &&
      ['admin', 'lead', 'member'].includes(effectiveRole())
    );
  });
  protected readonly loggableItems = computed(() => {
    const day = this.day();
    if (!day || !this.canLog()) return [];
    return ticketsToLogTimeOn(this.scorecard.tickets(), day.personId, day.date).map((t) => ({
      value: t.id,
      text: `${t.id} · ${t.title || t.module}${t.closed ? ' (ปิดแล้ว)' : ''}`,
    }));
  });
  private readonly pickedTicketId = signal('');
  protected readonly logTicketId = computed(() => {
    const items = this.loggableItems();
    return items.find((i) => i.value === this.pickedTicketId())?.value ?? items[0]?.value ?? '';
  });

  protected pickTicket(id: string | null): void {
    this.pickedTicketId.set(id ?? '');
  }

  private readonly titles = computed(
    () => new Map(this.scorecard.tickets().map((t) => [t.id, t.title?.trim() || t.module || t.id] as const)),
  );
  protected ticketTitle(id: string): string {
    return this.titles().get(id) ?? '';
  }

  protected openTicket(id: string): void {
    this.ticketDetail.open(id);
  }
}
