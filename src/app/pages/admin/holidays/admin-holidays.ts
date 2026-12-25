import { pageCrumb, pageName } from '../../../core/page-name';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { displayMonthLongName } from '../../../../../shared/domain/date-display';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import {
  HOLIDAY_SOURCE_LABEL,
  PublicHoliday,
  formatHolidayDate,
  isIsoDate,
  isWeekendDate,
} from '../../../../../shared/domain/holidays';
import { actualRole, effectiveRole } from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { SfCheckboxComponent } from '../../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../../shared/sf/sf-datepicker/sf-datepicker';
import { SfDialogComponent } from '../../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../../shared/sf/sf-grid/sf-grid';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';
import {
  BadgeTone,
  ConfirmDialogComponent,
  FilterChipsComponent,
  FormFieldComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
} from '../../../shared/ui';

type ViewMode = 'calendar' | 'list';

interface HolidayGridRow extends PublicHoliday {
  dateLabel: string;
  sourceLabel: string;
  statusLabel: string;
}

interface DayCell {
  date: string;
  day: number;
  inMonth: boolean;
  weekend: boolean;
  today: boolean;
  holiday: PublicHoliday | null;
}

interface MonthCard {
  key: string;
  label: string;
  cells: DayCell[];
  holidays: PublicHoliday[];
}

interface HolidayForm {
  date: string;
  nameTh: string;
  nameEn: string;
  note: string;
  active: boolean;
}

const SOURCE_TONE: Record<string, BadgeTone> = { HRPlus: 'info', เพิ่มเอง: 'violet' };
const STATUS_TONE: Record<string, BadgeTone> = { ใช้งาน: 'success', ปิดใช้: 'secondary', แก้เองแล้ว: 'warning' };
const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function emptyForm(date = ''): HolidayForm {
  return { date, nameTh: '', nameEn: '', note: '', active: true };
}

@Component({
  selector: 'app-admin-holidays',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    ConfirmDialogComponent,
    FilterChipsComponent,
    FormFieldComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    SfCheckboxComponent,
    SfDatePickerComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './admin-holidays.html',
  styleUrl: './admin-holidays.scss',
})
export class AdminHolidaysPage implements OnInit {
  readonly embedded = input(false);
  /** Leads can open the calendar. Only an admin adds, edits, or syncs a holiday. */
  protected readonly canManage = computed(() => effectiveRole() === 'admin' || actualRole() === 'admin');
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly scorecard = inject(ScorecardService);

  protected readonly weekdays = WEEKDAYS;
  protected readonly sourceLabel = HOLIDAY_SOURCE_LABEL;

  protected readonly loading = signal(true);
  protected readonly syncing = signal(false);
  protected readonly saving = signal(false);
  protected readonly hrplusConfigured = signal(false);
  protected readonly holidays = signal<PublicHoliday[]>([]);
  protected readonly year = signal(new Date().getFullYear());
  /** Display year in พ.ศ. — `year` stays CE for the API and date math. */
  protected readonly yearBe = computed(() => this.year() + 543);
  protected readonly view = signal<ViewMode>('calendar');
  protected readonly lastSync = signal<string>('');

  protected readonly dialogOpen = signal(false);
  /** Date of the day being edited; '' when adding a new one. */
  protected readonly editingDate = signal('');
  protected readonly form = signal<HolidayForm>(emptyForm());

  protected readonly yearItems = computed(() => {
    const now = new Date().getFullYear();
    const years = new Set<number>([now - 1, now, now + 1, now + 2]);
    for (const h of this.holidays()) years.add(Number(h.date.slice(0, 4)));
    return [...years]
      .sort((a, b) => a - b)
      .map((y) => ({ text: `ปี ${y} (พ.ศ. ${y + 543})`, value: String(y) }));
  });

  protected readonly viewChips = computed(() => [
    { id: 'calendar', label: 'ปฏิทินรายเดือน' },
    { id: 'list', label: 'ตารางรายการ', count: this.yearHolidays().length },
  ]);

  protected readonly yearHolidays = computed(() => {
    const prefix = `${this.year()}-`;
    return this.holidays().filter((h) => h.date.startsWith(prefix));
  });

  protected readonly stats = computed(() => {
    const list = this.yearHolidays();
    const active = list.filter((h) => h.active);
    const today = todayIso();
    const next = active.find((h) => h.date >= today) ?? null;
    return {
      active: active.length,
      weekday: active.filter((h) => !isWeekendDate(h.date)).length,
      hrplus: list.filter((h) => h.source === 'hrplus').length,
      local: list.filter((h) => h.source === 'manual' || h.locallyEdited).length,
      next,
    };
  });

  protected readonly months = computed<MonthCard[]>(() => {
    const year = this.year();
    const today = todayIso();
    const byDate = new Map(this.yearHolidays().map((h) => [h.date, h] as const));
    const cards: MonthCard[] = [];
    for (let m = 0; m < 12; m++) {
      const first = new Date(year, m, 1);
      const daysInMonth = new Date(year, m + 1, 0).getDate();
      const cells: DayCell[] = [];
      for (let i = 0; i < first.getDay(); i++) {
        cells.push({ date: '', day: 0, inMonth: false, weekend: false, today: false, holiday: null });
      }
      for (let d = 1; d <= daysInMonth; d++) {
        const date = `${year}-${pad(m + 1)}-${pad(d)}`;
        const dow = new Date(year, m, d).getDay();
        cells.push({
          date,
          day: d,
          inMonth: true,
          weekend: dow === 0 || dow === 6,
          today: date === today,
          holiday: byDate.get(date) ?? null,
        });
      }
      const label = displayMonthLongName(m);
      cards.push({
        key: `${year}-${m}`,
        label,
        cells,
        holidays: cells.flatMap((c) => (c.holiday ? [c.holiday] : [])),
      });
    }
    return cards;
  });

  protected readonly columns: SfGridColumn[] = [
    { field: 'dateLabel', headerText: 'วันที่', width: 170 },
    { field: 'nameTh', headerText: 'ชื่อวันหยุด', width: 280 },
    { field: 'nameEn', headerText: 'ชื่อภาษาอังกฤษ', width: 220 },
    { field: 'sourceLabel', headerText: 'ที่มา', width: 110, textAlign: 'Center', cellType: 'badge', toneMap: SOURCE_TONE },
    { field: 'statusLabel', headerText: 'สถานะ', width: 120, textAlign: 'Center', cellType: 'badge', toneMap: STATUS_TONE },
    { field: 'note', headerText: 'หมายเหตุ', width: 200 },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'admin-holidays-v1',
    exportFileName: 'public-holidays',
    pageSize: 50,
  });

  protected readonly gridRows = computed<HolidayGridRow[]>(() =>
    this.yearHolidays().map((h) => ({
      ...h,
      dateLabel: formatHolidayDate(h.date),
      sourceLabel: HOLIDAY_SOURCE_LABEL[h.source],
      statusLabel: !h.active ? 'ปิดใช้' : h.locallyEdited ? 'แก้เองแล้ว' : 'ใช้งาน',
    })),
  );

  protected readonly editing = computed(() => {
    const date = this.editingDate();
    return date ? this.holidays().find((h) => h.date === date) ?? null : null;
  });

  protected readonly formValid = computed(() => {
    const f = this.form();
    return isIsoDate(f.date) && f.nameTh.trim().length > 0;
  });

  ngOnInit(): void {
    void this.reload();
  }

  protected formatDate(date: string): string {
    return formatHolidayDate(date);
  }

  protected setYear(value: string): void {
    const y = Number(value);
    if (Number.isInteger(y)) this.year.set(y);
  }

  protected setView(value: string): void {
    if (value === 'calendar' || value === 'list') this.view.set(value);
  }

  protected dayTitle(cell: DayCell): string {
    if (!cell.holiday) return cell.weekend || !this.canManage() ? '' : 'คลิกเพื่อเพิ่มวันหยุดวันนี้';
    const h = cell.holiday;
    return `${h.nameTh}${h.nameEn ? ` · ${h.nameEn}` : ''}${h.active ? '' : ' (ปิดใช้)'}`;
  }

  protected onDayClick(cell: DayCell): void {
    if (!cell.inMonth || !this.canManage()) return;
    if (cell.holiday) this.openEdit(cell.holiday);
    else this.openCreate(cell.date);
  }

  protected onRowSelected(args: { data?: unknown }): void {
    if (!this.canManage()) return;
    const raw = Array.isArray(args.data) ? args.data[0] : args.data;
    if (raw && typeof raw === 'object' && 'date' in raw) this.openEdit(raw as PublicHoliday);
  }

  protected openCreate(date = ''): void {
    this.editingDate.set('');
    this.form.set(emptyForm(date));
    this.dialogOpen.set(true);
  }

  protected openEdit(h: PublicHoliday): void {
    this.editingDate.set(h.date);
    this.form.set({ date: h.date, nameTh: h.nameTh, nameEn: h.nameEn, note: h.note ?? '', active: h.active });
    this.dialogOpen.set(true);
  }

  protected closeDialog(): void {
    this.dialogOpen.set(false);
  }

  protected patchForm(patch: Partial<HolidayForm>): void {
    this.form.update((f) => ({ ...f, ...patch }));
  }

  protected async save(): Promise<void> {
    if (!this.formValid() || this.saving()) return;
    const f = this.form();
    const body = { nameTh: f.nameTh.trim(), nameEn: f.nameEn.trim(), note: f.note.trim(), active: f.active };
    this.saving.set(true);
    try {
      const editing = this.editingDate();
      const { holiday } = editing
        ? await this.api.updateHoliday(editing, body)
        : await this.api.createHoliday({ date: f.date, ...body });
      this.holidays.update((list) =>
        [...list.filter((h) => h.date !== holiday.date), holiday].sort((a, b) => a.date.localeCompare(b.date)),
      );
      this.year.set(Number(holiday.date.slice(0, 4)));
      this.publishCalendar();
      this.dialogOpen.set(false);
      this.notice.success(editing ? 'บันทึกวันหยุดแล้ว' : `เพิ่มวันหยุด ${formatHolidayDate(holiday.date)} แล้ว`);
    } catch (error) {
      this.notice.error(error instanceof Error ? error.message : 'บันทึกวันหยุดไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const date = this.editingDate();
    if (!date || this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.deleteHoliday(date);
      this.holidays.update((list) => list.filter((h) => h.date !== date));
      this.publishCalendar();
      this.dialogOpen.set(false);
      this.notice.success(`ลบวันหยุด ${formatHolidayDate(date)} แล้ว`);
    } catch (error) {
      this.notice.error(error instanceof Error ? error.message : 'ลบวันหยุดไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async sync(): Promise<void> {
    if (this.syncing()) return;
    const year = this.year();
    this.syncing.set(true);
    try {
      const { result } = await this.api.syncHolidaysFromHrPlus(year);
      const parts = [
        `ได้ ${result.fetched} วัน`,
        `เพิ่ม ${result.added}`,
        `อัปเดต ${result.updated}`,
        `ไม่เปลี่ยน ${result.unchanged}`,
      ];
      if (result.removed) parts.push(`ลบ ${result.removed}`);
      if (result.keptLocal) parts.push(`คงค่าที่แก้เอง ${result.keptLocal}`);
      const summary = `ซิงก์ปี ${year} จาก HRPlus: ${parts.join(' · ')}`;
      this.lastSync.set(summary);
      this.notice.success(summary);
      await this.reload();
    } catch (error) {
      this.notice.error(error instanceof Error ? error.message : 'ซิงก์วันหยุดไม่สำเร็จ');
    } finally {
      this.syncing.set(false);
    }
  }

  /** Working days, quotas and timesheets elsewhere in the app use the new calendar right away. */
  private publishCalendar(): void {
    this.scorecard.setHolidays(
      this.holidays()
        .filter((h) => h.active)
        .map((h) => ({ date: h.date, name: h.nameTh })),
    );
  }

  private async reload(): Promise<void> {
    this.loading.set(true);
    try {
      const result = await this.api.listHolidays();
      this.holidays.set(result.holidays ?? []);
      this.hrplusConfigured.set(Boolean(result.hrplusConfigured));
      this.publishCalendar();
    } catch (error) {
      this.notice.error(error instanceof Error ? error.message : 'โหลดปฏิทินวันหยุดไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }
}
