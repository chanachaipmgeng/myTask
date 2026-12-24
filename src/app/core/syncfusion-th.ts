import { IntlBase, L10n, loadCldr, setCulture } from '@syncfusion/ej2-base';

/**
 * Thai for every Syncfusion component (UX audit 2026-12, item 4).
 *
 * - UI text (buttons, pager, toolbars) comes from L10n. It is loaded under 'th', and also kept
 *   under 'en-US' for any component that pins its own locale.
 * - Month and day names and date patterns come from CLDR. Instead of shipping the full CLDR
 *   package, 'th' is built from Syncfusion's built-in en-US data with Thai names and Thai
 *   date patterns (d/M/y, 24-hour), so numbers keep the same symbols as before.
 */
export const THAI_UI_TEXT = {
  kanban: {
    items: 'ใบงาน',
    min: 'ขั้นต่ำ',
    max: 'สูงสุด',
    cardsSelected: 'เลือกการ์ด',
    addTitle: 'เพิ่มใบงาน',
    editTitle: 'แก้ไขใบงาน',
    deleteTitle: 'ลบใบงาน',
    deleteContent: 'ต้องการลบใบงานนี้หรือไม่?',
    save: 'บันทึก',
    delete: 'ลบ',
    cancel: 'ยกเลิก',
    yes: 'ใช่',
    no: 'ไม่',
    close: 'ปิด',
    noCard: 'ยังไม่มีใบงานในสถานะนี้',
    unassigned: 'ยังไม่ระบุผู้รับ',
  },
  grid: {
    EmptyRecord: 'ไม่พบข้อมูลที่ตรงกับเงื่อนไข',
    EmptyDataSourceError: 'ไม่พบข้อมูล',
    GroupDropArea: 'ลากหัวคอลัมน์มาวางที่นี่เพื่อจัดกลุ่มข้อมูล',
    UnGroup: 'คลิกเพื่อยกเลิกการจัดกลุ่ม',
    Item: 'รายการ',
    Items: 'รายการ',
    Search: 'ค้นหา',
    Excelexport: 'ส่งออก Excel',
    Csvexport: 'ส่งออก CSV',
    Pdfexport: 'ส่งออก PDF',
    Columnchooser: 'เลือกคอลัมน์',
    ChooseColumns: 'เลือกคอลัมน์ที่แสดง',
    SearchColumns: 'ค้นหาชื่อคอลัมน์',
    SelectAll: 'เลือกทั้งหมด',
    FilterButton: 'กรอง',
    ClearButton: 'ล้างตัวกรอง',
    OKButton: 'ตกลง',
    CancelButton: 'ยกเลิก',
    SaveButton: 'บันทึก',
    SortAscending: 'เรียงน้อยไปมาก',
    SortDescending: 'เรียงมากไปน้อย',
    FilterMenu: 'เมนูตัวกรอง',
    Blanks: 'ค่าว่าง',
    StartsWith: 'ขึ้นต้นด้วย',
    EndsWith: 'ลงท้ายด้วย',
    Contains: 'มีคำว่า',
    Equal: 'เท่ากับ',
    NotEqual: 'ไม่เท่ากับ',
    LessThan: 'น้อยกว่า',
    LessThanOrEqual: 'น้อยกว่าหรือเท่ากับ',
    GreaterThan: 'มากกว่า',
    GreaterThanOrEqual: 'มากกว่าหรือเท่ากับ',
    Matchs: 'ไม่พบตัวเลือกที่ตรงกัน',
    // Excel / checkbox column filter menu
    NoResult: 'ไม่พบตัวเลือกที่ตรงกัน',
    AddCurrentSelection: 'รวมกับตัวกรองที่เลือกไว้',
    SortAtoZ: 'เรียง ก → ฮ / A → Z',
    SortZtoA: 'เรียง ฮ → ก / Z → A',
    SortSmallestToLargest: 'เรียงน้อยไปมาก',
    SortLargestToSmallest: 'เรียงมากไปน้อย',
    SortByOldest: 'เรียงเก่าไปใหม่',
    SortByNewest: 'เรียงใหม่ไปเก่า',
    ClearFilter: 'ล้างตัวกรอง',
    Clear: 'ล้าง',
    TextFilter: 'กรองข้อความ',
    NumberFilter: 'กรองตัวเลข',
    DateFilter: 'กรองวันที่',
    DateTimeFilter: 'กรองวันเวลา',
    CustomFilter: 'กำหนดเงื่อนไขเอง',
    ShowRowsWhere: 'แสดงแถวที่:',
    CustomFilterPlaceHolder: 'พิมพ์ค่า',
    CustomFilterDatePlaceHolder: 'เลือกวันที่',
    EnterValue: 'พิมพ์ค่า',
    ChooseDate: 'เลือกวันที่',
    MatchCase: 'ตรงตัวพิมพ์เล็ก-ใหญ่',
    AND: 'และ',
    OR: 'หรือ',
    Between: 'อยู่ระหว่าง',
    NotStartsWith: 'ไม่ขึ้นต้นด้วย',
    NotEndsWith: 'ไม่ลงท้ายด้วย',
    NotContains: 'ไม่มีคำว่า',
    IsEmpty: 'ว่าง',
    IsNotEmpty: 'ไม่ว่าง',
    FilterDescription: 'กด Alt + ลูกศรลงเพื่อเปิดตัวกรอง',
    SortDescription: 'กด Enter เพื่อเรียง',
  },
  pager: {
    currentPageInfo: 'หน้า {0} จาก {1}',
    totalItemsInfo: '({0} รายการ)',
    totalItemInfo: '({0} รายการ)',
    firstPageTooltip: 'หน้าแรก',
    lastPageTooltip: 'หน้าสุดท้าย',
    nextPageTooltip: 'หน้าถัดไป',
    previousPageTooltip: 'หน้าก่อนหน้า',
    nextPagerTooltip: 'ชุดหน้าถัดไป',
    previousPagerTooltip: 'ชุดหน้าก่อนหน้า',
    pagerDropDown: 'รายการต่อหน้า',
    pagerAllDropDown: 'รายการ',
    All: 'ทั้งหมด',
  },
  schedule: {
    day: 'วัน',
    week: 'สัปดาห์',
    workWeek: 'วันทำงาน',
    month: 'เดือน',
    year: 'ปี',
    agenda: 'กำหนดการ',
    weekAgenda: 'กำหนดการสัปดาห์',
    workWeekAgenda: 'กำหนดการวันทำงาน',
    monthAgenda: 'กำหนดการเดือน',
    today: 'วันนี้',
    noEvents: 'ไม่มีรายการ',
    emptyContainer: 'ไม่มีรายการในวันนี้',
    allDay: 'ทั้งวัน',
    start: 'เริ่ม',
    end: 'สิ้นสุด',
    more: 'เพิ่มเติม',
    close: 'ปิด',
    cancel: 'ยกเลิก',
    noTitle: '(ไม่มีหัวข้อ)',
    delete: 'ลบ',
    deleteEvent: 'ลบรายการ',
    save: 'บันทึก',
    previous: 'ก่อนหน้า',
    next: 'ถัดไป',
    timelineDay: 'ไทม์ไลน์วัน',
    timelineWeek: 'ไทม์ไลน์สัปดาห์',
    timelineWorkWeek: 'ไทม์ไลน์วันทำงาน',
    timelineMonth: 'ไทม์ไลน์เดือน',
    timelineYear: 'ไทม์ไลน์ปี',
  },
  datepicker: {
    today: 'วันนี้',
    placeholder: 'เลือกวันที่',
  },
  calendar: {
    today: 'วันนี้',
  },
  daterangepicker: {
    placeholder: 'เลือกช่วงวันที่',
    startLabel: 'วันเริ่มต้น',
    endLabel: 'วันสิ้นสุด',
    applyText: 'ตกลง',
    cancelText: 'ยกเลิก',
    selectedDays: 'วันที่เลือก',
    days: 'วัน',
    customRange: 'กำหนดช่วงเอง',
  },
  dropdowns: {
    noRecordsTemplate: 'ไม่พบข้อมูล',
    actionFailureTemplate: 'โหลดข้อมูลไม่สำเร็จ',
  },
  gantt: {
    zoomIn: 'ขยาย',
    zoomOut: 'ย่อ',
    zoomToFit: 'พอดีหน้าจอ',
    excelExport: 'ส่งออก Excel',
    csvExport: 'ส่งออก CSV',
    pdfExport: 'ส่งออก PDF',
    expandAll: 'ขยายทั้งหมด',
    collapseAll: 'ย่อทั้งหมด',
    nextTimeSpan: 'ช่วงถัดไป',
    prevTimeSpan: 'ช่วงก่อนหน้า',
    search: 'ค้นหา',
    add: 'เพิ่ม',
    edit: 'แก้ไข',
    update: 'บันทึก',
    delete: 'ลบ',
    cancel: 'ยกเลิก',
    save: 'บันทึก',
    saveButton: 'บันทึก',
    okText: 'ตกลง',
    day: 'วัน',
    days: 'วัน',
    hour: 'ชั่วโมง',
    hours: 'ชั่วโมง',
    minute: 'นาที',
    minutes: 'นาที',
    task: ' งาน',
    tasks: ' งาน',
    emptyRecord: 'ไม่มีงานในช่วงนี้',
    id: 'รหัส',
    name: 'ชื่องาน',
    startDate: 'เริ่ม',
    endDate: 'สิ้นสุด',
    duration: 'ระยะเวลา',
    progress: 'ความคืบหน้า',
    dependency: 'งานที่ต้องทำก่อน',
    notes: 'บันทึก',
    resourceName: 'ผู้รับผิดชอบ',
    taskInformation: 'รายละเอียดงาน',
    editDialogTitle: 'รายละเอียดงาน',
    addDialogTitle: 'งานใหม่',
    generalTab: 'ทั่วไป',
    unassignedTask: 'ยังไม่ระบุผู้รับ',
  },
  pivotview: {
    applyToGrandTotal: 'ใช้กับผลรวมทั้งหมด',
    grandTotal: 'รวมทั้งหมด',
    total: 'รวม',
    value: 'ค่า',
    noValue: 'ไม่มีค่า',
    row: 'แถว',
    column: 'คอลัมน์',
    collapse: 'ยุบ',
    expand: 'ขยาย',
    emptyData: 'ไม่มีแถวให้แสดง',
    grouping: 'จัดกลุ่ม',
    sort: 'เรียง',
  },
  pivotfieldlist: {
    grandTotal: 'รวมทั้งหมด',
    emptyData: 'ไม่มีแถวให้แสดง',
  },
};

const MONTHS_WIDE = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTHS_ABBR = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const DAYS_WIDE = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
const DAYS_ABBR = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const DAYS_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

const byMonth = (names: readonly string[]) => Object.fromEntries(names.map((n, i) => [String(i + 1), n]));
const byDay = (names: readonly string[]) => Object.fromEntries(DAY_KEYS.map((k, i) => [k, names[i]]));

/** Thai date patterns for the skeletons Syncfusion asks for (same keys as its en-US data). */
export const THAI_AVAILABLE_FORMATS: Record<string, string> = {
  d: 'd',
  E: 'ccc',
  Ed: 'E d',
  Ehm: 'E h:mm a',
  EHm: 'E HH:mm',
  Ehms: 'E h:mm:ss a',
  EHms: 'E HH:mm:ss',
  Gy: 'y',
  GyMMM: 'MMM y',
  GyMMMd: 'd MMM y',
  GyMMMEd: 'E d MMM y',
  h: 'h a',
  H: 'HH',
  hm: 'h:mm a',
  Hm: 'HH:mm',
  hms: 'h:mm:ss a',
  Hms: 'HH:mm:ss',
  hmsv: 'h:mm:ss a v',
  Hmsv: 'HH:mm:ss v',
  hmv: 'h:mm a v',
  Hmv: 'HH:mm v',
  M: 'L',
  Md: 'dd/MM',
  MEd: 'E dd/MM',
  MMM: 'LLL',
  MMMd: 'd MMM',
  MMMEd: 'E d MMM',
  MMMMd: 'd MMMM',
  ms: 'mm:ss',
  y: 'y',
  yM: 'M/y',
  yMd: 'dd/MM/yyyy',
  yMEd: 'E dd/MM/yyyy',
  yMMM: 'MMM y',
  yMMMd: 'd MMM y',
  yMMMEd: 'E d MMM y',
  yMMMM: 'MMMM y',
};

/** Builds CLDR `main.th` from Syncfusion's built-in en-US object. */
export function buildThaiCldr(): { main: { th: unknown } } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base = JSON.parse(JSON.stringify(IntlBase.defaultObject)) as any;
  const g = base.dates.calendars.gregorian;
  const months = { abbreviated: byMonth(MONTHS_ABBR), narrow: byMonth(MONTHS_ABBR), wide: byMonth(MONTHS_WIDE) };
  const days = { abbreviated: byDay(DAYS_ABBR), narrow: byDay(DAYS_SHORT), short: byDay(DAYS_SHORT), wide: byDay(DAYS_WIDE) };
  g.months = { format: months, 'stand-alone': months };
  g.days = { format: days, 'stand-alone': days };
  g.dayPeriods = { format: { wide: { am: 'ก่อนเที่ยง', pm: 'หลังเที่ยง' }, abbreviated: { am: 'AM', pm: 'PM' } } };
  g.dateFormats = { full: 'EEEEที่ dd/MM/yyyy', long: 'dd/MM/yyyy', medium: 'dd/MM/yyyy', short: 'dd/MM/yyyy' };
  g.timeFormats = { full: 'HH:mm:ss', long: 'HH:mm:ss', medium: 'HH:mm:ss', short: 'HH:mm' };
  g.dateTimeFormats = {
    full: '{1} {0}',
    long: '{1} {0}',
    medium: '{1} {0}',
    short: '{1} {0}',
    availableFormats: { ...THAI_AVAILABLE_FORMATS },
  };
  return { main: { th: base } };
}

let registered = false;

/** Call once before bootstrap. */
export function registerThaiCulture(): void {
  if (registered) return;
  registered = true;
  L10n.load({ th: THAI_UI_TEXT, 'en-US': THAI_UI_TEXT });
  loadCldr(buildThaiCldr());
  setCulture('th');
}
