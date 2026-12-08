import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
loadEnvFile(join(root, '.env'));

// A git worktree (e.g. .claude/worktrees/*) has no .env of its own because .env is
// gitignored; fall back to the main checkout's .env so worktree builds keep the key.
if (!process.env.SYNCFUSION_LICENSE) {
  const mainEnv = mainCheckoutEnvPath();
  if (mainEnv) {
    loadEnvFile(mainEnv);
  }
}

const key = (process.env.SYNCFUSION_LICENSE ?? '').trim();
const contents = `// Generated from the environment by scripts/write-license.mjs. Do not commit.
export const syncfusionLicenseKey = ${JSON.stringify(key)};
`;

writeFileSync(join(root, 'src/app/core/syncfusion-license.generated.ts'), contents);

if (key.length === 0) {
  console.warn(
    '\n[write-license] WARNING: SYNCFUSION_LICENSE is empty — the build will show the Syncfusion trial banner.\n' +
      '  Set it in .env (main checkout) or the environment / docker build arg.\n',
  );
}

function mainCheckoutEnvPath() {
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const candidate = join(dirname(commonDir), '.env');
    return resolve(candidate) !== resolve(root, '.env') && existsSync(candidate) ? candidate : null;
  } catch {
    // No git (e.g. inside the Docker build, where .git is excluded).
    return null;
  }
}

function loadEnvFile(path) {
  if (!existsSync(path)) {
    return;
  }
  const text = readFileSync(path, 'utf8');
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const separator = trimmed.indexOf('=');
    if (separator === -1) {
      continue;
    }
    const name = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined || process.env[name] === '') {
      process.env[name] = value;
    }
  }
}
