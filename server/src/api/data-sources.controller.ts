import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  DATA_SOURCE_PRESETS,
  DataSourceInput,
  dataSourceSlug,
  endpointProblem,
  isDataSourceKind,
} from '../../../shared/domain/data-sources';
import { isIsoDate } from '../../../shared/domain/holidays';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { APP_CONFIG, AppConfig } from '../config';
import {
  dataSourceView,
  deleteDataSource,
  getDataSource,
  insertDataSource,
  leaveSyncStatus,
  listDataSources,
  listHrEmployeeMappings,
  setHrEmployeeMapping,
  updateDataSource,
} from '../data/data-sources.repo';
import { Db } from '../db/db.service';
import { DataSourceNotConfiguredError, DataSourcesService } from '../integrations/data-sources/data-sources.service';

const MAX_NAME = 120;
const MAX_TOKEN = 8000;
const MAX_SYNC_DAYS = 800;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,48}$/;

function str(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new BadRequestException(`${label} ต้องเป็นข้อความ`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new BadRequestException(`${label} ยาวเกิน ${max} ตัวอักษร`);
  return trimmed;
}

function validated(body: Partial<DataSourceInput>, requireKind: boolean): Omit<DataSourceInput, 'clearToken'> & {
  token: string | undefined;
} {
  if (requireKind && !isDataSourceKind(body.kind)) throw new BadRequestException('ชนิดข้อมูลต้องเป็น holidays หรือ leaves');
  const name = str(body.name, 'ชื่อ', MAX_NAME);
  if (!name) throw new BadRequestException('ต้องตั้งชื่อแหล่งข้อมูล');
  const endpointUrl = str(body.endpointUrl, 'endpoint', 1000);
  const problem = endpointProblem(endpointUrl);
  if (problem) throw new BadRequestException(problem);
  const token = body.token === undefined || body.token === '' ? undefined : str(body.token, 'API token', MAX_TOKEN);
  if (token && /\s/.test(token)) throw new BadRequestException('API token ต้องไม่มีช่องว่าง (ไม่ต้องใส่คำว่า Bearer)');
  return {
    kind: body.kind as DataSourceInput['kind'],
    name,
    endpointUrl,
    token,
    enabled: body.enabled !== false,
    autoSync: body.autoSync !== false,
  };
}

/**
 * HR data sources (endpoint + encrypted token), their sync, and HR employee codes. Admin-only,
 * except the read-only leave sync summary that any signed-in role may see.
 */
@Controller('api/data-sources')
export class DataSourcesController {
  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly sources: DataSourcesService,
  ) {}

  @Get()
  @Roles('admin')
  async list() {
    const [rows, employees] = await Promise.all([listDataSources(this.db), listHrEmployeeMappings(this.db)]);
    return {
      ok: true,
      sources: rows.map(dataSourceView),
      presets: DATA_SOURCE_PRESETS,
      employees,
      envHolidayFallback: Boolean(this.config.hrplus.token),
    };
  }

  /** Any signed-in role: when leave was last synced. Never endpoint URLs, tokens, names or error text. */
  @Get('leaves/sync-status')
  async leaveSyncStatus() {
    return { ok: true, ...(await leaveSyncStatus(this.db)) };
  }

  @Post()
  @Roles('admin')
  async create(@Body() body: Partial<DataSourceInput> & { id?: unknown }, @Req() req: AuthedRequest) {
    const input = validated(body, true);
    const id = body.id === undefined || body.id === '' ? dataSourceSlug(input.name, input.kind) : String(body.id);
    if (!ID_PATTERN.test(id)) throw new BadRequestException('รหัสแหล่งข้อมูลใช้ได้เฉพาะ a-z 0-9 และ -');
    const actor = req.authUser?.person.id ?? null;
    let row = await insertDataSource(this.db, {
      id,
      ...input,
      token: input.token ?? '',
      actor,
      encKey: this.config.tokenEncKey,
    });
    // A taken slug from the name: try name-2, name-3, …
    for (let n = 2; !row && body.id === undefined && n < 20; n += 1) {
      row = await insertDataSource(this.db, {
        id: `${id.slice(0, 45)}-${n}`,
        ...input,
        token: input.token ?? '',
        actor,
        encKey: this.config.tokenEncKey,
      });
    }
    if (!row) throw new ConflictException(`มีแหล่งข้อมูลรหัส ${id} อยู่แล้ว`);
    await this.db.audit(actor, 'data_sources.create', row.id, {
      kind: row.kind,
      name: row.name,
      endpointUrl: row.endpoint_url,
      hasToken: Boolean(row.token_enc),
    });
    return { ok: true, source: dataSourceView(row) };
  }

  @Patch(':id')
  @Roles('admin')
  async update(@Param('id') id: string, @Body() body: Partial<DataSourceInput>, @Req() req: AuthedRequest) {
    const existing = await getDataSource(this.db, id);
    if (!existing) throw new NotFoundException('ไม่พบแหล่งข้อมูลนี้');
    const input = validated({ ...body, kind: existing.kind }, false);
    const actor = req.authUser?.person.id ?? null;
    const row = await updateDataSource(this.db, id, {
      ...input,
      token: body.clearToken === true ? '' : input.token,
      actor,
      encKey: this.config.tokenEncKey,
    });
    if (!row) throw new NotFoundException('ไม่พบแหล่งข้อมูลนี้');
    await this.db.audit(actor, 'data_sources.update', id, {
      name: row.name,
      endpointUrl: row.endpoint_url,
      enabled: row.enabled,
      autoSync: row.auto_sync,
      tokenChanged: body.clearToken === true || input.token !== undefined,
    });
    return { ok: true, source: dataSourceView(row) };
  }

  @Delete(':id')
  @Roles('admin')
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    const removed = await this.db.tx((tx) => deleteDataSource(tx, id));
    if (!removed) throw new NotFoundException('ไม่พบแหล่งข้อมูลนี้');
    await this.db.audit(req.authUser?.person.id ?? null, 'data_sources.delete', id, {});
    return { ok: true };
  }

  /** Calls the first page and reports counts only. */
  @Post(':id/test')
  @Roles('admin')
  async test(@Param('id') id: string) {
    const row = await getDataSource(this.db, id);
    if (!row) throw new NotFoundException('ไม่พบแหล่งข้อมูลนี้');
    return { ok: true, result: await this.sources.test(row) };
  }

  /** Body: {} for the default window, or { start, end }. */
  @Post(':id/sync')
  @Roles('admin')
  async sync(@Param('id') id: string, @Body() body: { start?: unknown; end?: unknown }, @Req() req: AuthedRequest) {
    let range: { start: string; end: string } | null = null;
    if (body?.start !== undefined || body?.end !== undefined) {
      if (!isIsoDate(body.start) || !isIsoDate(body.end)) throw new BadRequestException('start/end ต้องเป็น YYYY-MM-DD');
      const days = (Date.parse(body.end) - Date.parse(body.start)) / 86_400_000;
      if (days < 0 || days > MAX_SYNC_DAYS) {
        throw new BadRequestException(`ช่วงวันที่ต้องไม่เกิน ${MAX_SYNC_DAYS} วัน และวันเริ่มต้องไม่เกินวันสิ้นสุด`);
      }
      range = { start: body.start, end: body.end };
    }
    try {
      return { ok: true, ...(await this.sources.sync(id, range, req.authUser?.person.id ?? null)) };
    } catch (error) {
      if (error instanceof DataSourceNotConfiguredError) throw new BadRequestException(error.message);
      throw new BadGatewayException(`ซิงก์ไม่สำเร็จ: ${error instanceof Error ? error.message : error}`);
    }
  }

  /** Links an HR employee code to a person (personId null unlinks), then rebuilds synced leave. */
  @Put('employees/:employeeId')
  @Roles('admin')
  async mapEmployee(
    @Param('employeeId') employeeId: string,
    @Body() body: { personId?: unknown },
    @Req() req: AuthedRequest,
  ) {
    const code = employeeId.trim();
    if (!code || code.length > 64) throw new BadRequestException('รหัสพนักงานไม่ถูกต้อง');
    const personId = body.personId === null || body.personId === '' ? null : body.personId;
    if (personId !== null && typeof personId !== 'string') throw new BadRequestException('personId ต้องเป็นข้อความ');
    const ok = await this.db.tx((tx) => setHrEmployeeMapping(tx, code, personId));
    if (!ok) throw new NotFoundException('ไม่พบพนักงานในระบบ');
    const leaveDays = await this.sources.reprojectLeaves();
    await this.db.audit(req.authUser?.person.id ?? null, 'data_sources.map_employee', code, { personId });
    return { ok: true, leaveDays, employees: await listHrEmployeeMappings(this.db) };
  }
}
