import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { closedWindowStart } from '../../../shared/domain/closed-window';
import { todayInBangkok } from '../../../shared/domain/workflow';
import type { Person } from '../../../shared/domain/models';
import { FORMULA_VERSION, rubricFingerprint, scoreOptionsFromRubrics } from '../../../shared/domain/score-ledger';
import { PersonScore, indexTicketsByPerson, scorePersonIndexed } from '../../../shared/domain/scoring';
import { TtlCache } from '../common/ttl-cache';
import { APP_CONFIG, AppConfig } from '../config';
import { listLeaves } from '../data/multi-team.repo';
import { listRubrics } from '../data/rubrics.repo';
import { getSettings } from '../data/settings.repo';
import { MAX_WORKSPACE_ROWS, listWorkItemsForWorkspace } from '../data/work-items.repo';
import { Db } from '../db/db.service';

export interface PeopleScores {
  scores: ReadonlyMap<string, PersonScore>;
  rubricVersion: string;
  ticketCount: number;
  truncated: boolean;
}

/** Longest stretch of scoring before other requests get a turn. */
const YIELD_AFTER_MS = 20;

/**
 * Person scores over the tickets closed this year for the whole organisation, computed once per state of the
 * data. Callers pick the people they may see: the score of a person must not depend on who is
 * looking (review and QA credit comes from tickets of other teams as well).
 */
@Injectable()
export class PeopleScoresService {
  private readonly log = new Logger(PeopleScoresService.name);
  /** Keyed by the data itself, so the TTL only frees memory. */
  private readonly cache = new TtlCache<PeopleScores>(60 * 60_000, 2);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async scores(people: readonly Person[]): Promise<PeopleScores> {
    const [settings, rubrics, leaves, signature] = await Promise.all([
      getSettings(this.db),
      listRubrics(this.db),
      listLeaves(this.db),
      this.ticketSignature(),
    ]);
    const rubricVersion = rubricFingerprint(rubrics);
    const closedSince = closedWindowStart(todayInBangkok());
    const inputs = {
      closedSince,
      signature,
      formula: FORMULA_VERSION,
      rubricVersion,
      weights: settings.trackWeights,
      leaves: leaves.map((l) => [l.userId, l.leaveDate, l.deductMd]),
      people: people.map((p) => [p.id, p.track, p.plannedMd]),
    };
    const key = createHash('sha1').update(JSON.stringify(inputs)).digest('hex');

    return this.cache.getOrSet(key, async () => {
      const ids = people.map((p) => p.id);
      const { tickets, truncated } = await listWorkItemsForWorkspace(this.db, {
        mode: this.config.openproject.teamStaging === 'rd' ? 'rd' : 'all',
        activePeopleIds: ids,
        allowedAssigneeIds: ids,
        closedSince,
        openWithinDays: 365,
        maxRows: MAX_WORKSPACE_ROWS,
      });
      if (truncated) {
        this.log.warn(`person scores use only the first ${MAX_WORKSPACE_ROWS} tickets of the window`);
      }
      const index = indexTicketsByPerson(tickets);
      // Leave comes off each person's plan quota for the same period.
      const options = { ...scoreOptionsFromRubrics(rubrics), leaves };
      const scores = new Map<string, PersonScore>();
      let sliceStart = Date.now();
      for (const person of people) {
        scores.set(person.id, scorePersonIndexed(person, index, settings.trackWeights, options));
        if (Date.now() - sliceStart > YIELD_AFTER_MS) {
          await new Promise((resolve) => setImmediate(resolve));
          sliceStart = Date.now();
        }
      }
      return { scores, rubricVersion, ticketCount: tickets.length, truncated };
    });
  }

  /**
   * Changes when any ticket is added, edited or deleted. The sum catches a long sync that commits
   * rows stamped earlier than the newest edit; the day moves the open-ticket window.
   */
  private async ticketSignature(): Promise<string> {
    const row = await this.db.one<{ sig: string }>(
      `SELECT concat_ws('|', CURRENT_DATE, count(*), max(updated_at), sum(extract(epoch FROM updated_at))) AS sig
         FROM work_items WHERE deleted_at IS NULL`,
    );
    return row?.sig ?? '';
  }
}
