/** Which copy of the system this is (APP_ENV) and which release it runs (APP_VERSION). */
export interface DeploymentInfo {
  env: string;
  /** Only sent to signed-in users. */
  version?: string;
}

export interface EnvironmentBadge {
  label: string;
  hint: string;
}

const REAL_SYSTEM = new Set(['', 'prd', 'prod', 'production']);

/** The label shown on every screen of a copy that is not the real system, so nobody mixes them up. */
export function environmentBadge(env: string | null | undefined): EnvironmentBadge | null {
  const name = (env ?? '').trim();
  if (REAL_SYSTEM.has(name.toLowerCase())) return null;
  return { label: name.toUpperCase(), hint: 'ระบบทดสอบ ไม่ใช่ระบบจริง สิ่งที่แก้ที่นี่ไม่ไปถึงระบบจริง' };
}
