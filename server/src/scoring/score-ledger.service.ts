import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { THAI_TIME } from '../common/job-schedule';
import {
  FORMULA_VERSION,
  TicketScoreLedgerRow,
  buildTicketScoreLedger,
  rubricFingerprint,
} from '../../../shared/domain/score-ledger';
import { Ticket } from '../../../shared/domain/models';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../config';
import { listRubrics } from '../data/rubrics.repo';
import { listWorkItems } from '../data/work-items.repo';
import { Db, Queryable } from '../db/db.service';

export const SCORE_LEDGER_LOCK = 727103;

export interface ScoreLedgerRunResult {
  ok: true;
  formulaVersion: string;
  rubricVersion: string;
  tickets: number;
  changed: number;
  historyRows: number;
  removed: number;
}

interface StoredRow {
  ticket_id: string;
  total: string | null;
  formula_version: string;
  rubric_version: string;
  input_hash: string;
}

const CHUNK = 500;

/**
 * Keeps ticket_scores in step with work_items + rubric_registry (Enterprise P0 #1).
 * The server, not the browser, is the record of what each ticket scored and under which
 * formula/rubric version. Every change of total or version lands in ticket_score_history.
 */
@Injectable()
export class ScoreLedgerService implements OnApplicationBootstrap {
  private readonly log = new Logger(ScoreLedgerService.name);
  private lastSignature = '';

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!jobsEnabled(this.config)) {
      return;
    }
    // Fire and forget: a formula bump in a new release re-scores on first start.
    void this.refreshIfChanged('boot').catch((error) =>
      this.log.warn(`initial score ledger refresh failed: ${error instanceof Error ? error.message : error}`),
    );
  }

  /** Every 5 minutes: cheap change check, full recompute only when inputs moved. */
  @Cron('*/5 * * * *', THAI_TIME)
  async scheduledRefresh(): Promise<void> {
    if (!jobsEnabled(this.config)) {
      return;
    }
    try {
      await this.refreshIfChanged('schedule');
    } catch (error) {
      this.log.warn(`score ledger refresh failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  async refreshIfChanged(reason: string): Promise<ScoreLedgerRunResult | null> {
    const signature = await this.inputSignature();
    if (signature === this.lastSignature) {
      return null;
    }
    const result = await this.recompute(reason, null);
    if (result) {
      this.lastSignature = signature;
    }
    return result;
  }

  /** Recompute every ticket. Returns null when another instance holds the lock. */
  async recompute(reason: string, actorId: string | null): Promise<ScoreLedgerRunResult | null> {
    const outcome = await this.db.withAdvisoryLock(SCORE_LEDGER_LOCK, async () => {
      const [tickets, rubrics] = await Promise.all([listWorkItems(this.db), listRubrics(this.db)]);
      const ledger = buildTicketScoreLedger(tickets, rubrics);
      const rubricVersion = rubricFingerprint(rubrics);
      const stored = new Map(
        (
          await this.db.query<StoredRow>(
            'SELECT ticket_id, total::text AS total, formula_version, rubric_version, input_hash FROM ticket_scores',
          )
        ).map((row) => [row.ticket_id, row]),
      );

      const { changed, history } = diffLedger(ledger, stored, reason);
      const liveIds = new Set(ledger.map((row) => row.ticketId));
      const removedIds = [...stored.keys()].filter((id) => !liveIds.has(id));

      await this.db.tx(async (tx) => {
        for (let i = 0; i < changed.length; i += CHUNK) {
          await upsertScores(tx, changed.slice(i, i + CHUNK));
        }
        for (let i = 0; i < history.length; i += CHUNK) {
          await insertHistory(tx, history.slice(i, i + CHUNK));
        }
        if (removedIds.length > 0) {
          await tx.query('DELETE FROM ticket_scores WHERE ticket_id = ANY($1::text[])', [removedIds]);
        }
      });

      if (changed.length > 0 || removedIds.length > 0 || actorId) {
        await this.db.audit(actorId, 'score_ledger.recompute', null, {
          reason,
          formulaVersion: FORMULA_VERSION,
          rubricVersion,
          tickets: ledger.length,
          changed: changed.length,
          historyRows: history.length,
          removed: removedIds.length,
        });
      }
      return {
        ok: true as const,
        formulaVersion: FORMULA_VERSION,
        rubricVersion,
        tickets: ledger.length,
        changed: changed.length,
        historyRows: history.length,
        removed: removedIds.length,
      };
    });
    if (!outcome.acquired) {
      return null;
    }
    if (outcome.result.changed > 0) {
      this.log.log(
        `score ledger: ${outcome.result.changed}/${outcome.result.tickets} tickets updated (${reason})`,
      );
    }
    return outcome.result;
  }

  /** Cheap fingerprint of everything that can move a score. */
  private async inputSignature(): Promise<string> {
    const row = await this.db.one<{ w: string | null; c: string; r: string | null }>(
      `SELECT (SELECT max(updated_at)::text FROM work_items) AS w,
              (SELECT count(*)::text FROM work_items WHERE deleted_at IS NULL) AS c,
              (SELECT max(updated_at)::text FROM rubric_registry) AS r`,
    );
    return `${FORMULA_VERSION}|${row?.w ?? ''}|${row?.c ?? ''}|${row?.r ?? ''}`;
  }
}

type LedgerHistoryRow = TicketScoreLedgerRow & { previousTotal: number | null; reason: string };

/**
 * Re-scores one ticket right away, for actions whose whole point is the new score. Runs on the
 * caller's transaction so the score commits with the change; the 5-minute refresh covers the rest.
 */
export async function refreshTicketScore(db: Queryable, ticket: Ticket, reason: string): Promise<number | null> {
  const ledger = buildTicketScoreLedger([ticket], await listRubrics(db));
  const rows = await db.query<StoredRow>(
    `SELECT ticket_id, total::text AS total, formula_version, rubric_version, input_hash
       FROM ticket_scores WHERE ticket_id = $1`,
    [ticket.id],
  );
  const { changed, history } = diffLedger(ledger, new Map(rows.map((row) => [row.ticket_id, row])), reason);
  if (changed.length > 0) {
    await upsertScores(db, changed);
  }
  if (history.length > 0) {
    await insertHistory(db, history);
  }
  return ledger[0]?.total ?? null;
}

/** Rows whose inputs, formula or rubrics moved, and the history entries they call for. */
function diffLedger(
  ledger: readonly TicketScoreLedgerRow[],
  stored: ReadonlyMap<string, StoredRow>,
  reason: string,
): { changed: TicketScoreLedgerRow[]; history: LedgerHistoryRow[] } {
  const changed: TicketScoreLedgerRow[] = [];
  const history: LedgerHistoryRow[] = [];
  for (const row of ledger) {
    const prev = stored.get(row.ticketId);
    const prevTotal = prev?.total == null ? null : Number(prev.total);
    const sameVersions =
      prev?.formula_version === row.formulaVersion && prev?.rubric_version === row.rubricVersion;
    if (prev && sameVersions && prev.input_hash === row.inputHash) {
      continue;
    }
    changed.push(row);
    const totalMoved = !prev || !sameTotal(prevTotal, row.total);
    if (totalMoved || !sameVersions) {
      history.push({
        ...row,
        previousTotal: prevTotal,
        reason: !prev ? `${reason}:new` : !sameVersions ? `${reason}:version` : `${reason}:input`,
      });
    }
  }
  return { changed, history };
}

function sameTotal(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < 0.005;
}

async function upsertScores(db: Queryable, rows: readonly TicketScoreLedgerRow[]): Promise<void> {
  const payload = rows.map((row) => ({
    ticket_id: row.ticketId,
    assignee_id: row.assigneeId,
    closed: row.closed,
    total: row.total,
    score: row.score,
    formula_version: row.formulaVersion,
    rubric_version: row.rubricVersion,
    input_hash: row.inputHash,
  }));
  await db.query(
    `INSERT INTO ticket_scores (ticket_id, assignee_id, closed, total, score, formula_version, rubric_version, input_hash, computed_at)
     SELECT x.ticket_id, x.assignee_id, x.closed, x.total, x.score, x.formula_version, x.rubric_version, x.input_hash, now()
       FROM jsonb_to_recordset($1::jsonb) AS x(
         ticket_id text, assignee_id text, closed boolean, total numeric, score jsonb,
         formula_version text, rubric_version text, input_hash text)
       JOIN work_items w ON w.id = x.ticket_id
     ON CONFLICT (ticket_id) DO UPDATE SET
       assignee_id = EXCLUDED.assignee_id,
       closed = EXCLUDED.closed,
       total = EXCLUDED.total,
       score = EXCLUDED.score,
       formula_version = EXCLUDED.formula_version,
       rubric_version = EXCLUDED.rubric_version,
       input_hash = EXCLUDED.input_hash,
       computed_at = now()`,
    [JSON.stringify(payload)],
  );
}

async function insertHistory(
  db: Queryable,
  rows: readonly LedgerHistoryRow[],
): Promise<void> {
  const payload = rows.map((row) => ({
    ticket_id: row.ticketId,
    assignee_id: row.assigneeId,
    previous_total: row.previousTotal,
    total: row.total,
    score: row.score,
    formula_version: row.formulaVersion,
    rubric_version: row.rubricVersion,
    input_hash: row.inputHash,
    reason: row.reason,
  }));
  await db.query(
    `INSERT INTO ticket_score_history (
       ticket_id, assignee_id, previous_total, total, score, formula_version, rubric_version, input_hash, reason)
     SELECT x.ticket_id, x.assignee_id, x.previous_total, x.total, x.score, x.formula_version,
            x.rubric_version, x.input_hash, x.reason
       FROM jsonb_to_recordset($1::jsonb) AS x(
         ticket_id text, assignee_id text, previous_total numeric, total numeric, score jsonb,
         formula_version text, rubric_version text, input_hash text, reason text)`,
    [JSON.stringify(payload)],
  );
}
