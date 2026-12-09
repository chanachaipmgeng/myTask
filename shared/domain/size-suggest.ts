import type { RubricDefinition, RubricExample, SizingSizeKey } from './rubrics';

/**
 * ที่มาของ `Ticket.size`
 * - `cf`       ฟิลด์ขนาดบน myProject
 * - `lead`     Lead/Admin ยืนยันใน Scorecard (ซิงก์ไม่ทับ ยกเว้น myProject มีฟิลด์ขนาด)
 * - `estimate` เทียบชั่วโมงประมาณกับ `base_md` ของเกณฑ์ SIZING
 * - `none`     ไม่มีทั้งสามอย่าง — แสดง「ยังไม่ระบุขนาด」(คะแนนยังใช้ค่าเดิม XS จนกว่าจะยืนยัน)
 */
export type SizeSource = 'cf' | 'lead' | 'estimate' | 'none';

export interface SizeSuggestion {
  size: SizingSizeKey;
  /** `keyword` = คำสำคัญในเกณฑ์ · `example` = ตรงกับตัวอย่างใบงาน */
  via: 'keyword' | 'example';
  /** คำ/ตัวอย่างที่ตรง — แสดงให้ Lead เห็นว่าทำไมระบบเสนอ */
  matched: string;
  rubricId: string;
}

export const SIZE_ORDER: readonly SizingSizeKey[] = ['XS', 'S', 'M', 'L', 'XL'];

/** ตัวอย่างสั้นกว่านี้ไม่ใช้เทียบแบบ "ชื่อใบงานมีตัวอย่างอยู่ข้างใน" กันจับมั่ว */
const MIN_EXAMPLE_CONTAINS = 8;

type SizingRubric = Pick<RubricDefinition, 'rubric_id' | 'params'> & {
  is_active?: boolean;
  category?: string;
};

function normalizeText(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function normalizeTrack(track: string | null | undefined): string {
  const t = String(track ?? '').trim().toUpperCase();
  if (t === 'IMPLEMENT') return 'IMP';
  if (t === 'RD') return 'RND';
  return t === 'ALL' ? '' : t;
}

/** `RUB-SIZE-M` → { size: 'M', track: '' } · `RUB-SIZE-QA-L` → { size: 'L', track: 'QA' } */
export function parseSizingRubricId(id: string): { size: SizingSizeKey; track: string } | null {
  const m = /^RUB-SIZE-(?:([A-Z]+)-)?(XS|S|M|L|XL)$/.exec(id.trim().toUpperCase());
  if (!m) return null;
  return { size: m[2] as SizingSizeKey, track: normalizeTrack(m[1]) };
}

function usable(r: SizingRubric): boolean {
  return r.is_active !== false && (r.category === undefined || r.category === 'SIZING');
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

function exampleList(value: unknown): RubricExample[] {
  return Array.isArray(value)
    ? value.filter((v): v is RubricExample => !!v && typeof (v as RubricExample).title === 'string')
    : [];
}

interface Candidate extends SizeSuggestion {
  /** ยาวกว่า = เจาะจงกว่า */
  strength: number;
  trackSpecific: boolean;
}

/**
 * เสนอขนาดจากชื่อใบงาน โดยเทียบกับ `keywords` และ `examples` ของเกณฑ์ SIZING
 * - ใช้เกณฑ์กลาง (RUB-SIZE-<SIZE>) และเกณฑ์ของสายใบงาน (RUB-SIZE-<TRACK>-<SIZE>) เท่านั้น
 * - ตัวอย่างที่ระบุสายอื่นไม่นับ
 * - ตัวอย่างตรงทั้งชื่อชนะทุกอย่าง · ที่เหลือเลือกคำที่ยาวที่สุด · เสมอกันเลือกเกณฑ์เฉพาะสาย แล้วเลือกขนาดเล็กกว่า
 * - ไม่มีอะไรตรง → null (ไม่เดา)
 */
export function suggestSizeFromRubrics(
  title: string | null | undefined,
  track: string | null | undefined,
  rubrics: readonly SizingRubric[],
): SizeSuggestion | null {
  const text = normalizeText(String(title ?? ''));
  if (!text) return null;
  const want = normalizeTrack(track);
  const candidates: Candidate[] = [];

  for (const r of rubrics) {
    if (!usable(r)) continue;
    const parsed = parseSizingRubricId(r.rubric_id);
    if (!parsed) continue;
    if (parsed.track && parsed.track !== want) continue;
    const trackSpecific = parsed.track !== '';
    const params = (r.params ?? {}) as Record<string, unknown>;

    for (const kw of stringList(params['keywords'])) {
      const k = normalizeText(kw);
      if (k.length >= 2 && text.includes(k)) {
        candidates.push({ size: parsed.size, via: 'keyword', matched: kw.trim(), rubricId: r.rubric_id, strength: k.length, trackSpecific });
      }
    }
    for (const ex of exampleList(params['examples'])) {
      const exTrack = normalizeTrack(ex.track);
      if (exTrack && exTrack !== want) continue;
      const e = normalizeText(ex.title);
      if (!e) continue;
      if (e === text) {
        candidates.push({ size: parsed.size, via: 'example', matched: ex.title.trim(), rubricId: r.rubric_id, strength: Number.MAX_SAFE_INTEGER, trackSpecific });
      } else if (e.length >= MIN_EXAMPLE_CONTAINS && text.includes(e)) {
        candidates.push({ size: parsed.size, via: 'example', matched: ex.title.trim(), rubricId: r.rubric_id, strength: e.length, trackSpecific });
      }
    }
  }

  if (!candidates.length) return null;
  candidates.sort(
    (a, b) =>
      b.strength - a.strength ||
      Number(b.trackSpecific) - Number(a.trackSpecific) ||
      SIZE_ORDER.indexOf(a.size) - SIZE_ORDER.indexOf(b.size),
  );
  const best = candidates[0];
  return { size: best.size, via: best.via, matched: best.matched, rubricId: best.rubricId };
}

/**
 * `base_md` ของเกณฑ์กลาง RUB-SIZE-* (ไม่มี/ไม่ถูกต้อง → ใช้ `fallback`)
 * ใช้เป็นเพดานของแต่ละขนาดตอนเทียบชั่วโมงประมาณ
 */
export function sizingBaseMd(
  rubrics: readonly SizingRubric[] | undefined,
  fallback: Record<SizingSizeKey, number>,
): Record<SizingSizeKey, number> {
  const out = { ...fallback };
  for (const r of rubrics ?? []) {
    if (!usable(r)) continue;
    const parsed = parseSizingRubricId(r.rubric_id);
    if (!parsed || parsed.track) continue;
    const md = Number((r.params as Record<string, unknown> | undefined)?.['base_md']);
    if (Number.isFinite(md) && md > 0) out[parsed.size] = md;
  }
  return out;
}

/** ขนาดจากชั่วโมงประมาณ: ขนาดแรกที่ `md <= base_md` ไม่เข้าเลย → XL */
export function sizeFromEstimateMd(md: number, baseMd: Record<SizingSizeKey, number>): SizingSizeKey {
  for (const size of ['XS', 'S', 'M', 'L'] as const) {
    if (md <= baseMd[size] + 1e-9) return size;
  }
  return 'XL';
}

/** ค่ากลางของ Estimate MD จากใบงานในอดีต — ใช้เป็นฐานเสนอ Estimate */
export interface EstimateHistory {
  /** key `${module}|${type}` */
  byModuleType: Map<string, { md: number; n: number }>;
  /** key `${type}|${track}` */
  byTypeTrack: Map<string, { md: number; n: number }>;
}

/** จำนวนใบขั้นต่ำต่อกลุ่มก่อนจะใช้ค่ากลางของกลุ่มนั้นเสนอ */
export const ESTIMATE_HISTORY_MIN_SAMPLES = 5;

function medianMd(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const md = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.round(md * 100) / 100;
}

/**
 * ค่ากลาง Estimate MD ต่อกลุ่ม (โปรเจกต์+ประเภท · ประเภท+สาย) จากใบที่มีชั่วโมงประมาณจริง
 * ไม่นับค่าที่ Lead ยืนยันจากข้อเสนอ (`estimateSource = 'lead'`) กันข้อเสนอวนกลับมาเป็นฐานของตัวเอง
 */
export function buildEstimateHistory(
  tickets: readonly { estimateMd: number; estimateSource?: string; module?: string; type?: string; track?: string }[],
  minSamples = ESTIMATE_HISTORY_MIN_SAMPLES,
): EstimateHistory {
  const moduleType = new Map<string, number[]>();
  const typeTrack = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, md: number) => {
    const list = map.get(key);
    if (list) list.push(md);
    else map.set(key, [md]);
  };
  for (const t of tickets) {
    if (!(t.estimateMd > 0) || t.estimateSource === 'lead' || !t.type) continue;
    if (t.module) push(moduleType, `${t.module}|${t.type}`, t.estimateMd);
    if (t.track) push(typeTrack, `${t.type}|${t.track}`, t.estimateMd);
  }
  const summarize = (map: Map<string, number[]>) =>
    new Map(
      [...map]
        .filter(([, v]) => v.length >= minSamples)
        .map(([k, v]) => [k, { md: medianMd(v), n: v.length }] as const),
    );
  return { byModuleType: summarize(moduleType), byTypeTrack: summarize(typeTrack) };
}

export type EstimateOffer =
  | { md: number; via: 'size' | 'suggested'; size: SizingSizeKey }
  | { md: number; via: 'history-module' | 'history-track'; n: number };

/**
 * Estimate MD ที่ระบบเสนอสำหรับใบงานเปิดที่ยังไม่มีชั่วโมงประมาณ ตามลำดับ:
 * 1) ขนาดจาก myProject/Lead → `base_md` ของขนาด · 2) ขนาดที่ระบบเสนอ → `base_md`
 * 3) ค่ากลางของใบโปรเจกต์+ประเภทเดียวกัน · 4) ค่ากลางของประเภท+สายเดียวกัน · ไม่มีเลย = ไม่เสนอ
 * เป็นค่าเสนอเท่านั้น — เข้าสูตรคะแนนเมื่อ Lead กดยืนยัน (`PATCH /api/work-items/:id/estimate`)
 */
export function suggestEstimateMd(
  t: {
    estimateMd: number;
    closed?: boolean;
    size: string;
    sizeSource?: SizeSource;
    suggestedSize?: string | null;
    module?: string;
    type?: string;
    track?: string;
  },
  baseMd: Record<SizingSizeKey, number>,
  history?: EstimateHistory,
): EstimateOffer | null {
  if (t.closed || t.estimateMd > 0) return null;
  const confirmed = t.sizeSource === 'cf' || t.sizeSource === 'lead';
  const raw = confirmed ? t.size : t.suggestedSize;
  const size = SIZE_ORDER.find((s) => s === raw);
  if (size && baseMd[size] > 0) return { md: baseMd[size], size, via: confirmed ? 'size' : 'suggested' };
  if (!history || !t.type) return null;
  const byModule = t.module ? history.byModuleType.get(`${t.module}|${t.type}`) : undefined;
  if (byModule && byModule.md > 0) return { md: byModule.md, via: 'history-module', n: byModule.n };
  const byTrack = t.track ? history.byTypeTrack.get(`${t.type}|${t.track}`) : undefined;
  if (byTrack && byTrack.md > 0) return { md: byTrack.md, via: 'history-track', n: byTrack.n };
  return null;
}

/** แสดงป้าย「ระบบเสนอ」เมื่อขนาดยังไม่ได้มาจาก myProject/Lead และข้อเสนอต่างจากขนาดตอนนี้ (หรือยังไม่ระบุขนาด) */
export function shouldOfferSuggestedSize(t: {
  size: string;
  sizeSource?: SizeSource;
  suggestedSize?: string | null;
}): boolean {
  if (!t.suggestedSize) return false;
  if (t.sizeSource !== 'estimate' && t.sizeSource !== 'none') return false;
  return t.sizeSource === 'none' || t.suggestedSize !== t.size;
}

/** ป้ายขนาดสำหรับตาราง/การ์ด: ใบงานที่ยังไม่มีขนาดจริงแสดง「ยังไม่ระบุ」แทน XS */
export function sizeDisplayLabel(t: { size: string; sizeSource?: SizeSource }): string {
  return t.sizeSource === 'none' ? 'ยังไม่ระบุ' : t.size;
}
