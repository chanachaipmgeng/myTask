export type RubricCategory = 'SIZING' | 'TICKET_SCORE' | 'EXCEPTION' | 'PERSON_INDEX';

/** ตัวอย่างใบงานจริงของขนาดนี้ — ให้ทีม/Senior ใช้อ้างอิง และใช้เทียบเสนอขนาดตอนซิงก์ */
export interface RubricExample {
  title: string;
  track?: string;
  note?: string;
}

export interface SizingRubricParams {
  /** ตัวอย่างใบงาน (ไม่มีผลกับสูตรคะแนน) */
  examples?: RubricExample[];
  /** คำสำคัญในชื่อใบงานที่บ่งบอกขนาดนี้ (ไม่มีผลกับสูตรคะแนน) */
  keywords?: string[];
  story_point: number;
  base_md: number;
  focus_hours: number;
  tolerance_mode: 'ABSOLUTE' | 'RATIO';
  tol_md?: number;
  min_ratio?: number;
  max_ratio?: number;
}

export interface TicketScoringParams {
  ontime_weight: number;
  accuracy_weight: number;
  review_weight: number;
  reopen_weight: number;
  reopen_penalty: number;
}

export interface PersonIndexParams {
  dod_weight: number;
  spike_weight: number;
  quota_weight: number;
  quality_weight: number;
  target_score: number;
  spike_band_min: number;
  spike_band_max: number;
}

export interface RubricDefinition<T = Record<string, unknown>> {
  rubric_id: string;
  version: string;
  category: RubricCategory;
  title: string;
  applicable_track: string;
  params: T;
  description: string;
  is_active: boolean;
  updated_by?: string | null;
  updated_at?: string;
}

export type SizingSizeKey = 'XS' | 'S' | 'M' | 'L' | 'XL';

/**
 * ตัวอย่างใบงานเริ่มต้นของแต่ละขนาด (ไม่มี track = ใช้ได้ทุกสายงาน)
 * migration 029 เขียนชุดเดียวกันลง `params.examples` ของ RUB-SIZE-* — หลังจากนั้นแก้ได้จากฟอร์มเกณฑ์
 */
export const DEFAULT_SIZING_EXAMPLES: Record<SizingSizeKey, RubricExample[]> = {
  XS: [
    { title: 'แก้งานจุดเล็กๆ ปรับ Config หรือแก้คำผิด ใช้เวลาไม่เกิน 1.5 ชม.' },
    { title: 'แก้ไข Custom Report เล็กน้อย, ปรับแก้ Script Query ในรายงานลูกค้า', track: 'IMP' },
    { title: 'แก้ไข SQL Index/Query, ปรับแก้ Config ระบบ หรือ Refactor โค้ดจุดเล็ก', track: 'RND' },
    { title: 'Re-test ตรวจสอบการแก้ไขบั๊ก 1-2 จุด และบันทึกผลปิดเคส', track: 'QA' },
    { title: 'ปรับแก้ Copywriting หรือ Asset Icon ใน Design System', track: 'UXBA' },
    { title: 'ตอบเคส Support ทั่วไป, ตรวจสอบสิทธิ์ผู้ใช้ และ Reset ข้อมูลเบื้องต้น', track: 'SUP' },
    { title: 'อัปเดต Environment Variable, ปรับเพิ่มโควตา Memory หรือ CPU บนคอนเทนเนอร์', track: 'INFRA' },
  ],
  S: [
    { title: 'สร้าง Component ย่อย 1 ตัว หรือทำฟังก์ชันย่อย ใช้เวลาประมาณครึ่งวัน' },
    { title: 'พัฒนาฟอร์มกรอกข้อมูลย่อย 1 หน้า หรือปรับแต่งตารางตามข้อตกลงเฉพาะของลูกค้า', track: 'IMP' },
    { title: 'สร้าง Micro-component หรือพัฒนา RESTful API Endpoint ใหม่ 1 เส้น', track: 'RND' },
    { title: 'ออกแบบ Test Case และจัดทำคู่มือทดสอบมาตรฐาน 3-5 รายการ', track: 'QA' },
    { title: 'วาด Wireframe สำหรับหน้าจอ Form 1-2 หน้า พร้อม Interaction States', track: 'UXBA' },
    { title: 'วิเคราะห์และแก้ไขปัญหาข้อมูลผิดพลาด (Data Inconsistency) เฉพาะจุด', track: 'SUP' },
    { title: 'เขียน Dockerfile สำหรับ Service ใหม่ หรือปรับแก้ Nginx Reverse Proxy Config', track: 'INFRA' },
  ],
  M: [
    { title: 'พัฒนา 1 หน้าจอใหม่พร้อมฟังก์ชันหลัก หรือทำ API + Database 1 ชุดเต็มวัน' },
    { title: 'พัฒนาโมดูลปรับแต่งเฉพาะทาง (Custom Feature) พร้อมเชื่อมโยงกับฐานข้อมูล', track: 'IMP' },
    { title: 'พัฒนา Feature Screen ใหม่พร้อม Reactive State และ Business Logic ครบวงจร', track: 'RND' },
    { title: 'ดำเนินการ Regression Test รอบใหญ่สำหรับ 1 โมดูลหลัก และรายงานผลบั๊ก', track: 'QA' },
    { title: 'จัดทำ User Journey, PRD, และ High-Fidelity Prototype สำหรับ 1 Feature', track: 'UXBA' },
    { title: 'ดำเนินการ Root Cause Analysis (RCA) ของปัญหาพร้อมจัดทำ Data Patch', track: 'SUP' },
    { title: 'จัดทำและทดสอบ Automated CI/CD Pipeline สำหรับไมโครเซอร์วิสใหม่', track: 'INFRA' },
  ],
  L: [
    { title: 'โมดูลขนาดใหญ่ เชื่อมต่อหลายระบบ หรือทำรายงานวิเคราะห์ซับซ้อน (2 วันทำการ)' },
    { title: 'ติดตั้งและเชื่อมต่อระบบ ERP ภายนอก หรือปรับปรุงโครงสร้างข้อมูลสำหรับลูกค้ารายใหญ่', track: 'IMP' },
    { title: 'ออกแบบสถาปัตยกรรมเชื่อมโยงข้ามโมดูล (Cross-Domain Integration) และ State กลาง', track: 'RND' },
    { title: 'พัฒนา Automation Test Suite ครอบคลุมการทำงาน End-to-End ทั้งระบบ', track: 'QA' },
    { title: 'ทำ Product Discovery รอบใหญ่ + วิจัยผู้ใช้ข้ามแผนก และ User Journey Map', track: 'UXBA' },
    { title: 'แก้ไขปัญหา Incident ระดับรุนแรงที่กระทบหลายระบบ พร้อมคู่มือป้องกันปัญหาซ้ำ', track: 'SUP' },
    { title: 'ติดตั้งและตั้งค่า Kubernetes Cluster หรือทำ Database High Availability (HA)', track: 'INFRA' },
  ],
  XL: [
    { title: 'งานวิจัยค้นคว้า Spike หรือ Major Refactor ขนานใหญ่ที่ต้องควบคุมด้วย Timebox (3+ วัน)' },
    { title: 'โครงการขึ้นระบบสาขาใหญ่ (Major Go-Live) หรือ Customization ระดับ Core Workflow', track: 'IMP' },
    { title: 'ทำงานวิจัย Architecture Spike, ค้นคว้า POC ระบบใหม่ที่ควบคุมด้วย Timebox เข้มงวด', track: 'RND' },
    { title: 'ดำเนินการ Security Penetration Testing หรือ Performance Stress Testing ขนานใหญ่', track: 'QA' },
    { title: 'ออกแบบสถาปัตยกรรม UX/UI โครงสร้างหลักของแอปพลิเคชันใหม่ทั้งระบบ (Design Revamp)', track: 'UXBA' },
    { title: 'ปรับปรุงกระบวนการสนับสนุนและการเฝ้าระวังระบบแบบยกเครื่อง หลังเกิด Major Outage', track: 'SUP' },
    { title: 'วางแผนและซ้อมแผนกู้คืนระบบจากภัยพิบัติ (Disaster Recovery Drill) และ Zero-Downtime Migration', track: 'INFRA' },
  ],
};

function normalizeExampleTrack(track: string | undefined | null): string {
  const t = String(track ?? '').trim().toUpperCase();
  if (t === 'IMPLEMENT') return 'IMP';
  if (t === 'RD') return 'RND';
  return t === 'ALL' ? '' : t;
}

/**
 * ตัวอย่างใบงานของขนาดนี้สำหรับสายงานที่เลือก อ่านจากเกณฑ์ที่บันทึกไว้
 * ลำดับ: เกณฑ์เฉพาะสาย (RUB-SIZE-<TRACK>-<SIZE>) → เกณฑ์กลาง (RUB-SIZE-<SIZE>)
 * ในเกณฑ์หนึ่ง: ตัวอย่างของสายนั้นก่อน ไม่มีจึงใช้ตัวอย่างที่ไม่ระบุสาย
 */
export function sizingExamplesFor(
  rubrics: readonly Pick<RubricDefinition, 'rubric_id' | 'params'>[],
  size: SizingSizeKey,
  track: string,
): RubricExample[] {
  const want = normalizeExampleTrack(track);
  const ids = want ? [`RUB-SIZE-${want}-${size}`, `RUB-SIZE-${size}`] : [`RUB-SIZE-${size}`];
  const lists = ids
    .map((id) => rubrics.find((r) => r.rubric_id === id))
    .map((r) => (Array.isArray(r?.params?.['examples']) ? (r!.params['examples'] as RubricExample[]) : []))
    .filter((list) => list.length > 0);
  for (const list of lists) {
    const own = list.filter((e) => normalizeExampleTrack(e.track) === want);
    if (own.length) return own;
  }
  for (const list of lists) {
    const general = list.filter((e) => !normalizeExampleTrack(e.track));
    if (general.length) return general;
  }
  return [];
}

export const DEFAULT_RUBRICS: Record<string, RubricDefinition> = {
  'RUB-SIZE-XS': {
    rubric_id: 'RUB-SIZE-XS',
    version: 'v2026.4',
    category: 'SIZING',
    title: 'งานขนาดเล็กมาก (Quick Fix)',
    applicable_track: 'ALL',
    params: {
      examples: DEFAULT_SIZING_EXAMPLES.XS,
      story_point: 1,
      base_md: 0.25,
      focus_hours: 1.5,
      tolerance_mode: 'ABSOLUTE',
      tol_md: 0.5,
      min_ratio: 0.5,
      max_ratio: 2.0,
    },
    description: 'แก้ UI/CSS เล็กน้อย หรือแก้ Query/Config ไม่เกินครึ่งวัน',
    is_active: true,
  },
  'RUB-SIZE-S': {
    rubric_id: 'RUB-SIZE-S',
    version: 'v2026.4',
    category: 'SIZING',
    title: 'งานขนาดเล็ก (Standard Small)',
    applicable_track: 'ALL',
    params: {
      examples: DEFAULT_SIZING_EXAMPLES.S,
      story_point: 2,
      base_md: 0.5,
      focus_hours: 3.0,
      tolerance_mode: 'ABSOLUTE',
      tol_md: 0.5,
      min_ratio: 0.5,
      max_ratio: 2.0,
    },
    description: 'สร้าง Component ย่อย 1 ตัว หรือ CRUD API 1 เส้น',
    is_active: true,
  },
  'RUB-SIZE-M': {
    rubric_id: 'RUB-SIZE-M',
    version: 'v2026.4',
    category: 'SIZING',
    title: 'งานขนาดกลาง (Feature Screen/API)',
    applicable_track: 'ALL',
    params: {
      examples: DEFAULT_SIZING_EXAMPLES.M,
      story_point: 3,
      base_md: 1.0,
      focus_hours: 6.0,
      tolerance_mode: 'RATIO',
      min_ratio: 0.8,
      max_ratio: 1.5,
    },
    description: 'พัฒนาหน้าจอใหม่พร้อมกราฟ หรือออกแบบตาราง DB + API ซับซ้อน',
    is_active: true,
  },
  'RUB-SIZE-L': {
    rubric_id: 'RUB-SIZE-L',
    version: 'v2026.4',
    category: 'SIZING',
    title: 'งานขนาดใหญ่ (Complex Module)',
    applicable_track: 'ALL',
    params: {
      examples: DEFAULT_SIZING_EXAMPLES.L,
      story_point: 5,
      base_md: 2.0,
      focus_hours: 12.0,
      tolerance_mode: 'RATIO',
      min_ratio: 0.85,
      max_ratio: 1.3,
    },
    description: 'โมดูลใหม่เชื่อมหลายหน้าจอ หรือเชื่อม 3rd-Party API',
    is_active: true,
  },
  'RUB-SIZE-XL': {
    rubric_id: 'RUB-SIZE-XL',
    version: 'v2026.4',
    category: 'SIZING',
    title: 'งานขนาดใหญ่มาก / R&D Spike',
    applicable_track: 'ALL',
    params: {
      examples: DEFAULT_SIZING_EXAMPLES.XL,
      story_point: 8,
      base_md: 3.0,
      focus_hours: 18.0,
      tolerance_mode: 'RATIO',
      min_ratio: 0.85,
      max_ratio: 1.3,
    },
    description: 'Major Refactor หรืองานวิจัย RD-SPIKE ที่คุมด้วย Timebox',
    is_active: true,
  },
  'RUB-TICK-STD': {
    rubric_id: 'RUB-TICK-STD',
    version: 'v2026.4',
    category: 'TICKET_SCORE',
    title: 'สูตรคะแนนรายใบงานมาตรฐาน (100 คะแนน)',
    applicable_track: 'ALL',
    params: {
      ontime_weight: 40,
      accuracy_weight: 20,
      review_weight: 20,
      reopen_weight: 20,
      reopen_penalty: 10,
    },
    description: 'โครงสร้างคะแนนใบงาน 4 แกนหลัก',
    is_active: true,
  },
  'RUB-IDX-RD': {
    rubric_id: 'RUB-IDX-RD',
    version: 'v2026.4',
    category: 'PERSON_INDEX',
    title: 'สูตรดัชนีพัฒนาการสาย R&D (เป้า 75)',
    applicable_track: 'ALL',
    params: {
      dod_weight: 0.4,
      spike_weight: 0.25,
      quota_weight: 0.2,
      quality_weight: 0.15,
      target_score: 75.0,
      spike_band_min: 15.0,
      spike_band_max: 40.0,
    },
    description: 'ดัชนีวัดผลรายเดือนของทีม R&D',
    is_active: true,
  },
};

export function getRubricOrDefault<T = Record<string, unknown>>(
  rubricId: string,
  overrides?: Record<string, RubricDefinition>,
): RubricDefinition<T> {
  const match = overrides?.[rubricId] ?? DEFAULT_RUBRICS[rubricId];
  if (!match) {
    throw new Error(`Rubric with id '${rubricId}' not found.`);
  }
  return match as RubricDefinition<T>;
}
