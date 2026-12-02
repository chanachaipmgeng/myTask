import { BadRequestException, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { Db } from '../db/db.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';

/** Delivery reliability views for admins (Enterprise P2 #17). */
@Controller('api/ops')
export class OpsController {
  constructor(
    private readonly db: Db,
    private readonly outbox: TeamsOutboxService,
  ) {}

  /** Teams messages that are waiting for a retry or gave up ('open' = pending + dead). */
  @Roles('admin')
  @Get('outbox')
  async listOutbox(@Query('status') status = 'open') {
    if (!['open', 'pending', 'sent', 'dead'].includes(status)) {
      throw new BadRequestException('status must be open, pending, sent or dead');
    }
    return { ok: true, messages: await this.outbox.list(status as 'open' | 'pending' | 'sent' | 'dead') };
  }

  @Roles('admin')
  @Post('outbox/:id/retry')
  async retry(@Param('id', ParseIntPipe) id: number, @Req() req: AuthedRequest) {
    if (!(await this.outbox.retry(id, req.authUser?.person.id ?? null))) {
      throw new NotFoundException('message not found or already sent');
    }
    return { ok: true };
  }

  /** Recent inbound webhooks (GitLab), including duplicates that were skipped. */
  @Roles('admin')
  @Get('webhooks')
  async webhooks() {
    const rows = await this.db.query<{
      id: string; source: string; delivery_id: string; event: string | null; status: string;
      error: string | null; received_at: Date; processed_at: Date | null;
    }>(`SELECT * FROM webhook_deliveries ORDER BY id DESC LIMIT 200`);
    return {
      ok: true,
      deliveries: rows.map((r) => ({
        id: Number(r.id),
        source: r.source,
        deliveryId: r.delivery_id,
        event: r.event,
        status: r.status,
        error: r.error,
        receivedAt: new Date(r.received_at).toISOString(),
        processedAt: r.processed_at ? new Date(r.processed_at).toISOString() : null,
      })),
    };
  }
}
