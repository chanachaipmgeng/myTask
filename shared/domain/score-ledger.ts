import { Ticket } from './models';
import { RubricDefinition } from './rubrics';
import { ScoreTicketOptions, TicketScore, scoreTicket } from './scoring';

/**
 * Score Ledger — the server-authoritative record of ticket scores (Enterprise P0 #1).
 *
 * Bump FORMULA_VERSION whenever scoring.ts changes in a way that can move a total.
 * `npm run verify` locks the reference numbers; this constant labels which formula
 * produced each stored score so old results stay explainable after a change.
 */
export const FORMULA_VERSION = 'f2026.12.2';

export interface TicketScoreLedgerRow {
  ticketId: string;
  assigneeId: string;
  closed: boolean;
  total: number | null;
  score: TicketScore;
  formulaVersion: string;
  rubricVersion: string;
  /** Fingerprint of the whole ticket — changes whenever any input to scoreTicket could change. */
  inputHash: string;
}

/**
 * rubric_id to definition. The one map both the web app (ScorecardService.setRubrics) and the
 * server use, so their totals cannot drift. Matches existing behaviour: every registry row counts.
 */
export function rubricMap(rubrics: readonly RubricDefinition[]): Record<string, RubricDefinition> {
  const map: Record<string, RubricDefinition> = {};
  for (const rubric of rubrics) {
    map[rubric.rubric_id] = rubric;
  }
  return map;
}

export function scoreOptionsFromRubrics(rubrics: readonly RubricDefinition[]): ScoreTicketOptions | undefined {
  const map = rubricMap(rubrics);
  return Object.keys(map).length > 0 ? { rubrics: map } : undefined;
}

/**
 * Deterministic fingerprint of the active rubric set (ids, versions, params).
 * Any edit to a rubric's params changes this, even if the editor forgot to bump `version`.
 */
export function rubricFingerprint(rubrics: readonly RubricDefinition[]): string {
  const active = Object.values(rubricMap(rubrics))
    .map((r) => ({ id: r.rubric_id, v: r.version, p: scoringParams(r.params) }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return `r-${fnv1a(stableStringify(active))}`;
}

/** ตัวอย่าง/คำสำคัญเป็นเอกสารอ้างอิง ไม่มีผลกับคะแนน — ไม่นับในลายนิ้วมือเกณฑ์ */
const NON_SCORING_PARAM_KEYS = new Set(['examples', 'keywords']);

function scoringParams(params: unknown): unknown {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return params;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (!NON_SCORING_PARAM_KEYS.has(key)) {
      out[key] = value;
    }
  }
  return out;
}

export function ticketInputHash(ticket: Ticket): string {
  return `t-${fnv1a(stableStringify(ticket))}`;
}

export function buildTicketScoreLedger(
  tickets: readonly Ticket[],
  rubrics: readonly RubricDefinition[],
): TicketScoreLedgerRow[] {
  const options = scoreOptionsFromRubrics(rubrics);
  const rubricVersion = rubricFingerprint(rubrics);
  return tickets.map((ticket) => {
    const score = scoreTicket(ticket, options);
    return {
      ticketId: ticket.id,
      assigneeId: ticket.assigneeId ?? '',
      closed: Boolean(ticket.closed),
      total: score.total,
      score,
      formulaVersion: FORMULA_VERSION,
      rubricVersion,
      inputHash: ticketInputHash(ticket),
    };
  });
}

export interface ScoreParityMismatch {
  ticketId: string;
  serverTotal: number | null;
  clientTotal: number | null;
}

/** Compares server ledger totals with totals computed elsewhere (e.g. the browser). */
export function compareScoreTotals(
  server: ReadonlyArray<Pick<TicketScoreLedgerRow, 'ticketId' | 'total'>>,
  client: ReadonlyMap<string, number | null>,
  tolerance = 0.001,
): ScoreParityMismatch[] {
  const out: ScoreParityMismatch[] = [];
  for (const row of server) {
    if (!client.has(row.ticketId)) continue;
    const clientTotal = client.get(row.ticketId) ?? null;
    const same =
      row.total === clientTotal ||
      (row.total !== null && clientTotal !== null && Math.abs(row.total - clientTotal) <= tolerance);
    if (!same) out.push({ ticketId: row.ticketId, serverTotal: row.total, clientTotal });
  }
  return out;
}

/** JSON.stringify with sorted object keys, so equal values always hash the same. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** 64-bit FNV-1a as 16 hex chars. Pure TS so the browser and Node agree. */
export function fnv1a(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193 + 0x1000) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
