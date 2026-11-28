import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { RBAC_MODULES, RbacRolePermission } from '../../../shared/domain/rbac';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { getRbacMatrix, saveRbacMatrix } from '../data/rbac.repo';
import { Db } from '../db/db.service';

@Controller('api/rbac')
export class RbacController {
  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
  ) {}

  @Get('matrix')
  async getMatrix() {
    const matrix = await getRbacMatrix(this.db);
    return {
      matrix,
      modules: RBAC_MODULES,
    };
  }

  @Put('matrix')
  @Roles('admin')
  async updateMatrix(
    @Body() body: { matrix: RbacRolePermission[] },
    @Req() req: AuthedRequest,
  ) {
    const actorId = req.authUser?.person.id ?? null;
    const items = Array.isArray(body.matrix) ? body.matrix : [];
    await saveRbacMatrix(this.db, items, actorId);
    this.scope.invalidateCache();
    await this.db.audit(actorId, 'rbac.matrix_update', 'rbac_role_permissions', {
      count: items.length,
    });
    const updated = await getRbacMatrix(this.db);
    return {
      ok: true,
      matrix: updated,
    };
  }
}
