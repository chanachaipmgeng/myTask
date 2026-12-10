import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { holidaySyncRange, isIsoDate } from '../../../shared/domain/holidays';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { createHoliday, deleteHoliday, listHolidays, updateHoliday } from '../data/holidays.repo';
import { Db } from '../db/db.service';
import { HolidayCalendarService } from '../calendar/holiday-calendar.service';
import { HrPlusHolidaysService, HrPlusNotConfiguredError } from '../integrations/hrplus/hrplus-holidays.service';

const MAX_NAME = 300;
const MAX_NOTE = 1000;
const MAX_SYNC_DAYS = 800;

function text(value: unknown, max: number, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`${label} ต้องเป็นข้อความ`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new BadRequestException(`${label} ยาวเกิน ${max} ตัวอักษร`);
  return trimmed;
}

function dateParam(value: unknown, label = 'วันที่'): string {
  if (!isIsoDate(value)) throw new BadRequestException(`${label} ต้องเป็น YYYY-MM-DD`);
  return value;
}

@Controller('api/holidays')
export class HolidaysController {
  constructor(
    private readonly db: Db,
    private readonly hrplus: HrPlusHolidaysService,
    private readonly calendar: HolidayCalendarService,
  ) {}

  /** Every signed-in role can read the calendar. */
  @Get()
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async list(@Query('start') start?: string, @Query('end') end?: string, @Query('activeOnly') activeOnly?: string) {
    const holidays = await listHolidays(this.db, {
      start: start ? dateParam(start, 'start') : undefined,
      end: end ? dateParam(end, 'end') : undefined,
      activeOnly: activeOnly === '1' || activeOnly === 'true',
    });
    return { ok: true, holidays, hrplusConfigured: await this.hrplus.isConfigured() };
  }

  @Post()
  @Roles('admin')
  async create(
    @Body() body: { date?: unknown; nameTh?: unknown; nameEn?: unknown; note?: unknown; active?: unknown },
    @Req() req: AuthedRequest,
  ) {
    const date = dateParam(body.date);
    const nameTh = text(body.nameTh, MAX_NAME, 'ชื่อวันหยุด');
    if (!nameTh) throw new BadRequestException('กรุณาใส่ชื่อวันหยุด');
    const actor = req.authUser?.person.id ?? null;
    const holiday = await createHoliday(
      this.db,
      {
        date,
        nameTh,
        nameEn: text(body.nameEn, MAX_NAME, 'ชื่อภาษาอังกฤษ') ?? '',
        note: text(body.note, MAX_NOTE, 'หมายเหตุ') || null,
        active: body.active === undefined ? true : Boolean(body.active),
      },
      actor,
    );
    if (!holiday) throw new ConflictException(`วันที่ ${date} มีวันหยุดอยู่แล้ว`);
    await this.db.audit(actor, 'holidays.create', date, holiday);
    await this.calendar.reload();
    return { ok: true, holiday };
  }

  @Patch(':date')
  @Roles('admin')
  async update(
    @Param('date') rawDate: string,
    @Body() body: { nameTh?: unknown; nameEn?: unknown; note?: unknown; active?: unknown },
    @Req() req: AuthedRequest,
  ) {
    const date = dateParam(rawDate);
    const nameTh = text(body.nameTh, MAX_NAME, 'ชื่อวันหยุด');
    if (nameTh !== undefined && !nameTh) throw new BadRequestException('กรุณาใส่ชื่อวันหยุด');
    const note = text(body.note, MAX_NOTE, 'หมายเหตุ');
    const actor = req.authUser?.person.id ?? null;
    const holiday = await updateHoliday(
      this.db,
      date,
      {
        nameTh,
        nameEn: text(body.nameEn, MAX_NAME, 'ชื่อภาษาอังกฤษ'),
        note: note === undefined ? undefined : note || null,
        active: body.active === undefined ? undefined : Boolean(body.active),
      },
      actor,
    );
    if (!holiday) throw new NotFoundException(`ไม่พบวันหยุดวันที่ ${date}`);
    await this.db.audit(actor, 'holidays.update', date, body);
    await this.calendar.reload();
    return { ok: true, holiday };
  }

  @Delete(':date')
  @Roles('admin')
  async remove(@Param('date') rawDate: string, @Req() req: AuthedRequest) {
    const date = dateParam(rawDate);
    const removed = await deleteHoliday(this.db, date);
    if (!removed) throw new NotFoundException(`ไม่พบวันหยุดวันที่ ${date}`);
    await this.db.audit(req.authUser?.person.id ?? null, 'holidays.delete', date, removed);
    await this.calendar.reload();
    return { ok: true };
  }

  /** Pulls days from HRPlus. Body: { year } or { start, end }. */
  @Post('sync')
  @Roles('admin')
  async sync(@Body() body: { year?: unknown; start?: unknown; end?: unknown }, @Req() req: AuthedRequest) {
    let range: { start: string; end: string };
    if (body.year !== undefined) {
      const year = Number(body.year);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        throw new BadRequestException('ปีต้องอยู่ระหว่าง 2000–2100');
      }
      range = holidaySyncRange(year);
    } else {
      range = { start: dateParam(body.start, 'start'), end: dateParam(body.end, 'end') };
    }
    const days = (Date.parse(range.end) - Date.parse(range.start)) / 86_400_000;
    if (days < 0 || days > MAX_SYNC_DAYS) {
      throw new BadRequestException(`ช่วงวันที่ต้องไม่เกิน ${MAX_SYNC_DAYS} วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด`);
    }
    try {
      const result = await this.hrplus.sync(range, req.authUser?.person.id ?? null);
      return { ok: true, result };
    } catch (error) {
      if (error instanceof HrPlusNotConfiguredError) throw new ServiceUnavailableException(error.message);
      throw new BadGatewayException(`ซิงก์วันหยุดจาก HRPlus ไม่สำเร็จ: ${error instanceof Error ? error.message : error}`);
    }
  }
}
