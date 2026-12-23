import { BadRequestException, Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { KpiPeriodType, parsePeriodKey } from '../../../shared/domain/kpi-snapshot';
import { freezeBlockers } from '../../../shared/domain/multi-team';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { getKpiPeriodLock, listKpiSnapshotPeriods, listKpiSnapshots } from '../data/kpi-snapshots.repo';
import { Db } from '../db/db.service';
import { KpiSnapshotService } from '../kpi/kpi-snapshot.service';

@Controller('api/kpi-snapshots')
export class KpiSnapshotsController {
  constructor(
    private readonly db: Db,
    private readonly snapshots: KpiSnapshotService,
    private readonly scope: VisibilityScopeService,
  ) {}

  @Get('periods')
  async periods() {
    return { periods: await listKpiSnapshotPeriods(this.db) };
  }

  @Get()
  async list(
    @Query('periodType') periodTypeRaw: string | undefined,
    @Query('periodKey') periodKeyRaw: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const periodType = periodTypeRaw as KpiPeriodType;
    const periodKey = (periodKeyRaw ?? '').trim();
    if (periodType !== 'month' && periodType !== 'quarter') {
      return { ok: false, message: 'periodType must be month or quarter', rows: [] };
    }
    if (!periodKey) {
      return { ok: false, message: 'periodKey required', rows: [] };
    }
    try {
      parsePeriodKey(periodType, periodKey);
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'invalid period',
        rows: [],
      };
    }
    const ctx = await this.scope.resolve(req.authUser);
    const allRows = await listKpiSnapshots(this.db, periodType, periodKey);
    const rows = ctx.isAdmin
      ? allRows
      : ctx.access === 'member'
        ? allRows.filter((r) => r.personId === ctx.selfId)
        : ctx.allowedPersonIds
          ? allRows.filter((r) => ctx.allowedPersonIds!.has(r.personId))
          : allRows;
    const otherIds = rows.map((r) => r.personId).filter((id) => id !== ctx.selfId);
    const others = otherIds.length;
    if (others > 0) {
      // PDPA: record that someone viewed other people's frozen scores.
      await this.db.audit(ctx.selfId, 'privacy.score_view', null, {
        source: 'kpi-snapshots',
        periodType,
        periodKey,
        people: others,
        personIds: otherIds,
      });
    }
    return { ok: true, rows };
  }

  /** What a freeze of this period would store, and what to fix first. Reads only. */
  @Get('preflight')
  @Roles('admin', 'lead')
  async preflight(
    @Query('periodType') periodTypeRaw: string | undefined,
    @Query('periodKey') periodKeyRaw: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    const periodType = periodTypeRaw as KpiPeriodType;
    const periodKey = (periodKeyRaw ?? '').trim();
    if (periodType !== 'month' && periodType !== 'quarter') {
      throw new BadRequestException('periodType must be month or quarter');
    }
    try {
      parsePeriodKey(periodType, periodKey);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'invalid period');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const visible = new Set(ctx.visiblePeople.map((p) => p.id));
    const [report, locked] = await Promise.all([
      this.snapshots.preflight(periodType, periodKey, visible),
      getKpiPeriodLock(this.db, periodType, periodKey),
    ]);
    const others = report.previewDiffs.map((row) => row.personId).filter((id) => id !== ctx.selfId);
    if (others.length > 0) {
      // PDPA: the preview shows other people's scores.
      await this.db.audit(ctx.selfId, 'privacy.score_view', null, {
        source: 'kpi-snapshots/preflight',
        periodType,
        periodKey,
        people: others.length,
        personIds: others,
      });
    }
    return { ok: true, report, locked };
  }

  @Post('capture')
  @Roles('admin', 'lead')
  async capture(
    @Body() body: { periodType?: string; periodKey?: string; replace?: boolean; reason?: string },
    @Req() req: AuthedRequest,
  ) {
    const periodType = body.periodType as KpiPeriodType;
    const periodKey = (body.periodKey ?? '').trim();
    if (periodType !== 'month' && periodType !== 'quarter') {
      return { ok: false, message: 'periodType must be month or quarter' };
    }
    if (!periodKey) {
      return { ok: false, message: 'periodKey required' };
    }
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (body.replace === true) {
      const ctx = await this.scope.resolve(req.authUser);
      if (ctx.access !== 'admin') {
        return { ok: false, message: 'เฉพาะผู้ดูแลระบบที่แทนที่คะแนนที่ล็อกไว้ได้' };
      }
      if (!reason) {
        return { ok: false, message: 'ระบุเหตุผลก่อนแทนที่คะแนนที่ล็อกไว้' };
      }
    }
    try {
      // The same gates as /admin/snapshot-check, whichever page asks. The monthly job does not come here.
      const report = await this.snapshots.preflight(periodType, periodKey, null);
      if (report.readiness === 'blocked') {
        return { ok: false, message: `ยังล็อกคะแนนไม่ได้ — ${freezeBlockers(report).join(' · ')}` };
      }
      return await this.snapshots.capture(
        periodType,
        periodKey,
        req.authUser?.person.id ?? null,
        body.replace === true ? { reason } : undefined,
      );
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'capture failed' };
    }
  }
}
