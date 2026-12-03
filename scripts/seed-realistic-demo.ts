import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import {
  BugCause,
  Discipline,
  Level,
  Person,
  PocResult,
  Size,
  StoryPoint,
  Ticket,
  TicketType,
  Track,
  VarianceCode,
  WorkCategory,
  WorkflowStatus,
} from '../shared/domain/models';
import { buildPeriodSnapshots } from '../shared/domain/kpi-snapshot';
import {
  DEFAULT_TRACK_WEIGHTS,
  FOCUS_HOURS_PER_MD,
  scoreTicket,
  SIZE_STANDARD_MD,
  WEEKLY_QUOTA,
} from '../shared/domain/scoring';
import { migrateWithUrl } from '../server/src/db/migrate';

function addWorkingDays(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || deltaDays === 0) return isoDate;
  const step = deltaDays > 0 ? 1 : -1;
  let remaining = Math.abs(deltaDays);
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + step);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) remaining--;
  }
  return d.toISOString().slice(0, 10);
}

const require = createRequire(import.meta.url);
const { Pool } = require(resolve(process.cwd(), 'server/node_modules/pg'));

const DEMO_DATABASE_URL =
  process.env['DEMO_DATABASE_URL'] || 'postgres://manday:manday@localhost:5433/manday_demo';

function parseDbName(url: string): string {
  const parsed = new URL(url);
  return parsed.pathname.replace(/^\//, '');
}

const targetDbName = parseDbName(DEMO_DATABASE_URL);
if (targetDbName === 'manday' && process.env['ALLOW_OVERWRITE_PRIMARY'] !== 'true') {
  throw new Error(
    'SAFETY GUARD: Refusing to seed primary database "manday". Use manday_demo (DEMO_DATABASE_URL).',
  );
}

async function ensureDemoDatabaseExists(url: string): Promise<void> {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';

  const adminPool = new Pool({ connectionString: adminUrl.toString() });
  try {
    const existing = await adminPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (existing.rowCount === 0) {
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
      console.log(`✅ Created PostgreSQL database: ${dbName}`);
    } else {
      console.log(`ℹ️  Database "${dbName}" already exists`);
    }
  } finally {
    await adminPool.end();
  }
}

interface DemoPersonSeed {
  id: string;
  nickname: string;
  fullName: string;
  roleTitle: string;
  level: Level;
  track: Track;
  teamId: string;
  access: 'admin' | 'executive' | 'manager' | 'lead' | 'member';
  email: string;
  gitlabUsername: string;
  opUserId: number;
  department: string;
  unit: string;
  jobTitle: string;
  managerId: string | null;
}

const DEMO_DEPARTMENTS = [
  { id: 'dept-rnd', name: 'Product & R&D Engineering' },
  { id: 'dept-imp', name: 'Enterprise Implementation' },
  { id: 'dept-qi', name: 'Quality, UX & Cloud Infra' },
] as const;

const DEMO_TEAMS = [
  { id: 'team-rnd', departmentId: 'dept-rnd', name: 'R&D Platform', leadId: 'demo-chanachai' },
  { id: 'team-imp', departmentId: 'dept-imp', name: 'Implement HR Core', leadId: 'demo-paweena' },
  { id: 'team-qa', departmentId: 'dept-qi', name: 'QA & Automation', leadId: 'demo-siriporn' },
  { id: 'team-uxsup', departmentId: 'dept-qi', name: 'UX/BA & Infra Support', leadId: 'demo-nattapong' },
] as const;

const DEMO_PEOPLE: DemoPersonSeed[] = [
  // --- Leadership & Admin ---
  {
    id: 'demo-chanachai',
    nickname: 'ชนะชัย (Admin)',
    fullName: 'ชนะชัย โชคพิพัฒน์',
    roleTitle: 'Principal R&D Lead & System Admin',
    level: 'Senior',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'admin',
    email: 'chanachai.demo@myhr.co.th',
    gitlabUsername: 'chanachai.o',
    opUserId: 901,
    department: 'Product & R&D Engineering',
    unit: 'Core Platform',
    jobTitle: 'Principal Software Engineer',
    managerId: 'demo-arisa',
  },
  {
    id: 'demo-arisa',
    nickname: 'อริสา (Exec)',
    fullName: 'อริสา วัฒนากูล',
    roleTitle: 'VP of Engineering',
    level: 'Senior',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'executive',
    email: 'arisa.demo@myhr.co.th',
    gitlabUsername: 'arisa.w',
    opUserId: 902,
    department: 'Product & R&D Engineering',
    unit: 'Executive Office',
    jobTitle: 'VP of Engineering',
    managerId: null,
  },
  {
    id: 'demo-somchai',
    nickname: 'สมชาย (Mgr)',
    fullName: 'สมชาย กิจเจริญ',
    roleTitle: 'Delivery Manager',
    level: 'Senior',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'manager',
    email: 'somchai.demo@myhr.co.th',
    gitlabUsername: 'somchai.k',
    opUserId: 903,
    department: 'Enterprise Implementation',
    unit: 'Delivery Management',
    jobTitle: 'Delivery Manager',
    managerId: 'demo-arisa',
  },
  {
    id: 'demo-paweena',
    nickname: 'ปวีณา (Lead)',
    fullName: 'ปวีณา สุขสวัสดิ์',
    roleTitle: 'Implementation Team Lead',
    level: 'Senior',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'lead',
    email: 'paweena.demo@myhr.co.th',
    gitlabUsername: 'paweena.s',
    opUserId: 904,
    department: 'Enterprise Implementation',
    unit: 'Payroll & Time',
    jobTitle: 'Senior Tech Lead',
    managerId: 'demo-somchai',
  },
  {
    id: 'demo-siriporn',
    nickname: 'ศิริพร (QA Lead)',
    fullName: 'ศิริพร มณีรัตน์',
    roleTitle: 'QA & Automation Lead',
    level: 'Senior',
    track: 'QA',
    teamId: 'team-qa',
    access: 'lead',
    email: 'siriporn.demo@myhr.co.th',
    gitlabUsername: 'siriporn.m',
    opUserId: 905,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Quality Assurance',
    jobTitle: 'QA Lead',
    managerId: 'demo-arisa',
  },
  {
    id: 'demo-nattapong',
    nickname: 'ณัฐพงศ์ (UX Lead)',
    fullName: 'ณัฐพงศ์ ปรีชาชาญ',
    roleTitle: 'UX/BA & Infra Lead',
    level: 'Senior',
    track: 'UXBA',
    teamId: 'team-uxsup',
    access: 'lead',
    email: 'nattapong.demo@myhr.co.th',
    gitlabUsername: 'nattapong.p',
    opUserId: 906,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Design & Architecture',
    jobTitle: 'Lead Product Designer',
    managerId: 'demo-arisa',
  },

  // --- R&D Platform Members ---
  {
    id: 'demo-nakarin',
    nickname: 'นครินทร์ (แฟรงค์)',
    fullName: 'นครินทร์ พงษ์ไพโรจน์',
    roleTitle: 'Full-Stack R&D Engineer',
    level: 'Mid',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'member',
    email: 'nakarin.demo@myhr.co.th',
    gitlabUsername: 'nakarin.p',
    opUserId: 907,
    department: 'Product & R&D Engineering',
    unit: 'Core Platform',
    jobTitle: 'Software Engineer',
    managerId: 'demo-chanachai',
  },
  {
    id: 'demo-anunya',
    nickname: 'อนัญญา (แพรว)',
    fullName: 'อนัญญา รัตนวงศ์',
    roleTitle: 'AI & Backend Engineer',
    level: 'Mid',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'member',
    email: 'anunya.demo@myhr.co.th',
    gitlabUsername: 'anunya.r',
    opUserId: 908,
    department: 'Product & R&D Engineering',
    unit: 'AI & Data Lab',
    jobTitle: 'Backend Engineer',
    managerId: 'demo-chanachai',
  },
  {
    id: 'demo-kittipong',
    nickname: 'กิตติพงษ์ (ต้น)',
    fullName: 'กิตติพงษ์ แสงทอง',
    roleTitle: 'Frontend Engineer',
    level: 'Junior',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'member',
    email: 'kittipong.demo@myhr.co.th',
    gitlabUsername: 'kittipong.s',
    opUserId: 909,
    department: 'Product & R&D Engineering',
    unit: 'Core Platform',
    jobTitle: 'Junior Frontend Engineer',
    managerId: 'demo-chanachai',
  },
  {
    id: 'demo-thanawat',
    nickname: 'ธนวัฒน์ (บอส)',
    fullName: 'ธนวัฒน์ เลิศวิไล',
    roleTitle: 'R&D Engineer (Onboarding)',
    level: 'FirstMonth',
    track: 'RND',
    teamId: 'team-rnd',
    access: 'member',
    email: 'thanawat.demo@myhr.co.th',
    gitlabUsername: 'thanawat.l',
    opUserId: 910,
    department: 'Product & R&D Engineering',
    unit: 'Core Platform',
    jobTitle: 'Associate Engineer',
    managerId: 'demo-chanachai',
  },

  // --- Implementation Members ---
  {
    id: 'demo-watchara',
    nickname: 'วัชระ (บอล)',
    fullName: 'วัชระ เจริญผล',
    roleTitle: 'Senior Implement Developer',
    level: 'Senior',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'member',
    email: 'watchara.demo@myhr.co.th',
    gitlabUsername: 'watchara.j',
    opUserId: 911,
    department: 'Enterprise Implementation',
    unit: 'Payroll & Tax',
    jobTitle: 'Senior Developer',
    managerId: 'demo-paweena',
  },
  {
    id: 'demo-itsara',
    nickname: 'อิสรภาพ (โอ๊ต)',
    fullName: 'อิสรภาพ ศรีสุวรรณ',
    roleTitle: 'Implement Full-Stack Developer',
    level: 'Mid',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'member',
    email: 'itsara.demo@myhr.co.th',
    gitlabUsername: 'itsara.s',
    opUserId: 912,
    department: 'Enterprise Implementation',
    unit: 'Payroll & Tax',
    jobTitle: 'Software Developer',
    managerId: 'demo-paweena',
  },
  {
    id: 'demo-kanchawee',
    nickname: 'กัณชวีร์ (มายด์)',
    fullName: 'กัณชวีร์ ธนากูล',
    roleTitle: 'Implement Backend Developer',
    level: 'Mid',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'member',
    email: 'kanchawee.demo@myhr.co.th',
    gitlabUsername: 'kanchawee.t',
    opUserId: 913,
    department: 'Enterprise Implementation',
    unit: 'Time & Attendance',
    jobTitle: 'Software Developer',
    managerId: 'demo-paweena',
  },
  {
    id: 'demo-nattaphat',
    nickname: 'ณัฐภัทร (เจ)',
    fullName: 'ณัฐภัทร อุดมทรัพย์',
    roleTitle: 'Junior Implement Developer',
    level: 'Junior',
    track: 'IMP',
    teamId: 'team-imp',
    access: 'member',
    email: 'nattaphat.demo@myhr.co.th',
    gitlabUsername: 'nattaphat.u',
    opUserId: 914,
    department: 'Enterprise Implementation',
    unit: 'Time & Attendance',
    jobTitle: 'Junior Developer',
    managerId: 'demo-paweena',
  },

  // --- QA, UX/BA, Support, Infra Members ---
  {
    id: 'demo-pimchanok',
    nickname: 'พิมพ์ชนก (แนน)',
    fullName: 'พิมพ์ชนก กิตติวงศ์',
    roleTitle: 'QA Automation Engineer',
    level: 'Mid',
    track: 'QA',
    teamId: 'team-qa',
    access: 'member',
    email: 'pimchanok.demo@myhr.co.th',
    gitlabUsername: 'pimchanok.k',
    opUserId: 915,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Quality Assurance',
    jobTitle: 'QA Engineer',
    managerId: 'demo-siriporn',
  },
  {
    id: 'demo-supachai',
    nickname: 'ศุภชัย (เต้)',
    fullName: 'ศุภชัย บุญมี',
    roleTitle: 'QA Engineer',
    level: 'Junior',
    track: 'QA',
    teamId: 'team-qa',
    access: 'member',
    email: 'supachai.demo@myhr.co.th',
    gitlabUsername: 'supachai.b',
    opUserId: 916,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Quality Assurance',
    jobTitle: 'Junior QA Engineer',
    managerId: 'demo-siriporn',
  },
  {
    id: 'demo-waranya',
    nickname: 'วรัญญา (ฝ้าย)',
    fullName: 'วรัญญา สิริวัฒน์',
    roleTitle: 'Business Analyst & UX',
    level: 'Mid',
    track: 'UXBA',
    teamId: 'team-uxsup',
    access: 'member',
    email: 'waranya.demo@myhr.co.th',
    gitlabUsername: 'waranya.s',
    opUserId: 917,
    department: 'Quality, UX & Cloud Infra',
    unit: 'UX & Business Analysis',
    jobTitle: 'UX / Business Analyst',
    managerId: 'demo-nattapong',
  },
  {
    id: 'demo-pravit',
    nickname: 'ประวิทย์ (เอ็ม)',
    fullName: 'ประวิทย์ ธรรมรงค์',
    roleTitle: 'Customer Support & L2 Ops',
    level: 'Mid',
    track: 'SUP',
    teamId: 'team-uxsup',
    access: 'member',
    email: 'pravit.demo@myhr.co.th',
    gitlabUsername: 'pravit.t',
    opUserId: 918,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Production Support',
    jobTitle: 'Support Engineer',
    managerId: 'demo-nattapong',
  },
  {
    id: 'demo-teerapat',
    nickname: 'ธีรภัทร (นิว)',
    fullName: 'ธีรภัทร วิเศษกุล',
    roleTitle: 'Cloud & DevOps Engineer',
    level: 'Senior',
    track: 'INFRA',
    teamId: 'team-uxsup',
    access: 'member',
    email: 'teerapat.demo@myhr.co.th',
    gitlabUsername: 'teerapat.v',
    opUserId: 919,
    department: 'Quality, UX & Cloud Infra',
    unit: 'Cloud Infrastructure',
    jobTitle: 'Senior DevOps Engineer',
    managerId: 'demo-nattapong',
  },
];

const DEMO_PROJECTS = [
  {
    id: 101,
    name: 'myHR Payroll Engine v4',
    identifier: 'myhr-payroll-v4',
    active: true,
    gitRepoIds: ['501', '502'],
    gitRepoNames: ['myhr/payroll-api', 'myhr/payroll-web'],
    assignedTeamIds: ['team-imp', 'team-qa'],
  },
  {
    id: 102,
    name: 'myHR Time & Attendance',
    identifier: 'myhr-time-attendance',
    active: true,
    gitRepoIds: ['503'],
    gitRepoNames: ['myhr/time-service'],
    assignedTeamIds: ['team-imp', 'team-qa'],
  },
  {
    id: 103,
    name: 'myHR Mobile ESS',
    identifier: 'myhr-mobile-ess',
    active: true,
    gitRepoIds: ['504'],
    gitRepoNames: ['myhr/ess-mobile'],
    assignedTeamIds: ['team-rnd', 'team-uxsup'],
  },
  {
    id: 104,
    name: 'myTask Scorecard Platform',
    identifier: 'mytask-platform',
    active: true,
    gitRepoIds: ['505', '506'],
    gitRepoNames: ['myhr/mytask-web', 'myhr/mytask-api'],
    assignedTeamIds: ['team-rnd', 'team-qa'],
  },
  {
    id: 105,
    name: 'myHR AI Copilot & Analytics',
    identifier: 'myhr-ai-copilot',
    active: true,
    gitRepoIds: ['507'],
    gitRepoNames: ['myhr/ai-core'],
    assignedTeamIds: ['team-rnd'],
  },
  {
    id: 106,
    name: 'Cloud Infra & Security Hardening',
    identifier: 'cloud-infra-sec',
    active: true,
    gitRepoIds: ['508'],
    gitRepoNames: ['myhr/infra-k8s'],
    assignedTeamIds: ['team-uxsup', 'team-rnd'],
  },
];

interface GeneratedTicketSpec {
  opId: number;
  projectIdx: number;
  assigneeId: string | null;
  type: TicketType;
  workCategory: WorkCategory;
  module: string;
  title: string;
  size: Size;
  estimateMd: number;
  actualMd: number;
  workflowStatus: WorkflowStatus;
  closed: boolean;
  receiptDate: string;
  startOn: string;
  firstDueOn: string;
  dueOn: string;
  readyForQaAt?: string | null;
  closedOn?: string | null;
  weekOffset: number;
  reviewRounds: number;
  blocker?: boolean;
  reopenCount?: number;
  varianceCode?: VarianceCode;
  dodPassed?: boolean;
  pocResult?: PocResult;
  bugCause?: BugCause;
  unplanned?: boolean;
  isMdDirect?: boolean;
  isPaused?: boolean;
  pausedDays?: number;
  pausedReason?: string;
  originalFirstDueOn?: string;
  pausedByTicketId?: string;
  qaWaitHours?: number;
  blockedHours?: number;
  gitCommitSpanMd?: number;
  reviewers?: string[];
  approvedBy?: string[];
  ciStatus?: 'passed' | 'failed' | 'running';
  slaAutoFilled?: boolean;
  isSplitEffort?: boolean;
  parentId?: string;
  opParentId?: number;
  note?: string;
  discipline?: Discipline;
}

const SIZE_TO_SP: Record<Size, StoryPoint> = {
  XS: 1,
  S: 2,
  M: 3,
  L: 5,
  XL: 8,
};

function buildTickets(): Ticket[] {
  const byId = new Map(DEMO_PEOPLE.map((p) => [p.id, p]));
  const specs: GeneratedTicketSpec[] = [];
  let nextOpId = 75001;

  const pushSpec = (s: Omit<GeneratedTicketSpec, 'opId'>): number => {
    const opId = nextOpId++;
    specs.push({ opId, ...s });
    return opId;
  };

  // =========================================================================
  // 1) SIGNATURE WORKED CASES (Matching the Manual Blueprint 100%)
  // =========================================================================

  // Case 1: Signature OP-75001 (Anunya, RND, M = 1.0 MD, Fair Cutoff + QA Wait + Peer Review Credit)
  pushSpec({
    projectIdx: 4,
    assigneeId: 'demo-anunya',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Tax & Payroll Export',
    title: 'พัฒนา API ส่งออกรายงานภาษี ภ.ง.ด.1ก แบบ Batch พร้อมตรวจ Schema',
    size: 'M',
    estimateMd: 1.0,
    actualMd: 1.1,
    workflowStatus: 'Done',
    closed: true,
    receiptDate: '2026-11-16',
    startOn: '2026-11-17',
    firstDueOn: '2026-11-23',
    dueOn: '2026-11-23',
    readyForQaAt: '2026-11-19',
    closedOn: '2026-11-20',
    weekOffset: 0,
    reviewRounds: 1,
    dodPassed: true,
    qaWaitHours: 1.8,
    gitCommitSpanMd: 1.1,
    reviewers: ['demo-chanachai'],
    approvedBy: ['demo-chanachai'],
    ciStatus: 'passed',
    slaAutoFilled: true,
    note: 'ส่งเข้า Ready for QA ก่อนกำหนด 2 วันทำการ (Fair Cutoff ผ่าน) + Peer Review โดยชนะชัย',
    discipline: 'BE',
  });

  // Case 2: MD-DIRECT Urgent Mandate + Paused Ticket Pair (Active in current week Dec 2026)
  const mdDirectOpId = pushSpec({
    projectIdx: 0,
    assigneeId: 'demo-watchara',
    type: 'CR',
    workCategory: 'Urgent',
    module: 'Payroll Hotfix',
    title: '[MD-DIRECT] ปรับสูตรหักประกันสังคมเพดานใหม่รองรับงวดสิ้นปี 2026',
    size: 'M',
    estimateMd: 1.5,
    actualMd: 1.0,
    workflowStatus: 'In Progress',
    closed: false,
    receiptDate: '2026-12-01',
    startOn: '2026-12-01',
    firstDueOn: '2026-12-04',
    dueOn: '2026-12-04',
    weekOffset: 0,
    reviewRounds: 1,
    unplanned: true,
    isMdDirect: true,
    gitCommitSpanMd: 0.9,
    reviewers: ['demo-paweena'],
    ciStatus: 'passed',
    note: 'งานสั่งด่วนจากผู้บริหาร แทรกคิวงาน Payroll ปกติและสั่งพักงาน OP-75003 อัตโนมัติ',
    discipline: 'BE',
  });

  pushSpec({
    projectIdx: 0,
    assigneeId: 'demo-watchara',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Payroll Slip PDF',
    title: 'ปรับเทมเพลตสลิปเงินเดือน e-Payslip 2 ภาษาพร้อมลายเซ็นดิจิทัล',
    size: 'L',
    estimateMd: 2.0,
    actualMd: 1.2,
    workflowStatus: 'In Progress',
    closed: false,
    receiptDate: '2026-11-25',
    startOn: '2026-11-26',
    originalFirstDueOn: '2026-12-02',
    firstDueOn: '2026-12-04',
    dueOn: '2026-12-04',
    weekOffset: 0,
    reviewRounds: 1,
    isPaused: true,
    pausedDays: 2.0,
    pausedReason: `พักเวลาชั่วคราวเนื่องจากงานแทรกด่วน OP-${mdDirectOpId} (MD Mandate)`,
    pausedByTicketId: `OP-${mdDirectOpId}`,
    gitCommitSpanMd: 1.1,
    ciStatus: 'passed',
    note: 'เลื่อน firstDueOn ข้ามวันหยุด 2 วันทำการอัตโนมัติ การันตี On-time 40 คะแนน',
    discipline: 'Full-Stack',
  });

  // Case 3: Fair Cutoff QA Queue Wait (Dev finished on time, waiting in QA)
  pushSpec({
    projectIdx: 1,
    assigneeId: 'demo-itsara',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Shift & OT Engine',
    title: 'คำนวณกะดึกข้ามวันและค่าล่วงเวลาอัตโนมัติสำหรับโรงงาน 3 กะ',
    size: 'L',
    estimateMd: 2.0,
    actualMd: 1.9,
    workflowStatus: 'Ready for QA',
    closed: false,
    receiptDate: '2026-11-23',
    startOn: '2026-11-24',
    firstDueOn: '2026-12-01',
    dueOn: '2026-12-01',
    readyForQaAt: '2026-11-30',
    weekOffset: 0,
    reviewRounds: 1,
    qaWaitHours: 14,
    gitCommitSpanMd: 2.0,
    reviewers: ['demo-paweena'],
    approvedBy: ['demo-paweena'],
    ciStatus: 'passed',
    note: 'Dev ส่งเข้า Ready for QA ก่อนกำหนด 1 วัน ปัจจุบันรอคิว QA 14 ชม. (Fair Cutoff คุ้มครอง Dev)',
    discipline: 'BE',
  });

  // Case 4: Exempt Variance REQ (Approved Dispute)
  pushSpec({
    projectIdx: 0,
    assigneeId: 'demo-kanchawee',
    type: 'CR',
    workCategory: 'Feature',
    module: 'Bank Transfer File',
    title: 'ปรับรูปแบบไฟล์โอนเงินเดือน SCB & KBank Direct Credit เวอร์ชันใหม่',
    size: 'M',
    estimateMd: 1.0,
    actualMd: 2.2,
    workflowStatus: 'Done',
    closed: true,
    receiptDate: '2026-11-09',
    startOn: '2026-11-10',
    firstDueOn: '2026-11-16',
    dueOn: '2026-11-20',
    readyForQaAt: '2026-11-19',
    closedOn: '2026-11-20',
    weekOffset: 1,
    reviewRounds: 1,
    varianceCode: 'REQ',
    dodPassed: true,
    gitCommitSpanMd: 2.1,
    reviewers: ['demo-paweena'],
    approvedBy: ['demo-paweena'],
    ciStatus: 'passed',
    note: 'ธนาคารเปลี่ยนสเปกฟิลด์กลางสปรินต์ อนุมัติข้อยกเว้น REQ แล้ว (ได้ 100 คะแนนเต็ม)',
    discipline: 'BE',
  });

  // Case 5: Pending Dispute (BLK - Waiting for Lead Approval on /quality/disputes!)
  const pendingDisputeOpId = pushSpec({
    projectIdx: 2,
    assigneeId: 'demo-nakarin',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Mobile SSO Login',
    title: 'เชื่อมต่อ Biometric + Microsoft Entra OIDC บนแอป myHR Mobile ESS',
    size: 'L',
    estimateMd: 2.0,
    actualMd: 3.1,
    workflowStatus: 'Done',
    closed: true,
    receiptDate: '2026-11-12',
    startOn: '2026-11-13',
    firstDueOn: '2026-11-20',
    dueOn: '2026-11-26',
    readyForQaAt: '2026-11-25',
    closedOn: '2026-11-26',
    weekOffset: 1,
    reviewRounds: 2,
    varianceCode: 'NONE',
    blockedHours: 6,
    dodPassed: true,
    gitCommitSpanMd: 2.8,
    reviewers: ['demo-chanachai'],
    approvedBy: ['demo-chanachai'],
    ciStatus: 'passed',
    note: 'รอ IT ภายนอกเปิด Firewall & Redirect URI นาน 2 วัน — ยื่นขอทบทวน BLK รอหัวหน้าอนุมัติ',
    discipline: 'Full-Stack',
  });

  // Case 6: 3-Way Time Audit Outlier (Est 1.0, OP Actual 0.4, Git Span 2.6 -> Flags Anomaly!)
  pushSpec({
    projectIdx: 3,
    assigneeId: 'demo-kittipong',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Scorecard Charts',
    title: 'สร้างกราฟ Radar 6 มิติและโหมดสลับธีม Light/Dark บนหน้า Cockpit',
    size: 'M',
    estimateMd: 1.0,
    actualMd: 0.4,
    workflowStatus: 'Done',
    closed: true,
    receiptDate: '2026-11-18',
    startOn: '2026-11-18',
    firstDueOn: '2026-11-25',
    dueOn: '2026-11-25',
    readyForQaAt: '2026-11-24',
    closedOn: '2026-11-25',
    weekOffset: 0,
    reviewRounds: 2,
    dodPassed: true,
    gitCommitSpanMd: 2.6,
    reviewers: ['demo-chanachai'],
    approvedBy: ['demo-chanachai'],
    ciStatus: 'passed',
    note: 'ลืมลง Time Entry ครบใน myProject (ลง 0.4 MD แต่ Git commit ยาว 2.6 MD) — ตัวอย่างตรวจจับบน /quality/time-audit',
    discipline: 'FE',
  });

  // Case 7: Split Effort Ticket (Dev + QA + UX collaboration)
  const splitOpId = pushSpec({
    projectIdx: 3,
    assigneeId: 'demo-chanachai',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Unified Sidebar & Omnisearch',
    title: 'ปรับโครงสร้าง Unified Sidebar 7 Hubs และระบบค้นหา Omnisearch Ctrl+K',
    size: 'XL',
    estimateMd: 3.0,
    actualMd: 2.8,
    workflowStatus: 'Done',
    closed: true,
    receiptDate: '2026-11-04',
    startOn: '2026-11-05',
    firstDueOn: '2026-11-14',
    dueOn: '2026-11-14',
    readyForQaAt: '2026-11-12',
    closedOn: '2026-11-13',
    weekOffset: 0,
    reviewRounds: 1,
    dodPassed: true,
    isSplitEffort: true,
    gitCommitSpanMd: 2.9,
    reviewers: ['demo-nakarin'],
    approvedBy: ['demo-nakarin'],
    ciStatus: 'passed',
    note: 'งานร่วม 3 สายงาน (R&D + UXBA + QA) แบ่งสัดส่วนผ่าน ticket_allocations',
    discipline: 'Full-Stack',
  });

  // Case 8: Reopen & Quality Pareto Cases (Requirement / Logic / Regression / Environment)
  const reopenCases: Array<{
    assignee: string;
    title: string;
    module: string;
    bugCause: BugCause;
    reopenCount: number;
    reviewRounds: number;
    closedOn: string;
    firstDueOn: string;
    projectIdx: number;
  }> = [
    {
      assignee: 'demo-nattaphat',
      title: 'แก้ไขสูตรคำนวณวันลาพักร้อนสะสมข้ามปีเมื่อพนักงานเปลี่ยนระดับ',
      module: 'Leave Accrual',
      bugCause: 'logic',
      reopenCount: 2,
      reviewRounds: 3,
      firstDueOn: '2026-11-14',
      closedOn: '2026-11-18',
      projectIdx: 1,
    },
    {
      assignee: 'demo-kittipong',
      title: 'ปรับตารางประวัติการลงเวลาให้รองรับ Filter ช่วงวันที่บนมือถือ',
      module: 'Mobile Time Grid',
      bugCause: 'requirement',
      reopenCount: 1,
      reviewRounds: 3,
      firstDueOn: '2026-11-19',
      closedOn: '2026-11-21',
      projectIdx: 2,
    },
    {
      assignee: 'demo-itsara',
      title: 'แก้ไขการคำนวณภาษีหัก ณ ที่จ่ายกรณีจ่ายโบนัสกลางเดือน',
      module: 'Tax Calculator',
      bugCause: 'regression',
      reopenCount: 1,
      reviewRounds: 2,
      firstDueOn: '2026-10-22',
      closedOn: '2026-10-24',
      projectIdx: 0,
    },
    {
      assignee: 'demo-pravit',
      title: 'แก้ปัญหา Timeout ตอนนำเข้าไฟล์สแกนนิ้ว 50,000 แถวบนเครื่อง UAT',
      module: 'Fingerprint Import',
      bugCause: 'environment',
      reopenCount: 1,
      reviewRounds: 2,
      firstDueOn: '2026-11-26',
      closedOn: '2026-11-27',
      projectIdx: 1,
    },
  ];
  for (const rc of reopenCases) {
    pushSpec({
      projectIdx: rc.projectIdx,
      assigneeId: rc.assignee,
      type: 'Bug-Fix',
      workCategory: 'Bug',
      module: rc.module,
      title: rc.title,
      size: 'M',
      estimateMd: 1.0,
      actualMd: 1.6,
      workflowStatus: 'Done',
      closed: true,
      receiptDate: addWorkingDays(rc.firstDueOn, -5),
      startOn: addWorkingDays(rc.firstDueOn, -4),
      firstDueOn: rc.firstDueOn,
      dueOn: rc.closedOn,
      readyForQaAt: addWorkingDays(rc.closedOn, -1),
      closedOn: rc.closedOn,
      weekOffset: 1,
      reviewRounds: rc.reviewRounds,
      reopenCount: rc.reopenCount,
      bugCause: rc.bugCause,
      dodPassed: rc.reopenCount < 2,
      gitCommitSpanMd: 1.5,
      reviewers: ['demo-paweena'],
      approvedBy: ['demo-paweena'],
      ciStatus: 'passed',
      discipline: 'Full-Stack',
    });
  }

  // Case 9: Parent Epics & Child Tasks for Gantt Hierarchy (/work/timeline)
  const epicPayrollId = pushSpec({
    projectIdx: 0,
    assigneeId: 'demo-paweena',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'Payroll v4 Epic',
    title: '[EPIC] โครงการยกระดับเครื่องยนต์เงินเดือน Payroll v4 & e-Tax',
    size: 'XL',
    estimateMd: 8.0,
    actualMd: 5.5,
    workflowStatus: 'In Progress',
    closed: false,
    receiptDate: '2026-11-20',
    startOn: '2026-11-23',
    firstDueOn: '2026-12-18',
    dueOn: '2026-12-18',
    weekOffset: 0,
    reviewRounds: 1,
    ciStatus: 'passed',
    discipline: 'Full-Stack',
  });

  const epicAiId = pushSpec({
    projectIdx: 4,
    assigneeId: 'demo-chanachai',
    type: 'Feature',
    workCategory: 'Feature',
    module: 'AI Copilot v2 Epic',
    title: '[EPIC] ระบบผู้ช่วย AI Executive Briefing และแนะนำคนรับงานอัตโนมัติ',
    size: 'XL',
    estimateMd: 6.0,
    actualMd: 3.5,
    workflowStatus: 'In Progress',
    closed: false,
    receiptDate: '2026-11-24',
    startOn: '2026-11-25',
    firstDueOn: '2026-12-16',
    dueOn: '2026-12-16',
    weekOffset: 0,
    reviewRounds: 1,
    ciStatus: 'passed',
    discipline: 'Full-Stack',
  });

  // =========================================================================
  // 2) HISTORICAL CLOSED TICKETS (Sep 2026, Oct 2026, Nov 2026) — Consistent Trends!
  // =========================================================================
  const activeWorkers = DEMO_PEOPLE.filter(
    (p) => p.access !== 'executive' && p.access !== 'manager',
  );

  const monthTemplates: Array<{
    month: string;
    dates: string[];
    titles: Record<Track, string[]>;
  }> = [
    {
      month: '2026-09',
      dates: ['2026-09-04', '2026-09-11', '2026-09-18', '2026-09-25'],
      titles: {
        RND: [
          'ออกแบบ Schema Score Ledger และ Hash Chain ป้องกันการแก้ไขย้อนหลัง',
          'สร้างระบบแคชสิทธิ์ Visibility 2 ชั้นสำหรับองค์กรขนาดใหญ่',
          'ทำ Spike ประเมินประสิทธิภาพการ Query ตารางใบงาน 50,000 แถว',
        ],
        IMP: [
          'ปรับปรุงสูตรคำนวณค่ากะและเบี้ยขยันลูกค้ากลุ่มโรงงาน',
          'พัฒนาหน้าจอตั้งค่าโครงสร้างเงินเดือนและหักกองทุนสำรองเลี้ยงชีพ',
          'เชื่อม API นำเข้าข้อมูลพนักงานใหม่จากระบบ ERP กลาง',
        ],
        QA: [
          'เขียนชุดทดสอบ Automated Regression สำหรับโมดูล Payroll 120 เคส',
          'ตรวจสอบความถูกต้องรายงานภาษี ภ.ง.ด.1 และประกันสังคม',
          'ทดสอบโหลด API ซิงก์ใบงานพร้อมกัน 200 ผู้ใช้',
        ],
        UXBA: [
          'ออกแบบ Wireframe และ Design Tokens ระบบ Obsidian Bento UI',
          'วิเคราะห์ Requirement โฟลว์อนุมัติวันลาหลายระดับ (Multi-Stage)',
          'จัดทำ Spec หน้าจอติดตามงานค้าง & SLA ระหว่างแผนก',
        ],
        SUP: [
          'แก้ไขเคสลูกค้าดึงรายงานประวัติการลาประจำปีไม่ได้',
          'ตรวจสอบและเคลียร์คิว Webhook แจ้งเตือน Teams ที่ค้างส่ง',
          'อัปเดตคู่มือแก้ไขปัญหาเบื้องต้นสำหรับทีม Support L1',
        ],
        INFRA: [
          'ตั้งค่า PostgreSQL 16 Automated Daily Backup และทดสอบกู้คืน',
          'ปรับปรุง CI/CD Pipeline ลดเวลา Build Docker เหลือต่ำกว่า 2 นาที',
          'ติดตั้งระบบเก็บ Metrics Prometheus และ Health Check ทุกบริการ',
        ],
      },
    },
    {
      month: '2026-10',
      dates: ['2026-10-02', '2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30'],
      titles: {
        RND: [
          'พัฒนาตัวเชื่อมต่อ GitLab MR Approvals และระบบคำนวณ Peer Review Credit',
          'สร้างระบบ Auto-SLA คำนวณวันส่งงานข้ามวันหยุดเสาร์-อาทิตย์',
          'ทำ Spike ทดสอบ AI Copilot Masking ข้อมูลส่วนบุคคลตาม PDPA',
        ],
        IMP: [
          'เพิ่มรายงานสรุปค่าล่วงเวลาแยกแผนกพร้อมส่งออก Excel',
          'ปรับปรุงหน้าจออนุมัติใบลาแบบ Batch สำหรับหัวหน้างาน',
          'แก้ไขสูตรปัดเศษทศนิยมสวัสดิการและเงินสะสมพนักงาน',
        ],
        QA: [
          'สร้าง E2E Test ครอบคลุมหน้า Kanban, Gantt และคิวจ่ายงาน',
          'ตรวจรับ DoD Gate โครงการ Mobile ESS เวอร์ชัน 3.2',
          'ทดสอบสิทธิ์ RBAC 5 ระดับป้องกันการเข้าถึงข้อมูลข้ามแผนก',
        ],
        UXBA: [
          'ปรับปรุง UX หน้าพื้นที่ของฉัน (/me) และ AI Coach ให้เข้าใจง่ายขึ้น',
          'เก็บ Requirement ระบบขอทบทวนคะแนน (Dispute) และหลักฐานแนบ',
          'ออกแบบหน้าจอโปรเจกต์ 4 แท็บและการผูก Multi-Repo GitLab',
        ],
        SUP: [
          'แก้ไขปัญหา Timezone บนไฟล์นำเข้าสแกนนิ้วสาขาต่างประเทศ',
          'ช่วยลูกค้าตั้งค่า OIDC Single Sign-On กับ Microsoft Entra ID',
          'ติดตามและปิดเคสบั๊ก UI บนเบราว์เซอร์ Safari iOS',
        ],
        INFRA: [
          'ยกระดับความปลอดภัย Container ด้วย Non-Root User และ Read-Only FS',
          'ตั้งค่า Rate Limiter และ Origin CSRF Middleware บน Production',
          'ปรับจูน Index PostgreSQL ลด Latency หน้า Work List ลง 65%',
        ],
      },
    },
    {
      month: '2026-11',
      dates: ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'],
      titles: {
        RND: [
          'สร้างหน้าจอ PDPA Self-Service ให้พนักงานตรวจ Audit Log ได้เอง',
          'พัฒนา rich-text.ts ซ่อนรหัสผ่านและ Token อัตโนมัติใน Drawer ใบงาน',
          'ทำ Spike ประเมินโมเดล Gemini Flash สำหรับสรุป AI Executive Briefing',
        ],
        IMP: [
          'พัฒนาหน้าจอบันทึกโบนัสประจำปีและจำลองยอดภาษีล่วงหน้า',
          'เชื่อมต่อ Webhook อัปเดตสถานะใบงานจาก myProject แบบเรียลไทม์',
          'ปรับปรุงความเร็วการคำนวณเงินเดือนพนักงาน 10,000 คนให้จบใน 40 วินาที',
        ],
        QA: [
          'ตรวจสอบความสอดคล้องตัวเลขคะแนนข้ามหน้า Cockpit, Team และ Reports',
          'รันชุดทดสอบ Security & Password Masking บน Drawer ใบงาน',
          'ตรวจรับระบบ KPI Snapshot 4 ด่านก่อนล็อกงวดประจำเดือน',
        ],
        UXBA: [
          'ปรับปรุงคำศัพท์ภาษาไทยบนเมนูและหัวข้อหน้าจอให้เข้าใจง่าย',
          'ออกแบบประสบการณ์ Mobile Responsive สำหรับหน้าบอร์ดและ Drawer',
          'สรุปผล UX Audit และจัดลำดับงานปรับปรุงรอบถัดไป',
        ],
        SUP: [
          'แก้ปัญหาซิงก์ GitLab User ที่มีจุดในชื่อผู้ใช้ (เช่น chanachai.o)',
          'รองรับเคสลูกค้าขอเพิ่ม Custom Field Policy Date บน myProject',
          'จัดทำรายงานสรุปเคส Incident ประจำเดือนพฤศจิกายน',
        ],
        INFRA: [
          'ปรับแต่ง Nginx Proxy และ Gzip/Brotli Caching สำหรับ Angular Bundle',
          'ทดสอบ Disaster Recovery & Database Restore Drill รอบไตรมาส 4',
          'อัปเกรด Node.js 22 LTS และสแกนช่องโหว่ Dependency ทั้งระบบ',
        ],
      },
    },
  ];

  // Deterministic realistic variety per person across Sep, Oct, Nov 2026
  const sizesCycle: Size[] = ['S', 'M', 'M', 'L', 'XS'];
  let idxCounter = 0;

  for (const mt of monthTemplates) {
    for (const person of activeWorkers) {
      const trackTitles = mt.titles[person.track];
      // Give each person 2 closed tickets per month (16 * 2 * 3 = 96 closed historical tickets!)
      for (let t = 0; t < 2; t++) {
        idxCounter++;
        const title = trackTitles[(idxCounter + t) % trackTitles.length]!;
        const isSpike = person.track === 'RND' && title.includes('Spike');
        const size: Size = isSpike ? 'M' : sizesCycle[(idxCounter + t) % sizesCycle.length]!;
        const estimateMd = isSpike ? 1.0 : SIZE_STANDARD_MD[size];

        // Realistic performance profile: most on-time & accurate, ~15% slight slip or review round 3
        const hash = (idxCounter * 17 + person.opUserId) % 10;
        const weekOffset = hash === 0 ? 1 : 0;
        const ratioMultiplier =
          hash === 1 ? 1.25 : hash === 2 ? 0.9 : hash === 3 ? 1.1 : hash === 0 ? 1.35 : 1.0;
        const actualMd = Math.max(0.25, Math.round(estimateMd * ratioMultiplier * 4) / 4);
        const reviewRounds = hash === 0 ? 3 : hash % 2 === 0 ? 2 : 1;
        const reopenCount = hash === 0 && t === 1 ? 1 : 0;

        const closedOn = mt.dates[(idxCounter + t) % mt.dates.length]!;
        const firstDueOn = weekOffset === 0 ? closedOn : addWorkingDays(closedOn, -3);
        const readyForQaAt = addWorkingDays(closedOn, -1);
        const startOn = addWorkingDays(firstDueOn, -Math.max(2, Math.ceil(estimateMd) + 1));
        const receiptDate = addWorkingDays(startOn, -1);

        const projectIdx =
          person.track === 'IMP'
            ? idxCounter % 2
            : person.track === 'RND'
              ? 3 + (idxCounter % 2)
              : person.track === 'QA'
                ? idxCounter % 4
                : person.track === 'INFRA'
                  ? 5
                  : 2;

        const reviewerId =
          person.teamId === 'team-rnd'
            ? person.id === 'demo-chanachai'
              ? 'demo-nakarin'
              : 'demo-chanachai'
            : person.teamId === 'team-imp'
              ? person.id === 'demo-paweena'
                ? 'demo-watchara'
                : 'demo-paweena'
              : 'demo-siriporn';

        pushSpec({
          projectIdx,
          assigneeId: person.id,
          type: isSpike ? 'Spike' : person.track === 'SUP' ? 'Bug-Fix' : person.track === 'INFRA' ? 'Ops' : 'Feature',
          workCategory: isSpike ? 'Spike' : person.track === 'SUP' ? 'Bug' : person.track === 'INFRA' ? 'Ops' : 'Feature',
          module: DEMO_PROJECTS[projectIdx]!.name.split(' ')[1] || 'Core',
          title,
          size,
          estimateMd,
          actualMd,
          workflowStatus: 'Done',
          closed: true,
          receiptDate,
          startOn,
          firstDueOn,
          dueOn: closedOn,
          readyForQaAt,
          closedOn,
          weekOffset,
          reviewRounds,
          reopenCount,
          dodPassed: true,
          pocResult: isSpike ? 'Passed' : undefined,
          qaWaitHours: hash % 3 === 0 ? 3.0 : 1.0,
          gitCommitSpanMd: Math.round(actualMd * 1.05 * 4) / 4,
          reviewers: [reviewerId],
          approvedBy: [reviewerId],
          ciStatus: 'passed',
          slaAutoFilled: hash % 2 === 0,
          discipline: person.track === 'QA' ? 'QA' : person.track === 'UXBA' ? 'UX' : person.track === 'INFRA' ? 'DevOps' : 'Full-Stack',
        });
      }
    }
  }

  // =========================================================================
  // 3) ACTIVE CURRENT SPRINT (Dec 2026) — Across In Progress / Code Review / Ready for QA / In QA / Backlog
  // =========================================================================
  const activeCurrentSpecs: Array<{
    assigneeId: string | null;
    projectIdx: number;
    status: WorkflowStatus;
    title: string;
    module: string;
    size: Size;
    type: TicketType;
    dueOn: string;
    parentOpId?: number;
    ciStatus?: 'passed' | 'failed' | 'running';
  }> = [
    {
      assigneeId: 'demo-chanachai',
      projectIdx: 4,
      status: 'In Progress',
      title: 'เชื่อม AI Executive Briefing เข้ากับตารางสรุปรายไตรมาสอัตโนมัติ',
      module: 'AI Briefing',
      size: 'L',
      type: 'Feature',
      dueOn: '2026-12-08',
      parentOpId: epicAiId,
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-chanachai',
      projectIdx: 3,
      status: 'Code Review',
      title: 'เพิ่มตัวสลับฐานข้อมูลชุดทดสอบ (manday_demo) บนหน้าเข้าสู่ระบบ',
      module: 'Demo Sandbox',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-05',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-nakarin',
      projectIdx: 3,
      status: 'In Progress',
      title: 'ปรับปรุง Syncfusion DataGrid Export Excel ให้รองรับฟอนต์ไทย Sarabun',
      module: 'Export Engine',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-09',
      ciStatus: 'running',
    },
    {
      assigneeId: 'demo-anunya',
      projectIdx: 4,
      status: 'Code Review',
      title: 'เพิ่มระบบแนะนำคนรับงานตามโควตาและทักษะด้วย AI Skill Match',
      module: 'AI Matching',
      size: 'L',
      type: 'Feature',
      dueOn: '2026-12-09',
      parentOpId: epicAiId,
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-kittipong',
      projectIdx: 2,
      status: 'In Progress',
      title: 'พัฒนาหน้าจอยื่นคำขอลาและแนบใบรับรองแพทย์บน Mobile ESS',
      module: 'Mobile Leave',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-10',
      ciStatus: 'failed',
    },
    {
      assigneeId: 'demo-thanawat',
      projectIdx: 3,
      status: 'Code Review',
      title: 'เพิ่ม Unit Test ครอบคลุมสูตรคำนวณ Net Weekly Quota และวันลา',
      module: 'Domain Tests',
      size: 'S',
      type: 'TechDebt',
      dueOn: '2026-12-05',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-paweena',
      projectIdx: 0,
      status: 'In Progress',
      title: 'ตรวจสอบความถูกต้องสูตรหักภาษีแบบขั้นบันไดและค่าลดหย่อนปี 2570',
      module: 'Tax Engine',
      size: 'L',
      type: 'Feature',
      dueOn: '2026-12-11',
      parentOpId: epicPayrollId,
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-kanchawee',
      projectIdx: 0,
      status: 'In QA',
      title: 'สร้าง API ออกหนังสือรับรองหัก ณ ที่จ่าย 50 ทวิ แบบ PDF กลุ่ม',
      module: '50 Tawi PDF',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-05',
      parentOpId: epicPayrollId,
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-nattaphat',
      projectIdx: 1,
      status: 'In Progress',
      title: 'ปรับปรุงหน้าสรุปชั่วโมงทำงานรายสัปดาห์สำหรับหัวหน้ากะ',
      module: 'Shift Summary',
      size: 'M',
      type: 'CR',
      dueOn: '2026-12-08',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-siriporn',
      projectIdx: 0,
      status: 'In QA',
      title: 'ตรวจรับชุดทดสอบ Regression โมดูล Payroll v4 ก่อนปล่อย UAT',
      module: 'Payroll QA',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-06',
      parentOpId: epicPayrollId,
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-pimchanok',
      projectIdx: 1,
      status: 'In QA',
      title: 'ทดสอบ E2E การคำนวณกะดึกข้ามวันและค่าล่วงเวลา 3 กะ',
      module: 'Time QA',
      size: 'S',
      type: 'Feature',
      dueOn: '2026-12-05',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-supachai',
      projectIdx: 3,
      status: 'In Progress',
      title: 'เขียน Playwright Test ตรวจโหมดสว่างและโหมดมืดทุกหน้าหลัก',
      module: 'UI Automation',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-09',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-nattapong',
      projectIdx: 2,
      status: 'Code Review',
      title: 'ออกแบบ Prototype หน้า Dashboard ผู้บริหารแบบ Mobile-First',
      module: 'Exec Mobile UX',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-08',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-waranya',
      projectIdx: 0,
      status: 'In Progress',
      title: 'สรุป Spec การเชื่อมต่อระบบส่งเงินสมทบกองทุนสำรองเลี้ยงชีพ (PVD)',
      module: 'PVD Spec',
      size: 'M',
      type: 'CR',
      dueOn: '2026-12-10',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-pravit',
      projectIdx: 1,
      status: 'In Progress',
      title: 'วิเคราะห์ Log การเชื่อมต่อเครื่องสแกนใบหน้าสาขาระยอง',
      module: 'Device Sync',
      size: 'S',
      type: 'Bug-Investigate',
      dueOn: '2026-12-04',
      ciStatus: 'passed',
    },
    {
      assigneeId: 'demo-teerapat',
      projectIdx: 5,
      status: 'In Progress',
      title: 'ตั้งค่า Auto-Scaling และ Zero-Downtime Rolling Deploy บน K8s',
      module: 'K8s Infra',
      size: 'L',
      type: 'Ops',
      dueOn: '2026-12-11',
      ciStatus: 'passed',
    },
    // --- Unassigned Backlog Items (for /work/backlog & /work/queue!) ---
    {
      assigneeId: null,
      projectIdx: 0,
      status: 'Backlog',
      title: 'รองรับการส่งออกรายงานเงินเดือนเข้าโปรแกรมบัญชี Express & SAP',
      module: 'Accounting Export',
      size: 'L',
      type: 'Feature',
      dueOn: '2026-12-18',
    },
    {
      assigneeId: null,
      projectIdx: 2,
      status: 'Backlog',
      title: 'เพิ่มการแจ้งเตือน Push Notification เมื่ออนุมัติวันลาหรือโอที',
      module: 'Mobile Push',
      size: 'M',
      type: 'Feature',
      dueOn: '2026-12-17',
    },
    {
      assigneeId: null,
      projectIdx: 4,
      status: 'Backlog',
      title: 'ทำ Spike ทดสอบ RAG ค้นหาเอกสารนโยบาย HR ภายในด้วย AI',
      module: 'HR Policy RAG',
      size: 'M',
      type: 'Spike',
      dueOn: '2026-12-16',
    },
    {
      assigneeId: null,
      projectIdx: 5,
      status: 'Backlog',
      title: 'ตั้งค่า Automated Security Scan (Trivy) ใน GitLab CI ก่อน Push Image',
      module: 'DevSecOps',
      size: 'S',
      type: 'Ops',
      dueOn: '2026-12-15',
    },
    {
      assigneeId: null,
      projectIdx: 1,
      status: 'Backlog',
      title: 'ปรับปรุงหน้าจอจัดตารางกะงานแบบลากวาง (Drag & Drop Shift Planner)',
      module: 'Shift Planner',
      size: 'XL',
      type: 'Feature',
      dueOn: '2026-12-22',
    },
  ];

  for (const ac of activeCurrentSpecs) {
    const est = SIZE_STANDARD_MD[ac.size];
    pushSpec({
      projectIdx: ac.projectIdx,
      assigneeId: ac.assigneeId,
      type: ac.type,
      workCategory: ac.type === 'Spike' ? 'Spike' : ac.type === 'Ops' ? 'Ops' : ac.type === 'Bug-Investigate' ? 'Bug' : 'Feature',
      module: ac.module,
      title: ac.title,
      size: ac.size,
      estimateMd: est,
      actualMd: ac.status === 'Backlog' ? 0 : Math.round(est * 0.65 * 4) / 4,
      workflowStatus: ac.status,
      closed: false,
      receiptDate: '2026-11-28',
      startOn: ac.status === 'Backlog' ? '2026-12-08' : '2026-12-01',
      firstDueOn: ac.dueOn,
      dueOn: ac.dueOn,
      readyForQaAt: ac.status === 'In QA' || ac.status === 'Ready for QA' ? '2026-12-02' : null,
      weekOffset: 0,
      reviewRounds: ac.status === 'Code Review' || ac.status === 'In QA' ? 1 : 0,
      qaWaitHours: ac.status === 'In QA' ? 4 : 0,
      gitCommitSpanMd: ac.status === 'Backlog' ? 0 : Math.round(est * 0.6 * 4) / 4,
      ciStatus: ac.ciStatus ?? 'passed',
      slaAutoFilled: ac.status === 'Backlog',
      parentId: ac.parentOpId ? `OP-${ac.parentOpId}` : undefined,
      opParentId: ac.parentOpId,
      discipline: 'Full-Stack',
    });
  }

  // Convert specs to full Ticket objects
  return specs.map((s) => {
    const person = s.assigneeId ? byId.get(s.assigneeId) : null;
    const project = DEMO_PROJECTS[s.projectIdx]!;
    const track: Track = person?.track ?? (s.projectIdx <= 1 ? 'IMP' : s.projectIdx === 5 ? 'INFRA' : 'RND');
    const id = `OP-${s.opId}`;
    const repo = project.gitRepoNames[0] ?? 'myhr/mytask-api';
    const mrLink =
      s.workflowStatus !== 'Backlog'
        ? `https://mygitplus.myhr.co.th/${repo}/-/merge_requests/${s.opId - 74000}`
        : undefined;

    const policyDate = s.firstDueOn;
    const alertDate = addWorkingDays(policyDate, -1);

    const ticket: Ticket = {
      id,
      track,
      type: s.type,
      module: s.module,
      title: s.title,
      size: s.size,
      estimateMd: s.estimateMd,
      actualMd: s.actualMd,
      weekOffset: s.weekOffset,
      reviewRounds: s.reviewRounds,
      blocker: Boolean(s.blocker),
      reopenCount: s.reopenCount ?? 0,
      varianceCode: s.varianceCode ?? 'NONE',
      closed: s.closed,
      dodPassed: s.dodPassed ?? s.closed,
      inTimeBox: s.type === 'Spike' ? s.estimateMd <= 1.0 : true,
      childTicketsSized: true,
      unplanned: Boolean(s.unplanned),
      assigneeId: s.assigneeId,
      closedOn: s.closedOn ?? null,
      workingDaysLeft: s.closed ? 0 : 3,
      note: s.note ?? `งานในโครงการ ${project.name} (${s.module})`,
      workflowStatus: s.workflowStatus,
      discipline: s.discipline ?? 'Full-Stack',
      workCategory: s.workCategory,
      storyPoints: SIZE_TO_SP[s.size],
      firstDueOn: s.firstDueOn,
      dueOn: s.dueOn,
      actualStartOn: s.workflowStatus === 'Backlog' ? undefined : s.startOn,
      readyForQaAt: s.readyForQaAt ?? undefined,
      devDeliveredOn: s.readyForQaAt ?? undefined,
      receiptDate: s.receiptDate,
      replyDate: s.readyForQaAt ?? undefined,
      planDate: s.firstDueOn,
      cfDueDate: s.dueOn,
      policyDate,
      alertDate,
      slaAutoFilled: Boolean(s.slaAutoFilled),
      qaWaitHours: s.qaWaitHours ?? 0,
      blockedHours: s.blockedHours ?? 0,
      pocResult: s.pocResult,
      bugCause: s.bugCause,
      mrLink,
      ciStatus: s.ciStatus,
      gitCommitSpanMd: s.gitCommitSpanMd,
      reviewers: s.reviewers,
      approvedBy: s.approvedBy,
      isMdDirect: Boolean(s.isMdDirect),
      isPaused: Boolean(s.isPaused),
      pausedDays: s.pausedDays ?? 0,
      pausedReason: s.pausedReason,
      originalFirstDueOn: s.originalFirstDueOn,
      pausedByTicketId: s.pausedByTicketId,
      isSplitEffort: Boolean(s.isSplitEffort),
      parentId: s.parentId,
      opParentId: s.opParentId,
      source: 'openproject',
      opId: s.opId,
      opProject: project.name,
      projectKey: project.identifier,
      opType: s.type,
    };

    return ticket;
  });
}

async function main(): Promise<void> {
  console.log(`🚀 Preparing realistic test database: ${targetDbName}`);
  await ensureDemoDatabaseExists(DEMO_DATABASE_URL);

  console.log('📦 Running migrations on manday_demo...');
  await migrateWithUrl(DEMO_DATABASE_URL, false, (line) => console.log(`   ${line}`));

  const pool = new Pool({ connectionString: DEMO_DATABASE_URL });
  const queryable = {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await pool.query(sql, params);
      return res.rows as T[];
    },
  };

  try {
    console.log('🧹 Clearing operational tables in manday_demo...');
    await pool.query(`
      TRUNCATE TABLE
        sessions,
        ticket_allocations,
        ticket_disputes,
        ticket_due_shifts,
        ticket_stage_logs,
        ticket_score_history,
        ticket_scores,
        kpi_snapshots,
        git_branches,
        team_git_mappings,
        employee_leaves,
        user_allowed_teams,
        team_visibility_rules,
        outbound_messages,
        sync_runs,
        user_feedback,
        work_items
      RESTART IDENTITY CASCADE
    `);
    await pool.query('UPDATE teams SET lead_id = NULL');
    await pool.query('DELETE FROM people');
    await pool.query('DELETE FROM teams');
    await pool.query('DELETE FROM departments');

    // 1. Departments
    for (const d of DEMO_DEPARTMENTS) {
      await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [d.id, d.name]);
    }

    // 2. Teams (without lead_id first to satisfy mutual FK with people.team_id)
    for (const t of DEMO_TEAMS) {
      await pool.query(
        'INSERT INTO teams (id, department_id, name, lead_id) VALUES ($1, $2, $3, NULL)',
        [t.id, t.departmentId, t.name],
      );
    }

    // 3. People (without manager_id first, then set manager_id & team lead_id)
    for (const p of DEMO_PEOPLE) {
      await pool.query(
        `INSERT INTO people (
          id, nickname, full_name, role_title, level, track, planned_md,
          team_id, access, email, gitlab_username, openproject_user_id,
          active, department, job_title, unit, manager_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true,$13,$14,$15,NULL)`,
        [
          p.id,
          p.nickname,
          p.fullName,
          p.roleTitle,
          p.level,
          p.track,
          WEEKLY_QUOTA[p.level],
          p.teamId,
          p.access,
          p.email,
          p.gitlabUsername,
          p.opUserId,
          p.department,
          p.jobTitle,
          p.unit,
        ],
      );
    }
    for (const p of DEMO_PEOPLE) {
      if (p.managerId) {
        await pool.query('UPDATE people SET manager_id = $1 WHERE id = $2', [p.managerId, p.id]);
      }
    }
    for (const t of DEMO_TEAMS) {
      await pool.query('UPDATE teams SET lead_id = $1 WHERE id = $2', [t.leadId, t.id]);
    }

    // 4. Team visibility & user allowed teams
    const visPairs: Array<[string, string]> = [
      ['team-rnd', 'team-qa'],
      ['team-qa', 'team-rnd'],
      ['team-imp', 'team-qa'],
      ['team-qa', 'team-imp'],
      ['team-rnd', 'team-uxsup'],
    ];
    for (const [src, tgt] of visPairs) {
      await pool.query(
        'INSERT INTO team_visibility_rules (source_team_id, target_team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [src, tgt],
      );
    }
    for (const tid of ['team-rnd', 'team-imp', 'team-qa', 'team-uxsup']) {
      await pool.query(
        'INSERT INTO user_allowed_teams (user_id, allowed_team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        ['demo-arisa', tid],
      );
    }
    for (const tid of ['team-imp', 'team-qa']) {
      await pool.query(
        'INSERT INTO user_allowed_teams (user_id, allowed_team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        ['demo-somchai', tid],
      );
    }

    // 5. Team Git Mappings
    for (const proj of DEMO_PROJECTS) {
      for (const teamId of proj.assignedTeamIds) {
        for (let i = 0; i < proj.gitRepoIds.length; i++) {
          await pool.query(
            `INSERT INTO team_git_mappings (team_id, gitlab_project_id, gitlab_project_name)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [teamId, proj.gitRepoIds[i], proj.gitRepoNames[i]],
          );
        }
      }
    }

    // 6. Settings (Projects Catalog, HoursPerMd, AlertRules, TrackWeights, Policy SLA)
    const appSettings = {
      hoursPerMd: FOCUS_HOURS_PER_MD,
      trackWeights: DEFAULT_TRACK_WEIGHTS,
      weeklyQuotas: WEEKLY_QUOTA,
      alertRules: {
        overrun: true,
        deadline: true,
        overrunLimit: 1.5,
      },
      policySla: {
        enabled: true,
        alertLeadDays: 1,
        workingDaysByType: {
          'Bug-Investigate': 2,
          Ops: 2,
          'Bug-Fix': 3,
          Spike: 3,
          Feature: 5,
          CR: 5,
          TechDebt: 5,
        },
      },
      openprojectProjectCatalog: DEMO_PROJECTS,
      openprojectStatusCatalog: [
        { id: 1, name: 'New', mapped: 'Backlog' },
        { id: 7, name: 'In progress', mapped: 'In Progress' },
        { id: 10, name: 'Code Review', mapped: 'Code Review' },
        { id: 11, name: 'Developed', mapped: 'Ready for QA' },
        { id: 12, name: 'In QA', mapped: 'In QA' },
        { id: 13, name: 'Closed', mapped: 'Done' },
      ],
      openprojectTypeCatalog: [
        { id: 1, name: 'Feature' },
        { id: 2, name: 'CR' },
        { id: 3, name: 'Bug-Fix' },
        { id: 4, name: 'Bug-Investigate' },
        { id: 5, name: 'Spike' },
        { id: 6, name: 'Ops' },
        { id: 7, name: 'TechDebt' },
      ],
    };

    await pool.query(
      `INSERT INTO settings (key, value, updated_by)
       VALUES ('app', $1::jsonb, 'demo-chanachai')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [JSON.stringify(appSettings)],
    );
    await pool.query(
      `INSERT INTO settings (key, value, updated_by)
       VALUES ('sync_sources_enabled', '{"gitlab": true, "openproject": true}'::jsonb, 'demo-chanachai')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    );

    // 7. Work Items + Computed Score Ledger (100% consistent with shared/domain/scoring.ts)
    const tickets = buildTickets();
    console.log(`📝 Inserting ${tickets.length} realistic tickets & computing exact Score Ledger...`);

    for (const t of tickets) {
      await pool.query(
        `INSERT INTO work_items (
          id, source, op_id, assignee_id, closed, closed_on, data,
          is_md_direct, is_paused, paused_reason, original_first_due_on,
          paused_at, paused_days, paused_by_ticket_id, synced_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,NOW(),NOW())`,
        [
          t.id,
          'openproject',
          t.opId ?? null,
          t.assigneeId ?? '',
          t.closed,
          t.closedOn,
          JSON.stringify(t),
          Boolean(t.isMdDirect),
          Boolean(t.isPaused),
          t.pausedReason ?? null,
          t.originalFirstDueOn ?? null,
          t.isPaused ? '2026-12-01T09:00:00Z' : null,
          t.pausedDays ?? 0,
          t.pausedByTicketId ?? null,
        ],
      );

      // Compute exact server ledger score using shared/domain/scoring.ts
      const scored = scoreTicket(t);
      const inputHash = createHash('sha256')
        .update(JSON.stringify({ id: t.id, closed: t.closed, est: t.estimateMd, act: t.actualMd, off: t.weekOffset, rev: t.reviewRounds, reo: t.reopenCount, var: t.varianceCode }))
        .digest('hex')
        .slice(0, 24);

      await pool.query(
        `INSERT INTO ticket_scores (
          ticket_id, assignee_id, closed, total, score, formula_version, rubric_version, input_hash
        ) VALUES ($1,$2,$3,$4,$5::jsonb,'v2026.4','v2026.4',$6)`,
        [t.id, t.assigneeId ?? '', t.closed, scored.total, JSON.stringify(scored), inputHash],
      );

      if (t.closed) {
        await pool.query(
          `INSERT INTO ticket_score_history (
            ticket_id, assignee_id, previous_total, total, score, formula_version, rubric_version, input_hash, reason, recorded_at
          ) VALUES ($1,$2,$3,$4,$5::jsonb,'v2026.4','v2026.4',$6,'seed_closed',$7)`,
          [
            t.id,
            t.assigneeId ?? '',
            null,
            scored.total,
            JSON.stringify(scored),
            inputHash,
            `${t.closedOn ?? '2026-11-28'}T17:00:00Z`,
          ],
        );
      }
    }

    // 8. Split Effort Allocations for OP-75008 (Sidebar & Omnisearch)
    const splitTicket = tickets.find((t) => t.isSplitEffort);
    if (splitTicket) {
      const allocs = [
        { id: 'alloc-demo-1', userId: 'demo-chanachai', track: 'RND', sub: 'Architecture & Core', est: 1.5, act: 1.4, score: 100 },
        { id: 'alloc-demo-2', userId: 'demo-waranya', track: 'UXBA', sub: 'Navigation UX Spec', est: 0.75, act: 0.7, score: 100 },
        { id: 'alloc-demo-3', userId: 'demo-pimchanok', track: 'QA', sub: 'Cross-Role QA', est: 0.75, act: 0.7, score: 100 },
      ];
      for (const a of allocs) {
        await pool.query(
          `INSERT INTO ticket_allocations (
            id, ticket_id, user_id, role_track, sub_role, estimated_md, actual_md, allocated_due_on, completed_at, individual_score
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            a.id,
            splitTicket.id,
            a.userId,
            a.track,
            a.sub,
            a.est,
            a.act,
            splitTicket.firstDueOn,
            '2026-11-13T16:30:00Z',
            a.score,
          ],
        );
      }
    }

    // 9. Ticket Due Shifts (Approved MD-DIRECT Auto-Shift)
    const pausedTicket = tickets.find((t) => t.isPaused);
    if (pausedTicket) {
      await pool.query(
        `INSERT INTO ticket_due_shifts (
          id, ticket_id, previous_first_due_on, new_first_due_on, shift_days, reason, status, approved_by, approved_at
        ) VALUES ('shift-demo-1',$1,$2,$3,$4,$5,'APPROVED','demo-paweena','2026-12-01T10:15:00Z')`,
        [
          pausedTicket.id,
          pausedTicket.originalFirstDueOn,
          pausedTicket.firstDueOn,
          2,
          pausedTicket.pausedReason,
        ],
      );
    }

    // 10. Ticket Disputes (2 PENDING for live demo approval + 1 APPROVED)
    const pendingDisputeTicket = tickets.find((t) => t.id === 'OP-75006');
    const reqTicket = tickets.find((t) => t.varianceCode === 'REQ');
    if (pendingDisputeTicket) {
      await pool.query(
        `INSERT INTO ticket_disputes (
          id, dispute_code, ticket_id, requester_id, requested_flag, requested_reopen_override,
          reason, evidence_url, score_before, score_projected, status, created_at
        ) VALUES ('dsp-demo-1','DSP-2026-001',$1,'demo-nakarin','BLK',NULL,$2,$3,70,100,'PENDING','2026-11-27T09:30:00Z')`,
        [
          pendingDisputeTicket.id,
          'รอทีม IT ภายนอกเปิด Firewall และ Redirect URI ของ Microsoft Entra ID นาน 2 วันทำการ (แนบเมลยืนยัน)',
          'https://myprojectplus.myhr.co.th/work_packages/75006#activity-4',
        ],
      );
    }
    if (reqTicket) {
      await pool.query(
        `INSERT INTO ticket_disputes (
          id, dispute_code, ticket_id, requester_id, requested_flag, requested_reopen_override,
          reason, evidence_url, score_before, score_projected, status, reviewer_id, reviewer_comment, resolved_at, created_at, opinion_stars
        ) VALUES ('dsp-demo-2','DSP-2026-002',$1,'demo-kanchawee','REQ',NULL,$2,$3,60,100,'APPROVED','demo-paweena','ยืนยันธนาคารเปลี่ยนสเปกจริง อนุมัติข้อยกเว้น REQ ครับ','2026-11-20T15:00:00Z','2026-11-19T14:20:00Z',5)`,
        [
          reqTicket.id,
          'ธนาคาร SCB & KBank ปรับขนาดฟิลด์ Reference กลางสปรินต์ ต้องปรับโค้ดและทดสอบใหม่',
          'https://myprojectplus.myhr.co.th/work_packages/75005#activity-3',
        ],
      );
    }
    const envReopen = tickets.find((t) => t.bugCause === 'environment');
    if (envReopen) {
      await pool.query(
        `INSERT INTO ticket_disputes (
          id, dispute_code, ticket_id, requester_id, requested_flag, requested_reopen_override,
          reason, evidence_url, score_before, score_projected, status, created_at
        ) VALUES ('dsp-demo-3','DSP-2026-003',$1,'demo-pravit','ENV',0,$2,$3,60,90,'PENDING','2026-11-28T11:00:00Z')`,
        [
          envReopen.id,
          'เครื่อง UAT Memory เต็มระหว่างทดสอบนำเข้า 50,000 แถว ทำให้ต้อง Reopen หลังทีม Infra ขยาย RAM',
          'https://myprojectplus.myhr.co.th/work_packages/75011',
        ],
      );
    }

    // 11. Ticket Stage Logs (for /work/handoff Stage Aging & Blocker Matrix!)
    const handoffTickets = tickets.slice(0, 28);
    for (let i = 0; i < handoffTickets.length; i++) {
      const ht = handoffTickets[i]!;
      const actor = ht.assigneeId ?? 'demo-chanachai';
      await pool.query(
        `INSERT INTO ticket_stage_logs (
          id, ticket_id, from_status, to_status, changed_by, blocking_team, blocker_flag, entered_at, exited_at, duration_hours
        ) VALUES
          ($10, $1, 'Backlog', 'In Progress', $2, NULL, false, NOW() - INTERVAL '9 days', NOW() - INTERVAL '6 days', $3),
          ($11, $1, 'In Progress', 'Code Review', $2, $4, $5, NOW() - INTERVAL '6 days', NOW() - INTERVAL '4 days', $6),
          ($12, $1, 'Code Review', 'Ready for QA', $2, 'QA & Automation', $7, NOW() - INTERVAL '4 days', $8, $9)`,
        [
          ht.id,
          actor,
          12 + (i % 10),
          i % 4 === 0 ? 'R&D Platform' : null,
          i % 4 === 0,
          4 + (i % 8),
          i % 3 === 0,
          ht.closed ? new Date(Date.now() - 2 * 86400_000).toISOString() : null,
          ht.qaWaitHours && ht.qaWaitHours > 0 ? ht.qaWaitHours : 3 + (i % 12),
          `stg-demo-${i}-1`,
          `stg-demo-${i}-2`,
          `stg-demo-${i}-3`,
        ],
      );
    }

    // 12. KPI Snapshots across 3 Months (2026-09, 2026-10, 2026-11) & Quarters (2026-Q3, 2026-Q4)
    const domainPeople: Person[] = DEMO_PEOPLE.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      fullName: p.fullName,
      role: p.roleTitle,
      level: p.level,
      track: p.track,
      plannedMd: WEEKLY_QUOTA[p.level],
      teamId: p.teamId,
      access: p.access,
      email: p.email,
      gitlabUsername: p.gitlabUsername,
      active: true,
      department: p.department,
      unit: p.unit,
      jobTitle: p.jobTitle,
    }));

    const periods: Array<{ type: 'month' | 'quarter'; key: string; at: string }> = [
      { type: 'month', key: '2026-09', at: '2026-09-30T18:00:00Z' },
      { type: 'month', key: '2026-10', at: '2026-10-31T18:00:00Z' },
      { type: 'month', key: '2026-11', at: '2026-11-30T18:00:00Z' },
      { type: 'quarter', key: '2026-Q3', at: '2026-09-30T18:05:00Z' },
      { type: 'quarter', key: '2026-Q4', at: '2026-11-30T18:05:00Z' },
    ];
    let snapshotCount = 0;
    for (const per of periods) {
      const snaps = buildPeriodSnapshots(domainPeople, tickets, per.type, per.key, DEFAULT_TRACK_WEIGHTS);
      for (const snap of snaps) {
        await pool.query(
          `INSERT INTO kpi_snapshots (
            period_type, period_key, person_id, track, nickname, score, captured_at, captured_by, formula_version, rubric_version
          ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,'demo-chanachai','v2026.4','v2026.4')`,
          [
            per.type,
            per.key,
            snap.personId,
            snap.track,
            snap.nickname,
            JSON.stringify(snap.score),
            per.at,
          ],
        );
        snapshotCount++;
      }
    }
    console.log(`📊 Generated ${snapshotCount} exact KPI Snapshot rows (Sep–Nov 2026 + Q3/Q4)`);

    // 13. Employee Leaves (for /schedule & Net Weekly Quota deductions)
    const leaves = [
      { id: 'lv-demo-1', userId: 'demo-nakarin', date: '2026-12-04', type: 'annual', deduct: 1.0, reason: 'ลาพักร้อนประจำปี' },
      { id: 'lv-demo-2', userId: 'demo-anunya', date: '2026-12-08', type: 'personal', deduct: 0.5, reason: 'ลากิจช่วงบ่าย' },
      { id: 'lv-demo-3', userId: 'demo-itsara', date: '2026-12-03', type: 'sick', deduct: 1.0, reason: 'ลาป่วยพบแพทย์' },
      { id: 'lv-demo-4', userId: 'demo-pimchanok', date: '2026-12-09', type: 'annual', deduct: 1.0, reason: 'ลาพักร้อน' },
      { id: 'lv-demo-5', userId: 'demo-kittipong', date: '2026-12-11', type: 'annual', deduct: 1.0, reason: 'ลาพักร้อน' },
      { id: 'lv-demo-6', userId: 'demo-teerapat', date: '2026-11-26', type: 'annual', deduct: 1.0, reason: 'ลาพักร้อน' },
    ];
    for (const lv of leaves) {
      await pool.query(
        `INSERT INTO employee_leaves (id, user_id, leave_date, leave_type, deduct_md, reason)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [lv.id, lv.userId, lv.date, lv.type, lv.deduct, lv.reason],
      );
    }

    // 14. Git Branches (Matched + 8 Unmatched Branches for /mygit & /org/projects/:id!)
    const branches = [
      // Linked branches
      { pid: '507', pname: 'myhr/ai-core', branch: 'feat/OP-75001-pnd1k-batch-export', author: 'anunya.r', personId: 'demo-anunya', ticketId: 'OP-75001', title: 'feat(tax): add PND1K schema validator', status: 'linked' },
      { pid: '501', pname: 'myhr/payroll-api', branch: 'hotfix/OP-75002-sso-cap-2026', author: 'watchara.j', personId: 'demo-watchara', ticketId: 'OP-75002', title: 'fix(sso): update ceiling cap for Dec 2026', status: 'linked' },
      { pid: '505', pname: 'myhr/mytask-web', branch: 'feat/OP-75007-unified-sidebar', author: 'chanachai.o', personId: 'demo-chanachai', ticketId: 'OP-75007', title: 'feat(shell): unified 7-hub sidebar & omnisearch', status: 'linked' },
      { pid: '503', pname: 'myhr/time-service', branch: 'feat/OP-75004-night-shift-ot', author: 'itsara.s', personId: 'demo-itsara', ticketId: 'OP-75004', title: 'feat(ot): cross-midnight 3-shift calculation', status: 'linked' },
      // Unmatched branches (actionable 1-click ticket creation on /mygit & /org/projects/:id!)
      { pid: '506', pname: 'myhr/mytask-api', branch: 'fix/chanachai/db-switcher-cookie-guard', author: 'chanachai.o', personId: 'demo-chanachai', ticketId: null, title: 'fix(auth): validate db profile cookie in dev mode', status: 'unmatched' },
      { pid: '505', pname: 'myhr/mytask-web', branch: 'feat/nakarin/excel-thai-font-export', author: 'nakarin.p', personId: 'demo-nakarin', ticketId: null, title: 'feat(grid): embed Sarabun font in Excel export', status: 'unmatched' },
      { pid: '501', pname: 'myhr/payroll-api', branch: 'refactor/watchara/tax-bracket-cache', author: 'watchara.j', personId: 'demo-watchara', ticketId: null, title: 'refactor(tax): cache progressive bracket lookup', status: 'unmatched' },
      { pid: '502', pname: 'myhr/payroll-web', branch: 'fix/kanchawee/payslip-print-margin', author: 'kanchawee.t', personId: 'demo-kanchawee', ticketId: null, title: 'fix(pdf): adjust A4 print margin for e-Payslip', status: 'unmatched' },
      { pid: '504', pname: 'myhr/ess-mobile', branch: 'feat/kittipong/leave-photo-compress', author: 'kittipong.s', personId: 'demo-kittipong', ticketId: null, title: 'feat(leave): client-side medical cert compression', status: 'unmatched' },
      { pid: '508', pname: 'myhr/infra-k8s', branch: 'chore/teerapat/pg16-backup-retention', author: 'teerapat.v', personId: 'demo-teerapat', ticketId: null, title: 'chore(backup): 30-day rolling retention policy', status: 'unmatched' },
    ];
    for (let i = 0; i < branches.length; i++) {
      const b = branches[i]!;
      await pool.query(
        `INSERT INTO git_branches (
          project_id, project_name, branch_name, author_username, person_id, ticket_id,
          web_url, last_commit_sha, last_commit_title, last_commit_at, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW() - ($10 || ' hours')::interval,$11)`,
        [
          b.pid,
          b.pname,
          b.branch,
          b.author,
          b.personId,
          b.ticketId,
          `https://mygitplus.myhr.co.th/${b.pname}/-/tree/${b.branch}`,
          createHash('sha1').update(b.branch).digest('hex').slice(0, 12),
          b.title,
          String(3 + i * 5),
          b.status,
        ],
      );
    }

    // 15. Sync Runs, Outbound Messages, Audit Logs (PDPA), User Feedback
    await pool.query(
      `INSERT INTO sync_runs (connection, trigger, started_by, started_at, finished_at, status, added, updated, unchanged, errors)
       VALUES
         ('openproject', 'schedule', 'system', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours' + INTERVAL '14 seconds', 'success', 3, 12, 108, '[]'::jsonb),
         ('gitlab', 'manual', 'demo-chanachai', NOW() - INTERVAL '45 minutes', NOW() - INTERVAL '45 minutes' + INTERVAL '8 seconds', 'success', 2, 8, 24, '[]'::jsonb),
         ('openproject', 'manual', 'demo-paweena', NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day' + INTERVAL '19 seconds', 'success', 5, 18, 95, '[]'::jsonb)`,
    );

    await pool.query(
      `INSERT INTO outbound_messages (channel, source, payload, status, attempts, created_by, sent_at)
       VALUES
         ('teams', 'ai-briefing', '{"title":"สรุปสุขภาพทีมประจำสัปดาห์ (AI Briefing)","summary":"ส่งมอบตรงเวลา 88% · FTR 94.5% · งานค้างรอ QA 3 ใบ"}'::jsonb, 'sent', 1, 'demo-chanachai', NOW() - INTERVAL '6 hours'),
         ('teams', 'sla-alert', '{"title":"แจ้งเตือน SLA ใกล้กำหนด","ticketId":"OP-75004","assignee":"อิสรภาพ (โอ๊ต)"}'::jsonb, 'sent', 1, 'demo-paweena', NOW() - INTERVAL '1 day')`,
    );

    const auditEntries = [
      { actor: 'demo-paweena', action: 'score.view', target: 'demo-nakarin', detail: { screen: '/quality/tickets', scope: 'team-rnd' } },
      { actor: 'demo-arisa', action: 'score.view', target: 'demo-chanachai', detail: { screen: '/reports', scope: 'all-19-people' } },
      { actor: 'demo-somchai', action: 'score.view', target: 'demo-watchara', detail: { screen: '/team', scope: 'team-imp' } },
      { actor: 'demo-paweena', action: 'dispute.approve', target: 'DSP-2026-002', detail: { ticketId: 'OP-75005', flag: 'REQ' } },
      { actor: 'demo-chanachai', action: 'snapshot.capture', target: '2026-11', detail: { periodType: 'month', count: 19 } },
    ];
    for (const a of auditEntries) {
      await pool.query(
        'INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1,$2,$3,$4::jsonb)',
        [a.actor, a.action, a.target, JSON.stringify(a.detail)],
      );
    }

    await pool.query(
      `INSERT INTO user_feedback (id, kind, status, message, route, person_id, person_name)
       VALUES
         ('fb-demo-1', 'suggestion', 'read', 'อยากให้ส่งออกรายงาน PDF รายบุคคลจากหน้า /quality/ols ได้โดยตรง', '/quality/ols', 'demo-paweena', 'ปวีณา สุขสวัสดิ์'),
         ('fb-demo-2', 'question', 'closed', 'Fair Cutoff ที่ตัดเวลาตรง Ready for QA จะนับวันแรกที่ส่งเข้า QA ใช่ไหมครับ — ช่วยให้ทีม Dev กับ QA ทำงานร่วมกันสบายใจขึ้นมาก', '/work/handoff', 'demo-nakarin', 'นครินทร์ พงษ์ไพโรจน์'),
         ('fb-demo-3', 'problem', 'new', 'เวลาเลือกกรองหลายทีมบนหน้า Gantt อยากให้จำค่าเดิมเมื่อกดกลับมาดูใหม่', '/work/timeline', 'demo-itsara', 'อิสรภาพ ศรีสุวรรณ')`,
    );

    console.log('');
    console.log('🎉 Realistic Demo Database (manday_demo) seeded successfully!');
    console.log(`   - People: ${DEMO_PEOPLE.length} (6 tracks, 5 RBAC roles)`);
    console.log(`   - Projects: ${DEMO_PROJECTS.length} (with multi-repo GitLab links)`);
    console.log(`   - Work Items: ${tickets.length} (Sep–Dec 2026, all 6 real-world cases + Backlog + Epics)`);
    console.log(`   - KPI Snapshots: ${snapshotCount} (2026-09, 2026-10, 2026-11, Q3, Q4)`);
    console.log(`   - Branches: ${branches.length} (4 linked + 6 unmatched) · Disputes: 3 · Leaves: ${leaves.length}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('❌ seed-realistic-demo failed:', err);
  process.exitCode = 1;
});
