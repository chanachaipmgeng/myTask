import type { PersonIndexParams, RubricDefinition } from './rubrics';
import { INDEX_TARGET, SPIKE_RATIO_MAX, SPIKE_RATIO_MIN, type TrackWeights } from './scoring';

/**
 * P22-2: ดัชนีรายคนมีแหล่งเดียว
 * - น้ำหนักที่ใช้คิดจริง = `settings.trackWeights.research` (หน้า「โควตา & น้ำหนัก」)
 * - เป้าหมาย / ช่วงสัดส่วน Spike = `INDEX_TARGET` / `SPIKE_RATIO_*` ใน `scoring.ts`
 * - เกณฑ์ PERSON_INDEX (RUB-IDX-RD) จึงแก้ไม่ได้ — แสดงค่าจริงข้างบนแบบอ่านอย่างเดียว
 */
export const INDEX_WEIGHTS_SOURCE_LABEL = 'สิทธิ์ RBAC & ตั้งค่า → โควตา & น้ำหนัก';

/** เกณฑ์ที่แก้ไม่ได้จากหน้าเกณฑ์คะแนน เพราะค่าจริงอยู่ที่อื่น */
export function isReadOnlyRubric(r: Pick<RubricDefinition, 'rubric_id'> & { category?: string | null }): boolean {
  return r.category === 'PERSON_INDEX' || /^RUB-IDX-/i.test(String(r.rubric_id ?? '').trim());
}

/** ค่าของ RUB-IDX-RD ที่ตรงกับสูตรจริง: dod/spike/outcome/review → dod/spike/quota/quality (สัดส่วน 0–1) */
export function rdIndexParamsFromWeights(weights: TrackWeights): PersonIndexParams {
  const r = weights.research;
  return {
    dod_weight: r.dod,
    spike_weight: r.spike,
    quota_weight: r.outcome,
    quality_weight: r.review,
    target_score: INDEX_TARGET,
    spike_band_min: Math.round(SPIKE_RATIO_MIN * 100),
    spike_band_max: Math.round(SPIKE_RATIO_MAX * 100),
  };
}

/** แทน params ของเกณฑ์ดัชนีด้วยค่าจริง (ใช้ตอนส่งรายการเกณฑ์ให้หน้าเว็บ) */
export function withLiveIndexParams<T extends Pick<RubricDefinition, 'rubric_id' | 'params'> & { category?: string }>(
  rubrics: readonly T[],
  weights: TrackWeights,
): T[] {
  const live = rdIndexParamsFromWeights(weights) as unknown as Record<string, unknown>;
  return rubrics.map((r) =>
    r.rubric_id === 'RUB-IDX-RD' ? { ...r, params: { ...(r.params as Record<string, unknown>), ...live } } : r,
  );
}
