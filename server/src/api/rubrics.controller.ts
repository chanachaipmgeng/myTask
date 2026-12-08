import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query, Req } from '@nestjs/common';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { getRubric, listRubrics, updateRubric } from '../data/rubrics.repo';
import { getSettings } from '../data/settings.repo';
import { Db } from '../db/db.service';
import { RubricDefinition, TicketScoringParams } from '../../../shared/domain/rubrics';
import { validateTicketScoringParams } from '../../../shared/domain/scoring';
import {
  INDEX_WEIGHTS_SOURCE_LABEL,
  isReadOnlyRubric,
  withLiveIndexParams,
} from '../../../shared/domain/index-rubric';
import { RubricApprovalService, RubricChangeStatus } from '../scoring/rubric-approval.service';

type RubricBody = Partial<RubricDefinition> & { reason?: string; effectiveFrom?: string | null };

/** น้ำหนักคะแนนใบงาน (TICKET_SCORE) ต้องรวมได้ 100 — กันคะแนนเต็มเพี้ยนจาก 100 */
function assertValidParams(rubricId: string, patch: Partial<RubricDefinition>): void {
  const isTicketScore = patch.category === 'TICKET_SCORE' || rubricId === 'RUB-TICK-STD';
  if (!isTicketScore || patch.params === undefined) {
    return;
  }
  const error = validateTicketScoringParams(patch.params as Partial<TicketScoringParams>);
  if (error) {
    throw new BadRequestException(error);
  }
}

/** P22-2: เกณฑ์ดัชนีรายคน (PERSON_INDEX) อ่านอย่างเดียว — น้ำหนักจริงแก้ที่โควตา & น้ำหนัก */
export function assertRubricEditable(rubricId: string, category: string | null | undefined): void {
  if (isReadOnlyRubric({ rubric_id: rubricId, category })) {
    throw new BadRequestException(
      `เกณฑ์ดัชนีรายคนแก้จากหน้านี้ไม่ได้ — น้ำหนักที่ใช้คิดคะแนนจริงอยู่ที่「${INDEX_WEIGHTS_SOURCE_LABEL}」`,
    );
  }
}

@Controller('api/rubrics')
export class RubricsController {
  constructor(
    private readonly db: Db,
    private readonly approval: RubricApprovalService,
  ) {}

  @Get()
  async getRubrics() {
    const [rubrics, settings] = await Promise.all([listRubrics(this.db), getSettings(this.db)]);
    // RUB-IDX-RD shows the weights scoring really uses, not a stale copy
    return { rubrics: withLiveIndexParams(rubrics, settings.trackWeights), approvalRequired: this.approval.approvalRequired };
  }

  @Post()
  @Roles('admin')
  async createRubric(@Body() body: RubricBody & { rubric_id: string }, @Req() req: AuthedRequest) {
    const userId = req.authUser?.person.id ?? null;
    const rubricId = body.rubric_id?.trim();
    if (!rubricId) {
      return { ok: false, error: 'Rubric ID is required' };
    }
    const { reason, effectiveFrom, ...patch } = body;
    assertRubricEditable(rubricId, patch.category);
    assertValidParams(rubricId, patch);
    if (this.approval.approvalRequired) {
      const request = await this.approval.propose({
        kind: 'create',
        rubricId,
        patch,
        reason,
        effectiveFrom,
        actorId: userId!,
      });
      return { ok: true, pending: true, request };
    }
    const created = await updateRubric(this.db, rubricId, patch, userId);
    await this.db.audit(userId, 'rubric.create', rubricId, {
      title: created?.title,
      params: created?.params,
    });
    return { ok: true, pending: false, rubric: created };
  }

  @Put(':id')
  @Roles('admin')
  async saveRubric(@Param('id') rubricId: string, @Body() body: RubricBody, @Req() req: AuthedRequest) {
    const userId = req.authUser?.person.id ?? null;
    const { reason, effectiveFrom, ...patch } = body;
    const existing = await getRubric(this.db, rubricId);
    assertRubricEditable(rubricId, patch.category ?? existing?.category);
    assertValidParams(rubricId, patch);
    if (this.approval.approvalRequired) {
      const request = await this.approval.propose({
        kind: 'update',
        rubricId,
        patch,
        reason,
        effectiveFrom,
        actorId: userId!,
      });
      return { ok: true, pending: true, request };
    }
    const updated = await updateRubric(this.db, rubricId, patch, userId);
    if (!updated) {
      return { ok: false, error: 'Rubric not found' };
    }
    await this.db.audit(userId, 'rubric.update', rubricId, {
      title: updated.title,
      params: updated.params,
    });
    return { ok: true, pending: false, rubric: updated };
  }

  // ----- Maker-checker (Enterprise P2 #15) -----

  @Get('changes')
  @Roles('admin')
  async listChanges(@Query('status') status?: string) {
    const allowed = ['pending', 'approved', 'applied', 'rejected', 'cancelled', 'open'];
    if (status && !allowed.includes(status)) {
      throw new BadRequestException(`status must be one of ${allowed.join(', ')}`);
    }
    return {
      ok: true,
      approvalRequired: this.approval.approvalRequired,
      changes: await this.approval.list(status as RubricChangeStatus | 'open' | undefined),
    };
  }

  @Post('changes/:id/approve')
  @Roles('admin')
  async approve(@Param('id', ParseIntPipe) id: number, @Body() body: { note?: string }, @Req() req: AuthedRequest) {
    return { ok: true, request: await this.approval.approve(id, req.authUser!.person.id, body?.note) };
  }

  @Post('changes/:id/reject')
  @Roles('admin')
  async reject(@Param('id', ParseIntPipe) id: number, @Body() body: { note?: string }, @Req() req: AuthedRequest) {
    return { ok: true, request: await this.approval.reject(id, req.authUser!.person.id, body?.note) };
  }

  @Post('changes/:id/cancel')
  @Roles('admin')
  async cancel(@Param('id', ParseIntPipe) id: number, @Req() req: AuthedRequest) {
    return { ok: true, request: await this.approval.cancel(id, req.authUser!.person.id) };
  }
}
