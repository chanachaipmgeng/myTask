import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import {
  CellClickEventArgs,
  EventClickArgs,
  EventRenderedArgs,
  EventSettingsModel,
  NavigatingEventArgs,
  PopupOpenEventArgs,
} from '@syncfusion/ej2-angular-schedule';
import { displayMonthLong } from '../../../../shared/domain/date-display';
import { leaveDaysInRange } from '../../../../shared/domain/leaves';
import type { Ticket } from '../../../../shared/domain/models';
import {
  CalendarDay,
  buildPersonCalendar,
  dayOffBook,
  monthGrid,
  summarizeMonth,
} from '../../../../shared/domain/person-calendar';
import { dailyTimeLogFrom, mustLogTime } from '../../../../shared/domain/time-log';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ApiClient, TeamTimeResponse } from '../../core/api-client';
import { injectLeaveSyncNote } from '../../core/leave-sync-note';
import { canOpen } from '../../core/route-access';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { todayInBangkok } from '../../core/workflow';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfScheduleComponent, SfScheduleOptions } from '../../shared/sf/sf-schedule/sf-schedule';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  formatDateOnly,
} from '../../shared/ui';
import { DUE_LABEL, dayOffNote, dayStatusBadge, weekdayLabel } from './calendar-labels';
import { DayDrawerComponent, DrawerDay } from './day-drawer';

type Layer = 'hours' | 'leave' | 'holiday' | 'due';
type ListTab = 'short' | 'logged' | 'off' | 'due';
type EntryKind = 'holiday' | 'leave' | 'full' | 'short' | 'missing' | 'late' | 'open' | 'done' | 'more';

interface ListItem {
  key: string;
  date: string;
  dayLabel: string;
  text: string;
  badge: string;
  tone: BadgeTone;
}

/** Dark enough for white text (4.5:1). */
const ENTRY_COLOR: Record<EntryKind, string> = {
  holiday: '#be123c',
  leave: '#7c3aed',
  full: '#047857',
  short: '#b45309',
  missing: '#475569',
  late: '#dc2626',
  open: '#2746b3',
  done: '#0f766e',
  more: '#334155',
};
const LAYERS: readonly { id: Layer; label: string; color: string }[] = [
  { id: 'hours', label: 'ลงเวลา', color: ENTRY_COLOR.full },
  { id: 'leave', label: 'วันลา', color: ENTRY_COLOR.leave },
  { id: 'holiday', label: 'วันหยุดบริษัท', color: ENTRY_COLOR.holiday },
  { id: 'due', label: 'ใบงานครบกำหนด', color: ENTRY_COLOR.open },
];
/** Tickets named on one day of the calendar; the day itself lists them all. */
const DUE_SHOWN = 3;
/** Who sees the hours of others here. Managers and executives get the rest of their calendar without them. */
const HOURS_ROLES = ['admin', 'lead', 'member'];

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * One person's calendar: hours logged, leave, company holidays and the tickets due. The same on their own page
 * (/me/time) and on the page others open about them; only they can log hours on it.
 */
@Component({
  selector: 'app-person-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DayDrawerComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    SectionCardComponent,
    SfButtonComponent,
    SfCheckboxComponent,
    SfMessageComponent,
    SfScheduleComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './person-calendar.html',
  styleUrl: './person-calendar.scss',
})
export class PersonCalendarComponent {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);

  readonly personId = input.required<string>();
  /** Every ticket the page knows of; the calendar takes this person's. */
  readonly tickets = input.required<readonly Ticket[]>();

  protected readonly isSelf = computed(() => this.personId() === (currentSession()?.person.id ?? currentViewer().id));
  /** A member who opens the team calendar is sent back to their own. */
  protected readonly canOpenTeamCalendar = computed(() => effectiveRole() !== 'member' && canOpen('/team/schedule'));
  protected readonly leaveNote = injectLeaveSyncNote();

  // ---- The month on screen ----
  protected readonly selectedDate = signal(new Date(`${todayInBangkok()}T12:00:00`));
  private readonly month = computed(() => localDay(this.selectedDate()).slice(0, 7));
  protected readonly monthLabel = computed(() => displayMonthLong(`${this.month()}-01`));

  // ---- Hours, asked for one person and one month at a time ----
  protected readonly canSeeHours = computed(() => this.isSelf() || HOURS_ROLES.includes(effectiveRole()));
  private readonly query = computed(
    () => {
      const personId = this.personId();
      return personId && this.canSeeHours() ? { personId, ...monthGrid(this.month()) } : null;
    },
    { equal: (a, b) => a?.personId === b?.personId && a?.from === b?.from && a?.to === b?.to },
  );
  private readonly answer = signal<{ query: object; data: TeamTimeResponse | null } | null>(null);
  private readonly current = computed(() => {
    const answer = this.answer();
    return answer && answer.query === this.query() ? answer : null;
  });
  private readonly row = computed(() => this.current()?.data?.rows.find((r) => r.personId === this.personId()) ?? null);
  protected readonly loading = signal(false);
  protected readonly hoursState = computed<'hidden' | 'loading' | 'failed' | 'unlinked' | 'ready'>(() => {
    if (!this.canSeeHours()) return 'hidden';
    const answer = this.current();
    if (!answer) return 'loading';
    // Without myProject the server only estimates hours from closed tickets: too rough to judge single days by.
    if (answer.data?.source !== 'live' || !this.row()) return 'failed';
    return this.row()!.openprojectUserId == null ? 'unlinked' : 'ready';
  });
  protected readonly writeback = computed(() => this.current()?.data?.writeback === true);

  // ---- Whether they must log every day ----
  private readonly track = computed(() => this.scorecard.roster().find((p) => p.id === this.personId())?.track);
  private readonly logFrom = computed(() => dailyTimeLogFrom(this.track()));
  /** The month on screen has days whose hours are asked of this person, and the reader may see them. */
  protected readonly judgesHours = computed(() => {
    const from = this.logFrom();
    return this.canSeeHours() && from !== null && this.month() >= from.slice(0, 7);
  });
  protected readonly hoursNote = computed(() => {
    const git = 'จุดขาว = มีกิจกรรม Git';
    if (this.judgesHours()) return `ส้ม = ลงยังไม่ครบ · เทา = ยังไม่ลง · ${git}`;
    const from = this.logFrom();
    return `${from ? `เริ่มลงเวลารายวัน ${formatDateOnly(from)}` : 'สายงานนี้ไม่ต้องลงเวลารายวัน'} · ${git}`;
  });

  /** Bumped per load so a slow answer for another month or person never replaces a newer one. */
  private loadSeq = 0;

  constructor() {
    effect(() => {
      this.query();
      untracked(() => {
        this.drawerOpen.set(false);
        void this.load();
      });
    });
  }

  /** Hours first (myProject only, fast), then the same days with the GitLab dots when those arrive. */
  protected async load(): Promise<void> {
    const seq = ++this.loadSeq;
    const query = this.query();
    if (!query) return;
    this.loading.set(true);
    const ask = (withGit: boolean) => this.api.getTeamTime(query.from, query.to, withGit, query.personId).catch(() => null);
    const withDots = ask(true);
    const hours = await ask(false);
    if (seq !== this.loadSeq) return;
    this.answer.set({ query, data: hours });
    this.loading.set(false);
    const full = await withDots;
    if (seq === this.loadSeq && full && hours) this.answer.set({ query, data: full });
  }

  // ---- The days ----
  private readonly days = computed<CalendarDay[]>(() =>
    buildPersonCalendar({
      personId: this.personId(),
      ...monthGrid(this.month()),
      today: todayInBangkok(),
      hoursPerDay: this.current()?.data?.hoursPerDayTarget ?? 6,
      mustLog: (date) => mustLogTime(this.track(), date),
      hours: this.hoursState() === 'ready' ? this.row()!.days : null,
      tickets: this.tickets(),
      dayOff: dayOffBook(this.scorecard.holidays(), this.scorecard.leaves()),
    }),
  );
  protected readonly summary = computed(() => summarizeMonth(this.days(), this.month()));
  protected readonly leaveDaysThisYear = computed(() => {
    const year = this.month().slice(0, 4);
    const own = this.scorecard.leaves().filter((leave) => leave.userId === this.personId());
    return leaveDaysInRange(own, `${year}-01-01`, `${year}-12-31`, new Set(this.scorecard.holidays().map((h) => h.date)));
  });
  /** A number of the hours, or why there is none yet. */
  protected hoursValue(value: number | null, unit: string): string {
    if (this.hoursState() === 'loading') return '…';
    return this.hoursState() === 'ready' && value !== null ? `${value.toLocaleString('th-TH')} ${unit}` : '—';
  }

  // ---- What is drawn ----
  protected readonly layers = computed(() => LAYERS.filter((layer) => layer.id !== 'hours' || this.canSeeHours()));
  protected readonly shown = signal<ReadonlySet<Layer>>(new Set(LAYERS.map((layer) => layer.id)));
  protected toggleLayer(id: Layer, on: boolean): void {
    this.shown.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected readonly scheduleOptions: SfScheduleOptions = {
    id: 'person-calendar',
    cssClass: 'person-calendar',
    height: 'auto',
    currentView: 'Month',
    views: ['Month', 'Agenda'],
    firstDayOfWeek: 1,
    rowAutoHeight: true,
    // `readonly` would announce every entry as disabled, and they open the day. Nothing can be edited: dragging
    // and resizing are off, and onPopupOpen stops the editor.
    readonly: false,
    allowDragAndDrop: false,
    allowResizing: false,
    showQuickInfo: false,
  };

  protected readonly eventSettings = computed<EventSettingsModel>(() => {
    const shown = this.shown();
    const events: Record<string, unknown>[] = [];
    for (const day of this.days()) {
      let order = 0;
      const add = (kind: EntryKind, text: string, title = text) =>
        events.push({
          Id: `${day.date}-${order}`,
          Subject: text,
          Title: title,
          StartTime: new Date(`${day.date}T00:00:00`),
          EndTime: new Date(new Date(`${day.date}T00:00:00`).setHours(24)),
          IsAllDay: true,
          DateKey: day.date,
          Kind: kind,
          Order: order++,
          HasGit: day.hasGit && (kind === 'full' || kind === 'short' || kind === 'missing'),
        });
      if (day.holiday && shown.has('holiday')) add('holiday', day.holiday, dayOffNote(day));
      if (day.leave && shown.has('leave')) add('leave', dayOffNote(day));
      if (day.status !== 'none' && shown.has('hours')) {
        const target = day.target > 0 ? `/${day.target}` : '';
        if (day.status === 'missing') add('missing', `ยังไม่ลง 0${target} ชม.`);
        else add(day.status, `${day.hours}${target} ชม.`, `${day.hours}${target} ชม. · ${day.ticketIds.join(', ')}`);
      }
      if (shown.has('due')) {
        for (const ticket of day.due.slice(0, DUE_SHOWN)) {
          // The id first: a narrow day cuts off the end, and the colour says the rest.
          const text = `${ticket.id} ${ticket.state === 'open' ? 'กำหนดส่ง' : DUE_LABEL[ticket.state]}`;
          add(ticket.state, text, `${text} · ${ticket.title}`);
        }
        if (day.due.length > DUE_SHOWN) add('more', `อีก ${day.due.length - DUE_SHOWN} ใบ`, `ครบกำหนดอีก ${day.due.length - DUE_SHOWN} ใบ`);
      }
    }
    return {
      dataSource: events,
      sortComparer: (list: Record<string, unknown>[]) =>
        list.sort(
          (a, b) =>
            Number(a['StartTime']) - Number(b['StartTime']) || Number(a['Order']) - Number(b['Order']),
        ),
    } as EventSettingsModel;
  });

  protected onNavigating(args: NavigatingEventArgs): void {
    if (args.action === 'date' && args.currentDate) this.selectedDate.set(new Date(args.currentDate));
  }

  protected onPopupOpen(args: PopupOpenEventArgs): void {
    args.cancel = true;
  }

  protected onCellClick(args: CellClickEventArgs): void {
    args.cancel = true;
    if (args.startTime) this.openDay(localDay(args.startTime));
  }

  protected onEventClick(args: EventClickArgs): void {
    args.cancel = true;
    const event = (Array.isArray(args.event) ? args.event[0] : args.event) as Record<string, unknown> | undefined;
    this.openDay(String(event?.['DateKey'] ?? ''));
  }

  protected onEventRendered(args: EventRenderedArgs): void {
    const color = ENTRY_COLOR[(args.data as { Kind?: EntryKind }).Kind ?? 'more'];
    args.element.style.backgroundColor = color;
    args.element.style.borderColor = color;
  }

  // ---- One day ----
  protected readonly drawerOpen = signal(false);
  private readonly openDate = signal('');
  /** The chosen day as the calendar has it now, so its hours change after logging more. */
  protected readonly drawerDay = computed<DrawerDay | null>(() => {
    const day = this.days().find((d) => d.date === this.openDate());
    if (!day) return null;
    const personId = this.personId();
    return {
      ...day,
      personId,
      nickname: this.scorecard.roster().find((p) => p.id === personId)?.nickname ?? '',
      offNote: dayOffNote(day),
    };
  });

  protected openDay(date: string): void {
    if (!this.days().some((day) => day.date === date)) return;
    this.openDate.set(date);
    this.drawerOpen.set(true);
  }

  // ---- The same days as lists ----
  private readonly pickedTab = signal<ListTab | null>(null);
  private readonly lists = computed(() => {
    const month = this.days().filter((day) => day.date.startsWith(this.month()));
    const item = (day: CalendarDay, text: string, badge: string, tone: BadgeTone, key = day.date): ListItem => ({
      key,
      date: day.date,
      dayLabel: weekdayLabel(day.date),
      text,
      badge,
      tone,
    });
    const hours = (day: CalendarDay) => {
      const badge = dayStatusBadge(day)!;
      return item(day, day.ticketIds.join(', ') || (day.target > 0 ? `${day.hours}/${day.target} ชม.` : `${day.hours} ชม.`), badge.label, badge.tone);
    };
    return {
      short: month.filter((day) => day.status === 'missing' || day.status === 'short').map(hours).reverse(),
      logged: month.filter((day) => (day.hours ?? 0) > 0).map(hours).reverse(),
      off: month
        .filter((day) => day.holiday || day.leave)
        .map((day) => item(day, dayOffNote(day), day.holiday ? 'วันหยุด' : 'ลา', day.holiday ? 'coral' : 'violet')),
      due: month.flatMap((day) =>
        day.due.map((ticket) =>
          item(
            day,
            `${ticket.id} · ${ticket.title}`,
            DUE_LABEL[ticket.state],
            ticket.state === 'late' ? 'danger' : ticket.state === 'open' ? 'primary' : 'success',
            `${day.date}-${ticket.id}`,
          ),
        ),
      ),
    } satisfies Record<ListTab, ListItem[]>;
  });
  protected readonly listTabs = computed<FilterChipOption[]>(() => {
    const lists = this.lists();
    const short = { id: 'short', label: 'ยังไม่ครบ', count: lists.short.length };
    const logged = { id: 'logged', label: 'ลงแล้ว', count: lists.logged.length };
    return [
      ...(this.judgesHours() ? [short] : []),
      ...(this.canSeeHours() ? [logged] : []),
      { id: 'due', label: 'ครบกำหนด', count: lists.due.length },
      { id: 'off', label: 'ลา/หยุด', count: lists.off.length },
    ];
  });
  protected readonly listTab = computed<ListTab>(() => {
    const picked = this.pickedTab();
    // Another month may not have the list that was picked.
    if (picked && this.listTabs().some((tab) => tab.id === picked)) return picked;
    return this.judgesHours() ? 'short' : 'due';
  });
  protected readonly listItems = computed(() => this.lists()[this.listTab()]);
  protected readonly emptyText = computed(() => {
    const tab = this.listTab();
    if ((tab === 'short' || tab === 'logged') && this.hoursState() !== 'ready') {
      return this.hoursState() === 'loading' ? 'กำลังโหลดชั่วโมงที่ลง…' : 'ยังไม่มีข้อมูลชั่วโมงที่ลงของเดือนนี้';
    }
    return {
      short: 'ลงเวลาครบทุกวันทำงานที่ผ่านมาของเดือนนี้',
      logged: 'ยังไม่มีการลงเวลาในเดือนนี้',
      off: 'ไม่มีวันลาหรือวันหยุดบริษัทในเดือนนี้',
      due: 'ไม่มีใบงานที่ครบกำหนดในเดือนนี้',
    }[tab];
  });

  protected pickTab(id: string): void {
    this.pickedTab.set(id as ListTab);
  }
}
