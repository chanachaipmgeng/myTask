import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { environmentBadge } from '../../../shared/domain/deployment';
import { BootstrapController } from '../../src/api/bootstrap.controller';
import { readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';

describe('deployment label', () => {
  it('marks every copy that is not the real system', () => {
    assert.equal(environmentBadge('uat')?.label, 'UAT');
    assert.equal(environmentBadge(' Dev ')?.label, 'DEV');
  });

  it('shows nothing on the real system or when the label is not set', () => {
    for (const env of ['prd', 'PRD', 'prod', 'production', '', undefined, null]) {
      assert.equal(environmentBadge(env), null, String(env));
    }
  });

  it('tells the login page which copy it is, but not the release', async () => {
    const config = readConfig({ APP_ENV: 'uat', APP_VERSION: '3.2.0' });
    const body = await new BootstrapController({} as Db, config).bootstrap({} as never);
    assert.deepEqual((body as { deployment?: unknown }).deployment, { env: 'uat' });
  });
});
