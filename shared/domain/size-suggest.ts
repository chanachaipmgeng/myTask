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
