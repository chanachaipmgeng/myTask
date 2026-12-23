import { decryptSecret, encryptSecret } from '../common/crypto';
import { Queryable } from './db.service';

export interface RotationResult {
  rotated: string[];
  alreadyCurrent: string[];
  failed: { id: string; error: string }[];
}

/** Every column encrypted with TOKEN_ENC_KEY. Add new ones here or a rotation leaves them unreadable. */
const SECRET_COLUMNS = {
  connections: { column: 'token_enc', touch: ', updated_at = now()' },
  data_sources: { column: 'token_enc', touch: ', updated_at = now()' },
  teams: { column: 'teams_webhook_enc', touch: '' },
} as const;

/**
 * Re-encrypts every stored integration secret (connections.token_enc) with the current
 * TOKEN_ENC_KEY. Old keys go in TOKEN_ENC_KEY_PREV while rotating; once this reports no
 * failures they can be removed. Runs in one transaction: all rows rotate or none do.
 * Enterprise P2 #14.
 */
export async function rotateConnectionSecrets(
  tx: Queryable,
  key: string,
  prevKeys: readonly string[],
): Promise<RotationResult> {
  return rotateTableSecrets(tx, 'connections', key, prevKeys);
}

/**
 * Every table in SECRET_COLUMNS: connections, HR data source tokens (/admin/data-integration) and
 * the per-team Teams webhooks (/teams). Ids outside `connections` are prefixed with their table.
 */
export async function rotateAllSecrets(
  tx: Queryable,
  key: string,
  prevKeys: readonly string[],
): Promise<RotationResult> {
  const total: RotationResult = { rotated: [], alreadyCurrent: [], failed: [] };
  for (const table of Object.keys(SECRET_COLUMNS) as (keyof typeof SECRET_COLUMNS)[]) {
    const result = await rotateTableSecrets(tx, table, key, prevKeys);
    const label = (id: string): string => (table === 'connections' ? id : `${table}:${id}`);
    total.rotated.push(...result.rotated.map(label));
    total.alreadyCurrent.push(...result.alreadyCurrent.map(label));
  }
  return total;
}

async function rotateTableSecrets(
  tx: Queryable,
  table: keyof typeof SECRET_COLUMNS,
  key: string,
  prevKeys: readonly string[],
): Promise<RotationResult> {
  const { column, touch } = SECRET_COLUMNS[table];
  const rows = await tx.query<{ id: string; token_enc: string }>(
    `SELECT id, ${column} AS token_enc FROM ${table} WHERE ${column} IS NOT NULL AND ${column} <> '' ORDER BY id FOR UPDATE`,
  );
  const result: RotationResult = { rotated: [], alreadyCurrent: [], failed: [] };
  for (const row of rows) {
    // Already readable with the current key alone: nothing to do.
    try {
      decryptSecret(row.token_enc, key);
      result.alreadyCurrent.push(row.id);
      continue;
    } catch {
      // fall through to the previous keys
    }
    try {
      const plain = decryptSecret(row.token_enc, key, prevKeys);
      await tx.query(`UPDATE ${table} SET ${column} = $2${touch} WHERE id = $1`, [
        row.id,
        encryptSecret(plain, key),
      ]);
      result.rotated.push(row.id);
    } catch (error) {
      result.failed.push({ id: row.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (result.failed.length > 0) {
    throw Object.assign(new Error(`could not decrypt: ${result.failed.map((f) => f.id).join(', ')}`), { result });
  }
  return result;
}
