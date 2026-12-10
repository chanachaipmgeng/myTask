import { decryptSecret, encryptSecret } from '../common/crypto';
import { Queryable } from './db.service';

export interface RotationResult {
  rotated: string[];
  alreadyCurrent: string[];
  failed: { id: string; error: string }[];
}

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

/** Same for the HR data source tokens of /admin/data-integration. */
export async function rotateDataSourceSecrets(
  tx: Queryable,
  key: string,
  prevKeys: readonly string[],
): Promise<RotationResult> {
  return rotateTableSecrets(tx, 'data_sources', key, prevKeys);
}

async function rotateTableSecrets(
  tx: Queryable,
  table: 'connections' | 'data_sources',
  key: string,
  prevKeys: readonly string[],
): Promise<RotationResult> {
  const rows = await tx.query<{ id: string; token_enc: string }>(
    `SELECT id, token_enc FROM ${table} WHERE token_enc IS NOT NULL AND token_enc <> '' ORDER BY id FOR UPDATE`,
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
      await tx.query(`UPDATE ${table} SET token_enc = $2, updated_at = now() WHERE id = $1`, [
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
