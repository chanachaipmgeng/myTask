import { AccessRole } from './models';

export type RbacAction =
  | 'canView'
  | 'canCreate'
  | 'canEdit'
  | 'canDelete'
  | 'canApprove'
  | 'canSync'
  | 'canExport';

export interface RbacRolePermission {
  role: AccessRole;
  moduleKey: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canSync: boolean;
  canExport: boolean;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface RbacModuleDef {
  key: string;
  name: string;
  category: string;
  description: string;
}

export const RBAC_MODULES: readonly RbacModuleDef[] = [
  {
    key: 'dashboard',
    name: 'ภาพรวมงาน (Me & Cockpit)',
    category: 'พื้นที่ทำงาน',
    description: 'ดูสรุปงานรายคน ภาพรวมทั้งองค์กร และเรดาร์ 6 สายงาน',
  },
  {
    key: 'work_tickets',
    name: 'ใบงาน & บอร์ด (Kanban / Gantt / Queue)',
    category: 'พื้นที่ทำงาน',
    description: 'จัดการใบงาน ลากบอร์ด วางแผนไทม์ไลน์ และจ่ายงานด้วย AI',
  },
  {
    key: 'team_insights',
    name: 'คน & ปฏิทิน (Team / Leaves / Time)',
    category: 'พื้นที่ทำงาน',
    description: 'แดชบอร์ดทีม ตารางวันลา และเปรียบเทียบเวลา 3 ทาง',
  },
  {
    key: 'quality_qa',
    name: 'ตรวจคุณภาพ QA & ขอทบทวนคะแนน',
    category: 'คุณภาพงาน',
    description: 'DoD Inspection ตรวจรับงาน QA และพิจารณาคำขอทบทวนคะแนน',
  },
  {
    key: 'git_mr',
    name: 'Git, MR & Commits',
    category: 'โค้ด & คุณภาพ',
    description: 'ซิงก์ Merge Request ตรวจ Unmatched Branches และลิงก์ใบงาน',
  },
  {
    key: 'kpi_score',
    name: 'คะแนน & วิเคราะห์ (Scorecard)',
    category: 'ผลงาน & คะแนน',
    description: 'ตารางคะแนน 6 มิติ และโมเดลวิเคราะห์เชิงลึกรายบุคคล',
  },
  {
    key: 'org_people',
    name: 'พนักงาน & สายบังคับบัญชา',
    category: 'องค์กร & โครงสร้าง',
    description: 'จัดการข้อมูลพนักงาน กำหนดหัวหน้าสายงาน (Manager) และบทบาท',
  },
  {
    key: 'org_projects',
    name: 'โปรเจกต์ & Repo Mapping',
    category: 'องค์กร & โครงสร้าง',
    description: 'แคตตาล็อกโปรเจกต์ myProject และผูกกับ Git Repositories',
  },
  {
    key: 'rubric_scoring',
    name: 'เกณฑ์ประเมิน Rubric',
    category: 'ตั้งค่าระบบ',
    description: 'กำหนดคะแนน On-time, DoD, Review, Capacity ตามสายงาน',
  },
  {
    key: 'integrations',
    name: 'การเชื่อมต่อภายนอก & Auto-SLA',
    category: 'ตั้งค่าระบบ',
    description: 'ตั้งค่า OpenProject, GitLab, MS Teams และกฎ Auto-SLA',
  },
  {
    key: 'snapshot_kpi',
    name: 'บันทึก Snapshot KPI',
    category: 'ตั้งค่าระบบ',
    description: 'ตรวจสอบความพร้อม 4 Gates และบันทึกล็อกคะแนนรอบประเมิน',
  },
  {
    key: 'rbac_security',
    name: 'จัดการสิทธิ์ RBAC 5 ระดับ',
    category: 'ความปลอดภัย',
    description: 'ปรับแต่งสิทธิ์ เมทริกซ์ 5 บทบาท × 13 โมดูล × 7 การกระทำ',
  },
  {
    key: 'system_audit',
    name: 'Audit Logs & ตรวจสอบระบบ',
    category: 'ความปลอดภัย',
    description: 'ประวัติการแก้ไขสิทธิ์ การทำงานระบบ และ System Health',
  },
];

export const ALL_ROLES: readonly AccessRole[] = ['admin', 'executive', 'manager', 'lead', 'member'];

/**
 * Whether `role` may use something whose role list was written for admin / lead / member.
 * - The role is listed: yes.
 * - manager: anything a lead may do (manager sits above lead).
 * - executive: may read (open pages, GET) anything a lead or member may read, but not write.
 * Lists that name manager or executive themselves keep working as written.
 */
export function roleSatisfies(
  allowed: readonly AccessRole[] | null | undefined,
  role: AccessRole,
  intent: 'read' | 'write' = 'read',
): boolean {
  if (!allowed || allowed.length === 0) return true;
  if (allowed.includes(role)) return true;
  if (role === 'manager') return allowed.includes('lead');
  if (role === 'executive') return intent === 'read' && (allowed.includes('lead') || allowed.includes('member'));
  return false;
}

/**
 * A manager may edit a person only in their own line: the person reports to them
 * (managerId) or sits in a team they lead. Used by the server and the person page.
 */
export function managerCanEditPerson(
  managerId: string,
  person: { id: string; managerId?: string | null; teamId?: string | null },
  teams: readonly { id: string; leadId?: string | null }[],
): boolean {
  if (!managerId || person.id === managerId) return false;
  if (person.managerId === managerId) return true;
  return !!person.teamId && teams.some((team) => team.id === person.teamId && team.leadId === managerId);
}

export const ROLE_LABELS: Record<AccessRole, { label: string; badgeTone: string; description: string }> = {
  admin: {
    label: 'Admin (ผู้ดูแลระบบสูงสุด)',
    badgeTone: 'danger',
    description: 'สิทธิ์สูงสุดทุกโมดูล จัดการ RBAC, ตั้งค่าระบบ และเชื่อมต่อ',
  },
  executive: {
    label: 'Executive (ผู้บริหาร)',
    badgeTone: 'violet',
    description: 'มุมมองนกมอง (Bird-eye view) ดูและ Export ได้ทั้งองค์กร แก้ไขไม่ได้',
  },
  manager: {
    label: 'Manager (ผู้จัดการฝ่าย)',
    badgeTone: 'info',
    description: 'ดูแลสายบังคับบัญชาตนเอง (Senior + Member) อนุมัติ จ่ายงาน ซิงก์ และ Export',
  },
  lead: {
    label: 'Lead / Senior (หัวหน้าทีม)',
    badgeTone: 'teal',
    description: 'ดูแลทีมและลูกทีมสายตรง จ่ายงาน ตรวจ DoD ปรับแผน และย้ายบอร์ด',
  },
  member: {
    label: 'Member (พนักงานทั่วไป)',
    badgeTone: 'secondary',
    description: 'ทำงานในความรับผิดชอบตนเอง บันทึกความคืบหน้า และทำงานร่วมในทีม',
  },
};

export const DEFAULT_RBAC_MATRIX: readonly RbacRolePermission[] = [
  // Admin
  { role: 'admin', moduleKey: 'dashboard', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'work_tickets', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'team_insights', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'quality_qa', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'git_mr', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'kpi_score', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'org_people', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'org_projects', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'rubric_scoring', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'integrations', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'snapshot_kpi', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'rbac_security', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },
  { role: 'admin', moduleKey: 'system_audit', canView: true, canCreate: true, canEdit: true, canDelete: true, canApprove: true, canSync: true, canExport: true },

  // Executive
  { role: 'executive', moduleKey: 'dashboard', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'work_tickets', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'team_insights', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'quality_qa', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'git_mr', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'kpi_score', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'org_people', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'org_projects', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'rubric_scoring', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'executive', moduleKey: 'integrations', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'executive', moduleKey: 'snapshot_kpi', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'executive', moduleKey: 'rbac_security', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'executive', moduleKey: 'system_audit', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },

  // Manager
  { role: 'manager', moduleKey: 'dashboard', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'manager', moduleKey: 'work_tickets', canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true, canSync: true, canExport: true },
  { role: 'manager', moduleKey: 'team_insights', canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true, canSync: false, canExport: true },
  { role: 'manager', moduleKey: 'quality_qa', canView: true, canCreate: false, canEdit: true, canDelete: false, canApprove: true, canSync: false, canExport: true },
  { role: 'manager', moduleKey: 'git_mr', canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false, canSync: true, canExport: true },
  { role: 'manager', moduleKey: 'kpi_score', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: true, canSync: false, canExport: true },
  { role: 'manager', moduleKey: 'org_people', canView: true, canCreate: false, canEdit: true, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'manager', moduleKey: 'org_projects', canView: true, canCreate: false, canEdit: true, canDelete: false, canApprove: false, canSync: true, canExport: true },
  { role: 'manager', moduleKey: 'rubric_scoring', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'manager', moduleKey: 'integrations', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'manager', moduleKey: 'snapshot_kpi', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'manager', moduleKey: 'rbac_security', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'manager', moduleKey: 'system_audit', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },

  // Lead
  { role: 'lead', moduleKey: 'dashboard', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: true },
  { role: 'lead', moduleKey: 'work_tickets', canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: true, canSync: true, canExport: true },
  { role: 'lead', moduleKey: 'team_insights', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: true, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'quality_qa', canView: true, canCreate: false, canEdit: true, canDelete: false, canApprove: true, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'git_mr', canView: true, canCreate: true, canEdit: false, canDelete: false, canApprove: false, canSync: true, canExport: false },
  { role: 'lead', moduleKey: 'kpi_score', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'org_people', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'org_projects', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'rubric_scoring', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'integrations', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'snapshot_kpi', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'rbac_security', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'lead', moduleKey: 'system_audit', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },

  // Member
  { role: 'member', moduleKey: 'dashboard', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'work_tickets', canView: true, canCreate: true, canEdit: true, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'team_insights', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'quality_qa', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'git_mr', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'kpi_score', canView: true, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'org_people', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'org_projects', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'rubric_scoring', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'integrations', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'snapshot_kpi', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'rbac_security', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
  { role: 'member', moduleKey: 'system_audit', canView: false, canCreate: false, canEdit: false, canDelete: false, canApprove: false, canSync: false, canExport: false },
];

export function hasPermission(
  matrix: readonly RbacRolePermission[] | null | undefined,
  role: AccessRole,
  moduleKey: string,
  action: RbacAction,
): boolean {
  if (role === 'admin') return true;
  const list = matrix && matrix.length > 0 ? matrix : DEFAULT_RBAC_MATRIX;
  const entry = list.find((item) => item.role === role && item.moduleKey === moduleKey);
  if (!entry) return false;
  return Boolean(entry[action]);
}
