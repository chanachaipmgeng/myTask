import { BadRequestException, Body, Controller, Get, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { AuthedRequest } from '../auth/auth.guard';
import {
  listAlertReads,
  listNotifications,
  markAlertsRead,
  markNotificationsRead,
} from '../data/notifications.repo';
import { Db } from '../db/db.service';

/** The signed-in person's bell (P22-3 part 4). Every call only reads or changes the caller's own rows. */
@Controller('api/notifications')
export class NotificationsController {
  constructor(private readonly db: Db) {}

  private me(req: AuthedRequest): string {
    const id = req.authUser?.person.id;
    if (!id) throw new UnauthorizedException();
    return id;
  }

  @Get()
  async list(@Req() req: AuthedRequest, @Query('limit') limit?: string) {
    return listNotifications(this.db, this.me(req), Number(limit) || 50);
  }

  @Post('read')
  async read(@Req() req: AuthedRequest, @Body() body: { ids?: unknown; all?: boolean }) {
    const me = this.me(req);
    if (body?.all === true) return { ok: true, updated: await markNotificationsRead(this.db, me, 'all') };
    if (!Array.isArray(body?.ids)) throw new BadRequestException('ids or all is required');
    const ids = body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
    return { ok: true, updated: await markNotificationsRead(this.db, me, ids) };
  }

  @Get('alert-reads')
  async alertReads(@Req() req: AuthedRequest) {
    return { keys: await listAlertReads(this.db, this.me(req)) };
  }

  @Post('alert-reads')
  async markAlerts(@Req() req: AuthedRequest, @Body() body: { keys?: unknown }) {
    if (!Array.isArray(body?.keys)) throw new BadRequestException('keys is required');
    const keys = body.keys.filter((k): k is string => typeof k === 'string');
    return { ok: true, added: await markAlertsRead(this.db, this.me(req), keys) };
  }
}
