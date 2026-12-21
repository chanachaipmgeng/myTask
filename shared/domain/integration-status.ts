/**
 * สถานะการเชื่อมต่อระบบภายนอก (myProject / GitLab / Teams) — นิยามเดียวให้ทุกหน้าใช้ตรงกัน
 *
 * `configured` ต้องหมายถึง「ระบบมีข้อมูลพอจะเรียกปลายทางได้จริง」(URL + secret ที่อ่านได้)
 * ไม่ใช่แค่「มีแถวบันทึกอยู่」— หน้าเชื่อมต่อเคยบอกว่าเชื่อมต่อแล้วขณะที่หน้าอื่นบอกว่ายังไม่ได้ตั้งค่า
 */

export interface ConnectionCredentialFacts {
  /** URL ปลายทางที่ใช้จริง (env หรือที่บันทึกไว้) */
  url: string;
  /** secret จาก env (ว่าง = ไม่มี) */
  envSecret: string;
  /** secret ที่บันทึกไว้และถอดรหัสได้ (ว่าง = ไม่มีหรืออ่านไม่ได้) */
  savedSecret: string;
  /** มี secret บันทึกไว้ในฐานข้อมูลหรือไม่ (ยังไม่ดูว่าอ่านได้ไหม) */
  hasSavedSecret: boolean;
}

export interface ConnectionCredentialStatus {
  /** มี URL และ secret ที่อ่านได้ */
  configured: boolean;
  /** มี secret ที่ใช้ได้ */
  hasSecret: boolean;
  /** บันทึก secret ไว้แต่ถอดรหัสไม่ได้ และไม่มี env สำรอง — ต้องกรอกใหม่ */
  secretUnreadable: boolean;
}

export function connectionCredentialStatus(facts: ConnectionCredentialFacts): ConnectionCredentialStatus {
  const hasSecret = Boolean(facts.envSecret.trim() || facts.savedSecret.trim());
  return {
    configured: Boolean(facts.url.trim()) && hasSecret,
    hasSecret,
    secretUnreadable: facts.hasSavedSecret && !hasSecret,
  };
}

export type IntegrationHealth = 'not-configured' | 'off' | 'untested' | 'ok' | 'failed' | 'syncing';

export interface IntegrationRunLike {
  status: string;
  started_at?: string | Date | null;
  finished_at?: string | Date | null;
}

export interface IntegrationStatusInput {
  configured: boolean;
  enabled: boolean;
  /** รอบล่าสุดอยู่ลำดับแรก */
  lastRuns?: readonly IntegrationRunLike[] | null;
}

/**
 * ลำดับตัดสิน: ยังไม่ตั้งค่า → ปิดใช้งาน → ผลรอบล่าสุด (สำเร็จ/ไม่สำเร็จ) → ตั้งค่าแล้วแต่ยังไม่เคยใช้
 * 「เชื่อมต่อได้」ใช้ได้เฉพาะเมื่อมีรอบล่าสุดที่สำเร็จจริง ไม่ใช่แค่เปิดสวิตช์
 */
export function integrationHealth(input: IntegrationStatusInput): IntegrationHealth {
  if (!input.configured) {
    return 'not-configured';
  }
  if (!input.enabled) {
    return 'off';
  }
  const last = input.lastRuns?.[0];
  if (!last) {
    return 'untested';
  }
  if (last.status === 'running') {
    return 'syncing';
  }
  return last.status === 'success' ? 'ok' : 'failed';
}

/** วันที่ของรอบล่าสุดแบบ dd/MM/yyyy (เวลาไทย) — ว่างเมื่อไม่มีรอบ */
export function integrationLastRunDay(lastRuns?: readonly IntegrationRunLike[] | null): string {
  const last = lastRuns?.[0];
  const raw = last?.finished_at ?? last?.started_at;
  if (!raw) {
    return '';
  }
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const bangkok = new Date(date.getTime() + 7 * 3_600_000);
  const dd = String(bangkok.getUTCDate()).padStart(2, '0');
  const mm = String(bangkok.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${bangkok.getUTCFullYear()}`;
}

/** ข้อความสถานะสั้นสำหรับป้าย — `action` คือสิ่งที่การเชื่อมต่อนี้ทำ (ซิงก์ / ส่งแจ้งเตือน) */
export function integrationHealthLabel(
  health: IntegrationHealth,
  options: { action?: 'ซิงก์' | 'ส่ง'; lastRunDay?: string } = {},
): string {
  const action = options.action ?? 'ซิงก์';
  switch (health) {
    case 'not-configured':
      return 'ยังไม่ได้ตั้งค่า';
    case 'off':
      return 'ปิดใช้งาน';
    case 'untested':
      return `ตั้งค่าแล้ว · ยังไม่เคย${action}`;
    case 'syncing':
      return `กำลัง${action}`;
    case 'failed':
      return `${action}ล่าสุดไม่สำเร็จ`;
    case 'ok':
      return options.lastRunDay ? `เชื่อมต่อได้ · ${action}ล่าสุด ${options.lastRunDay}` : 'เชื่อมต่อได้';
  }
}

/** สรุปสถานะที่ทุกสิทธิ์อ่านได้ (ไม่มี URL หรือ secret) */
export interface IntegrationStatusSummary {
  openproject: { configured: boolean; enabled: boolean; writeback: boolean };
  gitlab: { configured: boolean; enabled: boolean };
  teams: { configured: boolean; enabled: boolean };
}

/**
 * สร้างใบงานบน myProject ได้แค่ไหน
 * - `ready` สร้างได้จริง
 * - `validate-only` เชื่อมต่อได้แต่การเขียนกลับปิดอยู่ — ตรวจฟอร์มได้ ยังบันทึกไม่ได้
 * - `not-connected` ยังไม่ได้เชื่อมต่อ — เปิดฟอร์มไปก็โหลดไม่ได้
 * - `unknown` ยังไม่รู้สถานะ (ออฟไลน์/กำลังโหลด) — ไม่ปิดกั้นผู้ใช้
 */
export type OpCreateAvailability = 'ready' | 'validate-only' | 'not-connected' | 'unknown';

export function opCreateAvailability(
  status: IntegrationStatusSummary['openproject'] | null | undefined,
): OpCreateAvailability {
  if (!status) {
    return 'unknown';
  }
  if (!status.configured || !status.enabled) {
    return 'not-connected';
  }
  return status.writeback ? 'ready' : 'validate-only';
}

/**
 * การเชื่อมต่อใช้งานได้หรือไม่สำหรับปุ่ม/แท็บที่ต้องพึ่งระบบปลายทาง
 * `null` = ยังไม่รู้ (ยังโหลดไม่เสร็จ / ออฟไลน์) — อย่าซ่อนอะไรจากผู้ใช้ในสถานะนี้
 */
export function integrationUsable(
  status: { configured: boolean; enabled: boolean } | null | undefined,
): boolean | null {
  return status ? status.configured && status.enabled : null;
}

/** เหตุผลที่สร้างใบงานไม่ได้ + สิ่งที่ผู้ใช้ต้องทำต่อ (ว่าง = สร้างได้) */
export function opCreateBlockedReason(availability: OpCreateAvailability, isAdmin: boolean): string {
  switch (availability) {
    case 'not-connected':
      return isAdmin
        ? 'ยังไม่ได้เชื่อมต่อ myProject จึงสร้างใบงานไม่ได้ — ตั้งค่าที่เมนู「เชื่อมต่อ & ซิงก์」'
        : 'ยังไม่ได้เชื่อมต่อ myProject จึงสร้างใบงานไม่ได้ — แจ้งผู้ดูแลระบบให้ตั้งค่าการเชื่อมต่อ';
    case 'validate-only':
      return isAdmin
        ? 'การเขียนกลับ myProject ปิดอยู่ — ตรวจฟอร์มได้ แต่ยังสร้างใบงานจริงไม่ได้ (เปิดได้ที่การตั้งค่าเซิร์ฟเวอร์)'
        : 'การเขียนกลับ myProject ปิดอยู่ — ตรวจฟอร์มได้ แต่ยังสร้างใบงานจริงไม่ได้ แจ้งผู้ดูแลระบบหากต้องการเปิด';
    default:
      return '';
  }
}
