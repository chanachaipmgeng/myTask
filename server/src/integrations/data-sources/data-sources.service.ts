import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { thaiCronJob } from '../../common/job-schedule';
import {
  DataSourceTestResult,
  LeaveSyncResult,
  fillEndpoint,
} from '../../../../shared/domain/data-sources';
import { HolidaySyncResult, HrPlusHoliday, holidaySyncRange, parseHrPlusHolidays } from '../../../../shared/domain/holidays';
import { HrLeaveRecord, parseHrLeavePage } from '../../../../shared/domain/hr-leaves';
import { publicHolidays } from '../../../../shared/domain/work-calendar';
import { todayInBangkok } from '../../../../shared/domain/workflow';
import { HolidayCalendarService } from '../../calendar/holiday-calendar.service';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import {
  DataSourceRow,
  dataSourceToken,
  getDataSource,
  leaveSourceIds,
  listDataSources,
  projectHrLeaves,
  recordSyncOutcome,
  stageHrLeaves,
} from '../../data/data-sources.repo';
import { applyHrPlusHolidays } from '../../data/holidays.repo';
import { Db } from '../../db/db.service';

const LEAVE_SYNC_LOCK = 727302;
const FETCH_TIMEOUT_MS = 30_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
/** Default leave window: recent past (late approvals/cancellations) and planned leave ahead. */
const LEAVE_DAYS_BACK = 90;
const LEAVE_DAYS_AHEAD = 180;

export class DataSourceNotConfiguredError extends Error {}

/** Endpoint + token to call, from a data source row or the HRPLUS_* env fallback. */
export interface ResolvedSource {
  id: string | null;
  name: string;
  endpointUrl: string;
  token: string;
}

function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function defaultLeaveRange(today = todayInBangkok()): { start: string; end: string } {
  return { start: shiftIso(today, -LEAVE_DAYS_BACK), end: shiftIso(today, LEAVE_DAYS_AHEAD) };
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'ปลายทางไม่ตอบภายในเวลาที่กำหนด';
    return error.message;
  }
  return String(error);
}

/** Calls admin-configured HR endpoints and syncs company holidays and employee leave from them. */
@Injectable()
export class DataSourcesService implements OnModuleInit {
  private readonly log = new Logger(DataSourcesService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly calendar: HolidayCalendarService,
  ) {}

  onModuleInit(): void {
    if (!jobsEnabled(this.config)) return;
    const expr = this.config.hrplus.leaveCron;
    if (!expr) return;
    try {
      const job = thaiCronJob(expr, () => {
        void this.scheduledLeaveSync();
      });
      this.schedulerRegistry.addCronJob('hr-leave-sync', job);
      job.start();
      this.log.log(`HR leave sync registered: ${expr}`);
    } catch (error) {
      this.log.warn(`Invalid HRPLUS_LEAVE_SYNC_CRON "${expr}": ${errorText(error)}`);
    }
  }

  resolve(row: DataSourceRow): ResolvedSource {
    return {
      id: row.id,
      name: row.name,
      endpointUrl: row.endpoint_url,
      token: dataSourceToken(row, this.config.tokenEncKey, this.config.tokenEncKeyPrev),
    };
  }

  /** The enabled holiday source, else the HRPLUS_URL/HRPLUS_TOKEN env setup, else null. */
  async holidaySource(): Promise<ResolvedSource | null> {
    const rows = await listDataSources(this.db, 'holidays');
    const row = rows.find((r) => r.enabled && r.token_enc);
    if (row) return this.resolve(row);
    if (this.config.hrplus.token) {
      return {
        id: null,
        name: 'HRPLUS_TOKEN (env)',
        endpointUrl: `${this.config.hrplus.url}/plus/employee/public-holiday?start={start}&end={end}`,
        token: this.config.hrplus.token,
      };
    }
    return null;
  }

  /** GET one filled endpoint; returns parsed JSON. */
  async fetchJson(
    source: ResolvedSource,
    values: { start: string; end: string; page?: number; size?: number },
  ): Promise<{ status: number; body: unknown }> {
    if (!source.token) throw new DataSourceNotConfiguredError(`ยังไม่ได้ใส่ API token ของ“${source.name}”`);
    const url = fillEndpoint(source.endpointUrl, values);
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${source.token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      const hint =
        response.status === 401 || response.status === 403
          ? ' (token หมดอายุหรือไม่มีสิทธิ์)'
          : response.status >= 300 && response.status < 400
            ? ' (ถูกส่งต่อไปหน้าอื่น token อาจไม่ถูกต้อง)'
            : response.status === 404
            ? ' (ไม่พบ endpoint ตรวจ URL อีกครั้ง)'
            : '';
      throw Object.assign(new Error(`ปลายทางตอบกลับ HTTP ${response.status}${hint}`), { status: response.status });
    }
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_BODY_BYTES) throw new Error('ข้อมูลที่ตอบกลับใหญ่เกินไป');
    const text = await response.text();
    if (text.length > MAX_BODY_BYTES) throw new Error('ข้อมูลที่ตอบกลับใหญ่เกินไป');
    try {
      return { status: response.status, body: JSON.parse(text) };
    } catch {
      throw new Error('ปลายทางไม่ได้ตอบเป็น JSON');
    }
  }

  async fetchHolidays(source: ResolvedSource, range: { start: string; end: string }): Promise<HrPlusHoliday[]> {
    const { body } = await this.fetchJson(source, range);
    return parseHrPlusHolidays(body);
  }

  /** All pages of leave for the range. */
  async fetchLeaves(
    source: ResolvedSource,
    range: { start: string; end: string },
  ): Promise<{ records: HrLeaveRecord[]; pages: number }> {
    const records: HrLeaveRecord[] = [];
    const paged = source.endpointUrl.includes('{page}');
    let pages = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const { body } = await this.fetchJson(source, { ...range, page, size: PAGE_SIZE });
      const parsed = parseHrLeavePage(body);
      pages += 1;
      records.push(...parsed.records);
      if (!paged || parsed.last || parsed.rawCount === 0) break;
      if (page === MAX_PAGES - 1) throw new Error(`ข้อมูลเกิน ${MAX_PAGES} หน้า ลองลดช่วงวันที่`);
    }
    return { records, pages };
  }

  /** Holiday sync used by /admin/holidays and its monthly job. */
  async syncHolidays(range: { start: string; end: string }, actorId: string | null): Promise<HolidaySyncResult> {
    const source = await this.holidaySource();
    if (!source) throw new DataSourceNotConfiguredError('ยังไม่ได้ตั้งค่าแหล่งข้อมูลวันหยุด (หน้าเชื่อมต่อข้อมูล HR)');
    return this.runHolidaySync(source, range, actorId);
  }

  private async runHolidaySync(
    source: ResolvedSource,
    range: { start: string; end: string },
    actorId: string | null,
  ): Promise<HolidaySyncResult> {
    try {
      const incoming = await this.fetchHolidays(source, range);
      const result = await this.db.tx((tx) => applyHrPlusHolidays(tx, range, incoming, actorId));
      await this.db.audit(actorId, 'holidays.sync_hrplus', 'public_holidays', { ...result, source: source.id });
      await this.calendar.reload();
      // Synced leave skips holidays, so a changed calendar changes which days are leave.
      await this.reprojectLeaves().catch((error) => this.log.warn(`Leave re-projection failed: ${errorText(error)}`));
      if (source.id) {
        await recordSyncOutcome(
          this.db,
          source.id,
          'ok',
          `${range.start} → ${range.end}: ดึง ${result.fetched} · เพิ่ม ${result.added} · แก้ ${result.updated} · ลบ ${result.removed}`,
        );
      }
      return result;
    } catch (error) {
      if (source.id) await recordSyncOutcome(this.db, source.id, 'error', errorText(error));
      throw error;
    }
  }

  async syncLeaves(
    row: DataSourceRow,
    range: { start: string; end: string },
    actorId: string | null,
  ): Promise<LeaveSyncResult> {
    const source = this.resolve(row);
    try {
      const { records, pages } = await this.fetchLeaves(source, range);
      const holidays = publicHolidays();
      const outcome = await this.db.tx(async (tx) => {
        const staged = await stageHrLeaves(tx, row.id, range, records);
        const projected = await projectHrLeaves(tx, row.id, holidays);
        return { staged, projected };
      });
      const result: LeaveSyncResult = {
        range,
        fetched: records.length,
        pages,
        employees: outcome.projected.employees,
        unmatchedEmployees: outcome.projected.unmatchedEmployees,
        leaveDays: outcome.projected.leaveDays,
        removed: outcome.staged.removed + outcome.projected.removed,
        keptManual: outcome.projected.keptManual,
      };
      await this.db.audit(actorId, 'leaves.sync', `data_sources:${row.id}`, result);
      await recordSyncOutcome(
        this.db,
        row.id,
        'ok',
        `${range.start} → ${range.end}: ${result.fetched} รายการ · ลงปฏิทิน ${result.leaveDays} วัน` +
          (result.unmatchedEmployees > 0 ? ` · ยังไม่จับคู่ ${result.unmatchedEmployees} รหัส` : ''),
      );
      return result;
    } catch (error) {
      await recordSyncOutcome(this.db, row.id, 'error', errorText(error));
      throw error;
    }
  }

  /** Syncs one source by id; the range defaults by kind. */
  async sync(
    id: string,
    range: { start: string; end: string } | null,
    actorId: string | null,
  ): Promise<{ kind: 'holidays'; result: HolidaySyncResult } | { kind: 'leaves'; result: LeaveSyncResult }> {
    const row = await getDataSource(this.db, id);
    if (!row) throw new DataSourceNotConfiguredError('ไม่พบแหล่งข้อมูลนี้');
    if (row.kind === 'holidays') {
      const r = range ?? holidaySyncRange(Number(todayInBangkok().slice(0, 4)));
      return { kind: 'holidays', result: await this.runHolidaySync(this.resolve(row), r, actorId) };
    }
    return { kind: 'leaves', result: await this.syncLeaves(row, range ?? defaultLeaveRange(), actorId) };
  }

  /** Calls the first page only and reports counts, never record contents. */
  async test(row: DataSourceRow): Promise<DataSourceTestResult> {
    const source = this.resolve(row);
    const today = todayInBangkok();
    const range =
      row.kind === 'holidays' ? holidaySyncRange(Number(today.slice(0, 4))) : defaultLeaveRange(today);
    try {
      const { status, body } = await this.fetchJson(source, { ...range, page: 0, size: PAGE_SIZE });
      if (row.kind === 'holidays') {
        const list = parseHrPlusHolidays(body);
        return {
          ok: true,
          status,
          records: list.length,
          totalRecords: list.length,
          employees: null,
          message: `เชื่อมต่อได้ · พบวันหยุด ${list.length} วัน (${range.start} → ${range.end})`,
        };
      }
      const page = parseHrLeavePage(body);
      const employees = new Set(page.records.map((r) => r.employeeId)).size;
      return {
        ok: true,
        status,
        records: page.records.length,
        totalRecords: page.totalElements,
        employees,
        message:
          `เชื่อมต่อได้ · หน้าแรก ${page.records.length} รายการ จาก ${employees} คน` +
          (page.totalElements !== null ? ` · ทั้งหมด ${page.totalElements} รายการ` : '') +
          ` (${range.start} → ${range.end})`,
      };
    } catch (error) {
      const status = (error as { status?: number }).status ?? null;
      return { ok: false, status, records: 0, totalRecords: null, employees: null, message: errorText(error) };
    }
  }

  /** After an HR employee code is (un)linked: rebuild synced leave from what is already staged. */
  async reprojectLeaves(): Promise<number> {
    const ids = await leaveSourceIds(this.db);
    const holidays = publicHolidays();
    let days = 0;
    await this.db.tx(async (tx) => {
      for (const id of ids) days += (await projectHrLeaves(tx, id, holidays)).leaveDays;
    });
    return days;
  }

  private async scheduledLeaveSync(): Promise<void> {
    const outcome = await this.db.withAdvisoryLock(LEAVE_SYNC_LOCK, async () => {
      const rows = (await listDataSources(this.db, 'leaves')).filter((r) => r.enabled && r.auto_sync && r.token_enc);
      for (const row of rows) {
        try {
          const result = await this.syncLeaves(row, defaultLeaveRange(), null);
          this.log.log(`Leave sync ${row.id}: ${result.fetched} records, ${result.leaveDays} days`);
        } catch (error) {
          this.log.warn(`Leave sync ${row.id} failed: ${errorText(error)}`);
        }
      }
    });
    if (!outcome.acquired) this.log.log('Leave sync skipped: another instance holds the lock');
  }
}
