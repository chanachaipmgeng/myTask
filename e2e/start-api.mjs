// Starts the built API for Playwright on a freshly reset test database.
// Requires TEST_DATABASE_URL whose database name contains "test" or "e2e".
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'server', 'package.json'));
const { Pool } = require('pg');

const url = (process.env.TEST_DATABASE_URL ?? '').trim();
if (!url) {
  console.error('TEST_DATABASE_URL is required');
  process.exit(1);
}
const dbName = new URL(url).pathname.replace(/^\//, '');
if (!/test|e2e/i.test(dbName)) {
  console.error(`refusing to reset database "${dbName}": its name must contain "test" or "e2e"`);
  process.exit(1);
}

const pool = new Pool({ connectionString: url });
await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
await pool.query('CREATE SCHEMA public');
await pool.end();

const port = process.env.E2E_API_PORT ?? '3198';
const webPort = process.env.E2E_WEB_PORT ?? '4310';
const child = spawn(process.execPath, [join(root, 'server/dist/server/src/main.js')], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: url,
    PORT: port,
    HOST: '127.0.0.1',
    APP_URL: `http://127.0.0.1:${webPort}`,
    AUTH_DEV_LOGIN: 'true',
    DISABLE_AUTO_SEED: 'false',
    OPENPROJECT_SYNC_CRON: '',
    OPENPROJECT_URL: '',
    GITLAB_URL: '',
    GEMINI_API_KEY: '',
    AI_CORE_API_KEY: '',
  },
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code) => process.exit(code ?? 0));
