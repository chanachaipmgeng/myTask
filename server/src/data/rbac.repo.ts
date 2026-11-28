import { AccessRole } from '../../../shared/domain/models';
import { DEFAULT_RBAC_MATRIX, RbacRolePermission } from '../../../shared/domain/rbac';
import { Queryable } from '../db/db.service';

export interface RbacRolePermissionRow {
  role: string;
  module_key: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_sync: boolean;
  can_export: boolean;
  updated_at: Date | string;
  updated_by: string | null;
}

export function rbacPermissionFromRow(row: RbacRolePermissionRow): RbacRolePermission {
  return {
    role: row.role as AccessRole,
    moduleKey: row.module_key,
    canView: Boolean(row.can_view),
    canCreate: Boolean(row.can_create),
    canEdit: Boolean(row.can_edit),
    canDelete: Boolean(row.can_delete),
    canApprove: Boolean(row.can_approve),
    canSync: Boolean(row.can_sync),
    canExport: Boolean(row.can_export),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
    updatedBy: row.updated_by ?? null,
  };
}

export async function getRbacMatrix(db: Queryable): Promise<RbacRolePermission[]> {
  try {
    const rows = await db.query<RbacRolePermissionRow>(
      `SELECT * FROM rbac_role_permissions ORDER BY role, module_key`,
    );
    if (!rows.length) {
      return [...DEFAULT_RBAC_MATRIX];
    }
    return rows.map(rbacPermissionFromRow);
  } catch {
    // Fallback if table is not yet migrated in test context
    return [...DEFAULT_RBAC_MATRIX];
  }
}

export async function saveRbacMatrix(
  db: Queryable,
  items: RbacRolePermission[],
  actorId?: string | null,
): Promise<void> {
  for (const item of items) {
    await db.query(
      `INSERT INTO rbac_role_permissions (
         role, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_sync, can_export, updated_at, updated_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), $10)
       ON CONFLICT (role, module_key) DO UPDATE SET
         can_view = EXCLUDED.can_view,
         can_create = EXCLUDED.can_create,
         can_edit = EXCLUDED.can_edit,
         can_delete = EXCLUDED.can_delete,
         can_approve = EXCLUDED.can_approve,
         can_sync = EXCLUDED.can_sync,
         can_export = EXCLUDED.can_export,
         updated_at = NOW(),
         updated_by = EXCLUDED.updated_by`,
      [
        item.role,
        item.moduleKey,
        item.canView,
        item.canCreate,
        item.canEdit,
        item.canDelete,
        item.canApprove,
        item.canSync,
        item.canExport,
        actorId ?? null,
      ],
    );
  }
}
