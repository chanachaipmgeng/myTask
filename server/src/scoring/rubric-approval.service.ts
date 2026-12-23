import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { THAI_TIME } from '../common/job-schedule';
import { RubricDefinition } from '../../../shared/domain/rubrics';
import { isReadOnlyRubric } from '../../../shared/domain/index-rubric';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../config';
import { getRubric, updateRubric } from '../data/rubrics.repo';
import { Db } from '../db/db.service';
import { NotificationsService } from '../notifications/notifications.service';

export type RubricChangeStatus = 'pending' | 'approved' | 'applied' | 'rejected' | 'cancelled';

export interface RubricChangeRequest {
  id: number;
  rubricId: string;
  kind: 'create' | 'update';
  proposed: Partial<RubricDefinition>;
  before: RubricDefinition | null;
  reason: string;
  effectiveFrom: string | null;
  status: RubricChangeStatus;
  proposedBy: string;
  proposedByName: string | null;
  proposedAt: string;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedAt: string | null;
}

interface Row {
  id: string;
  rubric_id: string;
  kind: 'create' | 'update';
  proposed: Partial<RubricDefinition>;
  before: RubricDefinition | null;
  reason: string;
  effective_from: string | null;
  status: RubricChangeStatus;
  proposed_by: string;
  proposed_by_name: string | null;
  proposed_at: Date | string;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | string | null;
  decision_note: string | null;
  applied_at: Date | string | null;
}

const iso = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? v.toISOString() : String(v);

function fromRow(r: Row): RubricChangeRequest {
  return {
    id: Number(r.id),
    rubricId: r.rubric_id,
    kind: r.kind,
    proposed: r.proposed,
    before: r.before,
    reason: r.reason,
    effectiveFrom: r.effective_from,
    status: r.status,
    proposedBy: r.proposed_by,
    proposedByName: r.proposed_by_name,
    proposedAt: iso(r.proposed_at)!,
    decidedBy: r.decided_by,
    decidedByName: r.decided_by_name,
    decidedAt: iso(r.decided_at),
    decisionNote: r.decision_note,
    appliedAt: iso(r.applied_at),
  };
}

const SELECT = `SELECT c.*, pp.nickname AS proposed_by_name, pd.nickname AS decided_by_name
  FROM rubric_change_requests c
  LEFT JOIN people pp ON pp.id = c.proposed_by
  LEFT JOIN people pd ON pd.id = c.decided_by`;

/** Fingerprint used to detect that a rubric changed after a request was proposed. */
function stamp(r: RubricDefinition | null): string {
  if (!r) return 'none';
  return JSON.stringify([r.params, r.title, r.is_active, r.applicable_track, r.category, iso(r.updated_at ?? null)]);
}

/**
 * Maker-checker for scoring rubrics (Enterprise P2 #15). When approval is required, admins
 * propose rubric changes and a *different* admin approves or rejects them.
 */
@Injectable()
export class RubricApprovalService {
  private readonly log = new Logger(RubricApprovalService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  get approvalRequired(): boolean {
    return this.config.rubricRequireApproval;
  }

  async list(status?: RubricChangeStatus | 'open'): Promise<RubricChangeRequest[]> {
    const where =
      status === 'open'
        ? `WHERE c.status IN ('pending', 'approved')`
        : status
          ? `WHERE c.status = $1`
          : '';
    const rows = await this.db.query<Row>(
      `${SELECT} ${where} ORDER BY c.id DESC LIMIT 200`,
      status && status !== 'open' ? [status] : [],
    );
    return rows.map(fromRow);
  }

  async propose(input: {
    kind: 'create' | 'update';
    rubricId: string;
    patch: Partial<RubricDefinition>;
    reason?: string;
    effectiveFrom?: string | null;
    actorId: string;
  }): Promise<RubricChangeRequest> {
    const rubricId = input.rubricId.trim();
    if (!rubricId) throw new BadRequestException('Rubric ID is required');
    const effectiveFrom = input.effectiveFrom?.trim() || null;
    if (effectiveFrom) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new BadRequestException('effectiveFrom must be YYYY-MM-DD');
      }
      if (effectiveFrom < todayInBangkok()) {
        throw new BadRequestException('ย้อนหลังไม่ได้: วันที่มีผลต้องเป็นวันนี้หรือหลังจากนี้');
      }
    }
    const before = await getRubric(this.db, rubricId);
    if (input.kind === 'update' && !before) throw new NotFoundException('Rubric not found');
    if (isReadOnlyRubric({ rubric_id: rubricId, category: input.patch.category ?? before?.category })) {
      throw new BadRequestException('เกณฑ์ดัชนีรายคนอ่านอย่างเดียว — แก้น้ำหนักที่หน้าโควตา & น้ำหนัก');
    }
    const { rubric_id: _ignored, updated_at: _u, updated_by: _b, ...patch } = input.patch as RubricDefinition;
    try {
      const rows = await this.db.query<{ id: string }>(
        `INSERT INTO rubric_change_requests (rubric_id, kind, proposed, before, reason, effective_from, proposed_by)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7) RETURNING id`,
        [
          rubricId,
          input.kind,
          JSON.stringify(patch),
          before ? JSON.stringify(before) : null,
          (input.reason ?? '').trim().slice(0, 1000),
          effectiveFrom,
          input.actorId,
        ],
      );
      await this.db.audit(input.actorId, 'rubric.change_proposed', rubricId, {
        requestId: Number(rows[0]!.id),
        kind: input.kind,
        effectiveFrom,
        params: patch.params,
      });
      // P22-3: another admin has to approve it, so tell them.
      await this.notifications?.rubricChangeProposed({
        requestId: Number(rows[0]!.id),
        rubricId,
        kind: input.kind,
        proposedBy: input.actorId,
        reason: input.reason,
      });
      return this.get(Number(rows[0]!.id));
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('เกณฑ์นี้มีคำขอแก้ไขที่ยังไม่ปิดอยู่แล้ว อนุมัติ ปฏิเสธ หรือยกเลิกคำขอเดิมก่อน');
      }
      throw error;
    }
  }

  async approve(id: number, actorId: string, note?: string): Promise<RubricChangeRequest> {
    const req = await this.get(id);
    if (req.status !== 'pending') throw new ConflictException(`คำขอนี้อยู่ในสถานะ ${req.status} แล้ว`);
    if (req.proposedBy === actorId) {
      throw new ForbiddenException('ผู้เสนอการแก้ไขอนุมัติคำขอของตัวเองไม่ได้ ต้องให้ผู้ดูแลอีกคนอนุมัติ');
    }
    const current = await getRubric(this.db, req.rubricId);
    if (stamp(current) !== stamp(req.before) && req.kind === 'update') {
      throw new ConflictException('เกณฑ์ถูกเปลี่ยนหลังจากเสนอคำขอนี้ กรุณาปฏิเสธแล้วเสนอใหม่จากค่าปัจจุบัน');
    }
    const updated = await this.db.query<{ id: string }>(
      `UPDATE rubric_change_requests
          SET status = 'approved', decided_by = $2, decided_at = now(), decision_note = $3
        WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, actorId, (note ?? '').trim().slice(0, 1000) || null],
    );
    if (updated.length === 0) throw new ConflictException('คำขอนี้ถูกตัดสินไปแล้ว');
    await this.db.audit(actorId, 'rubric.change_approved', req.rubricId, { requestId: id, effectiveFrom: req.effectiveFrom });
    if (!req.effectiveFrom || req.effectiveFrom <= todayInBangkok()) {
      await this.apply(id);
    }
    return this.get(id);
  }

  async reject(id: number, actorId: string, note?: string): Promise<RubricChangeRequest> {
    const req = await this.get(id);
    if (req.proposedBy === actorId) {
      throw new ForbiddenException('ผู้เสนอยกเลิกคำขอของตัวเองได้ แต่ปฏิเสธไม่ได้');
    }
    return this.close(id, req, 'rejected', actorId, note, 'rubric.change_rejected', ['pending', 'approved']);
  }

  async cancel(id: number, actorId: string): Promise<RubricChangeRequest> {
    const req = await this.get(id);
    if (req.proposedBy !== actorId) throw new ForbiddenException('ยกเลิกได้เฉพาะคำขอของตัวเอง');
    return this.close(id, req, 'cancelled', null, undefined, 'rubric.change_cancelled', ['pending']);
  }

  /** Hourly: apply approved requests whose effective date has arrived. */
  @Cron('7 * * * *', THAI_TIME)
  async applyDue(): Promise<number> {
    if (!jobsEnabled(this.config)) return 0;
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM rubric_change_requests
        WHERE status = 'approved' AND (effective_from IS NULL OR effective_from <= $1::date)
        ORDER BY id`,
      [todayInBangkok()],
    );
    for (const row of due) {
      try {
        await this.apply(Number(row.id));
      } catch (error) {
        this.log.warn(`rubric change #${row.id} not applied: ${error instanceof Error ? error.message : error}`);
      }
    }
    return due.length;
  }

  private async apply(id: number): Promise<void> {
    const req = await this.get(id);
    if (req.status !== 'approved') return;
    const claimed = await this.db.query<{ id: string }>(
      `UPDATE rubric_change_requests SET status = 'applied', applied_at = now()
        WHERE id = $1 AND status = 'approved' RETURNING id`,
      [id],
    );
    if (claimed.length === 0) return;
    const rubric = await updateRubric(this.db, req.rubricId, req.proposed, req.decidedBy);
    await this.db.audit(req.decidedBy, req.kind === 'create' ? 'rubric.create' : 'rubric.update', req.rubricId, {
      requestId: id,
      proposedBy: req.proposedBy,
      approvedBy: req.decidedBy,
      title: rubric?.title,
      params: rubric?.params,
    });
  }

  private async close(
    id: number,
    req: RubricChangeRequest,
    status: 'rejected' | 'cancelled',
    actorId: string | null,
    note: string | undefined,
    action: string,
    from: RubricChangeStatus[],
  ): Promise<RubricChangeRequest> {
    if (!from.includes(req.status)) throw new ConflictException(`คำขอนี้อยู่ในสถานะ ${req.status} แล้ว`);
    await this.db.query(
      `UPDATE rubric_change_requests
          SET status = $2, decided_by = COALESCE($3, decided_by), decided_at = now(), decision_note = $4
        WHERE id = $1`,
      [id, status, actorId, (note ?? '').trim().slice(0, 1000) || null],
    );
    await this.db.audit(actorId ?? req.proposedBy, action, req.rubricId, { requestId: id, note: note ?? null });
    return this.get(id);
  }

  async get(id: number): Promise<RubricChangeRequest> {
    const rows = await this.db.query<Row>(`${SELECT} WHERE c.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('change request not found');
    return fromRow(rows[0]);
  }
}
