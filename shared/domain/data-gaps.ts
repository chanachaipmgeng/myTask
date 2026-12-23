import { hasMrData } from './mr-data';
import { lateOpeningState } from './late-opening';
import type { Ticket, WorkflowStatus } from './models';
import { missesProgrammer } from './ticket-owner';

/**
 * Ticket data gaps: fields the score depends on that were never filled in.
 *
 * The score formula tolerates missing data on purpose (no actual time → Accuracy is exempted,
 * no Ready-for-QA date → on-time falls back to the reply date), so a ticket can close with a full
 * score while its data is still empty. This module lists those gaps so people can check their own
 * tickets after the fact and fill them in on myProject.
 */
export type DataGapCode =
  | 'no-programmer'
  | 'no-estimate'
  | 'no-actual'
  | 'no-size'
  | 'no-first-due'
  | 'due-before-receipt'
  | 'no-qa-date'
  | 'late-opening'
  | 'no-mr'
  | 'bug-no-cause';

export type DataGapSeverity = 'high' | 'medium' | 'low';

export interface DataGap {
  code: DataGapCode;
  severity: DataGapSeverity;
  /** Short Thai label for chips and badges. */
  label: string;
  /** What is missing and how it changes the score, in plain Thai. */
  detail: string;
}

export const DATA_GAP_LABELS: Record<DataGapCode, string> = {
  'no-programmer': 'ไม่มี Programmer',
  'no-estimate': 'ไม่มีประมาณการ',
  'no-actual': 'ไม่ได้ลงเวลาใช้จริง',
  'no-size': 'ยังไม่ระบุขนาด',
  'no-first-due': 'ไม่มีวันส่งครั้งแรก',
  'due-before-receipt': 'วันส่งก่อนวันรับเรื่อง',
  'no-qa-date': 'ไม่มีวันส่งเข้า QA',
  'late-opening': 'เปิดย้อนหลัง รอยืนยัน',
  'no-mr': 'ไม่มีลิงก์ MR',
  'bug-no-cause': 'บั๊กไม่ระบุสาเหตุ',
};

/** Statuses where development is finished, so time and evidence should already be recorded. */
const DELIVERED_STATUSES: ReadonlySet<WorkflowStatus | string> = new Set([
  'Code Review',
  'Ready for QA',
  'In QA',
  'Done',
]);

function isDelivered(ticket: Ticket): boolean {
  return ticket.closed || DELIVERED_STATUSES.has(ticket.workflowStatus ?? '');
}

function isoDay(raw: unknown): string {
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw ?? '').slice(0, 10);
}

/** Every gap found on one ticket, most severe first. `mrLinked` is false while no repository is linked (see `hasMrData`). */
export function ticketDataGaps(ticket: Ticket, mrLinked = true): DataGap[] {
  const gaps: DataGap[] = [];
  const add = (code: DataGapCode, severity: DataGapSeverity, detail: string) =>
    gaps.push({ code, severity, label: DATA_GAP_LABELS[code], detail });
  const delivered = isDelivered(ticket);
  const spike = ticket.type === 'Spike';
  const started = ticket.closed || (ticket.workflowStatus ?? 'Backlog') !== 'Backlog';

  if (started && missesProgrammer(ticket)) {
    add(
      'no-programmer',
      'high',
      !ticket.closed
        ? 'เริ่มงานแล้วแต่ยังไม่ใส่ Programmer — ถ้าปิดแบบนี้ คะแนนจะเข้าคนที่ถือใบอยู่ (Assignee) แทนคนทำ'
        : ticket.assigneeId?.trim()
          ? 'ปิดแล้วแต่ไม่มี Programmer — คะแนนเข้าคนที่ถือใบคนสุดท้าย (Assignee) แทนคนทำ'
          : 'ปิดแล้วแต่ไม่มีทั้ง Programmer และ Assignee — ไม่มีใครได้คะแนนใบนี้',
    );
  }
  if (!(ticket.estimateMd > 0) && !spike) {
    add(
      'no-estimate',
      'high',
      ticket.closed && ticket.actualMd > 0
        ? 'ลงเวลาแล้วแต่ไม่มีประมาณการ — คะแนนความแม่นได้ 0'
        : 'ยังไม่กรอกชั่วโมงประมาณการ (Estimated time)',
    );
  }
  if (delivered && !(ticket.actualMd > 0)) {
    add(
      'no-actual',
      'high',
      ticket.closed
        ? 'ปิดแล้วแต่เวลาใช้จริง = 0 — คะแนนความแม่นได้เต็มแบบยกเว้นชั่วคราว ยังไม่สะท้อนงานจริง'
        : 'ส่งงานแล้วแต่ยังไม่ลงเวลา (Spent time)',
    );
  }
  if (ticket.sizeSource === 'none' && !(ticket.estimateMd > 0)) {
    add('no-size', 'medium', 'ไม่มีขนาดจาก myProject และไม่มีประมาณการให้คำนวณขนาด — ใช้ขนาดตั้งต้นคิดแต้ม');
  }
  const firstDue = isoDay(ticket.firstDueOn);
  const receipt = isoDay(ticket.receiptDate);
  if (!firstDue) {
    add('no-first-due', 'high', 'ไม่มีวันส่งครั้งแรก — คะแนนตรงเวลาไม่มีวันให้เทียบ');
  } else if (receipt && firstDue < receipt) {
    add(
      'due-before-receipt',
      'high',
      `วันส่งครั้งแรก ${firstDue} อยู่ก่อนวันรับเรื่อง ${receipt} — น่าจะกรอกวันผิดหรือได้วันมาจากใบเดิม`,
    );
  }
  if (ticket.closed && !isoDay(ticket.readyForQaAt)) {
    const delivered = isoDay(ticket.devDeliveredOn);
    add(
      'no-qa-date',
      'medium',
      delivered
        ? `ไม่มีวันย้ายเข้า Ready for QA — คะแนนตรงเวลาใช้วันตอบกลับ ${delivered} แทน`
        : 'ไม่มีวันย้ายเข้า Ready for QA และไม่มีวันตอบกลับ — วัดส่งตรงเวลาไม่ได้',
    );
  }
  if (lateOpeningState(ticket) === 'waiting') {
    const { sentOn, openedOn, conflicting } = ticket.lateOpening!;
    add(
      'late-opening',
      'medium',
      conflicting
        ? `วันส่งจริง ${sentOn} อยู่ก่อนวันรับเรื่อง — แก้วันที่ให้ถูก หรือให้หัวหน้ายืนยันวันส่ง`
        : `กรอกวันส่งจริง ${sentOn} ก่อนวันเปิดใบ ${openedOn} — คะแนนตรงเวลายังไม่ใช้วันนี้จนกว่าหัวหน้ายืนยัน`,
    );
  }
  if (mrLinked && delivered && !spike && !ticket.mrLink && !ticket.dodChecklist?.mrLinked) {
    add('no-mr', 'low', 'ยังไม่ผูก Merge Request — หลักฐานส่งมอบไม่ครบ');
  }
  if (ticket.closed && ticket.type === 'Bug-Fix' && !ticket.problemCause && !ticket.bugCause && !ticket.bugCauseDetail) {
    add('bug-no-cause', 'medium', 'ปิดบั๊กแล้วแต่ไม่ได้กรอกสาเหตุของปัญหา');
  }

  const rank: Record<DataGapSeverity, number> = { high: 0, medium: 1, low: 2 };
  return gaps.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export interface DataGapRow {
  ticket: Ticket;
  gaps: DataGap[];
  /** Highest severity among the gaps, or null when the ticket is complete. */
  worst: DataGapSeverity | null;
}

export interface DataGapSummary {
  rows: DataGapRow[];
  /** Tickets with a high or medium gap (low-only gaps such as a missing MR link do not count). */
  withGaps: number;
  /** Tickets with a high-severity gap. */
  high: number;
  /** Open tickets: no score until they close. */
  unscored: number;
  /** Closed tickets that got a score although a high-severity gap is open. */
  scoredWithGaps: number;
  byCode: Record<DataGapCode, number>;
}

/** `mrLinked`: some repository is linked. Pass it when `tickets` are only one person's. */
export function summarizeDataGaps(tickets: readonly Ticket[], mrLinked = hasMrData(tickets)): DataGapSummary {
  const byCode = Object.fromEntries(Object.keys(DATA_GAP_LABELS).map((k) => [k, 0])) as Record<DataGapCode, number>;
  let withGaps = 0;
  let high = 0;
  let unscored = 0;
  let scoredWithGaps = 0;
  const rows = tickets.map((ticket) => {
    const gaps = ticketDataGaps(ticket, mrLinked);
    const worst = gaps[0]?.severity ?? null;
    if (worst === 'high' || worst === 'medium') withGaps += 1;
    if (worst === 'high') {
      high += 1;
      if (ticket.closed) scoredWithGaps += 1;
    }
    if (!ticket.closed) unscored += 1;
    for (const g of gaps) byCode[g.code] += 1;
    return { ticket, gaps, worst };
  });
  return { rows, withGaps, high, unscored, scoredWithGaps, byCode };
}
