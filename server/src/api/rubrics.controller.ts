import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { listRubrics, updateRubric } from '../data/rubrics.repo';
import { Db } from '../db/db.service';
import { RubricDefinition } from '../../../shared/domain/rubrics';

@Controller('api/rubrics')
export class RubricsController {
  constructor(private readonly db: Db) {}

  @Get()
  async getRubrics() {
    const rubrics = await listRubrics(this.db);
    return { rubrics };
  }

  @Post()
  @Roles('admin')
  async createRubric(
    @Body() body: Partial<RubricDefinition> & { rubric_id: string },
    @Req() req: AuthedRequest,
  ) {
    const userId = req.authUser?.person.id ?? null;
    const rubricId = body.rubric_id?.trim();
    if (!rubricId) {
      return { ok: false, error: 'Rubric ID is required' };
    }
    const created = await updateRubric(this.db, rubricId, body, userId);
    await this.db.audit(userId, 'rubric.create', rubricId, {
      title: created?.title,
      params: created?.params,
    });
    return { ok: true, rubric: created };
  }

  @Put(':id')
  @Roles('admin')
  async saveRubric(
    @Param('id') rubricId: string,
    @Body() body: Partial<RubricDefinition>,
    @Req() req: AuthedRequest,
  ) {
    const userId = req.authUser?.person.id ?? null;
    const updated = await updateRubric(this.db, rubricId, body, userId);
    if (!updated) {
      return { ok: false, error: 'Rubric not found' };
    }
    await this.db.audit(userId, 'rubric.update', rubricId, {
      title: updated.title,
      params: updated.params,
    });
    return { ok: true, rubric: updated };
  }
}
