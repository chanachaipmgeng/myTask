/**
 * Undo of a queue assignment («รับข้อเสนอ» → «เลิกทำ» in the toast).
 *
 * Accepting a proposal assigns the ticket in one click. Undo is not a general "unassign": it
 * only takes back the assignment the same person made a moment ago, and only while nothing
 * outside the scorecard depends on it.
 */

/** How long after the assignment the undo is still accepted. The toast offers it for a few seconds. */
export const ASSIGN_UNDO_WINDOW_MS = 10 * 60 * 1000;

export interface AssignUndoCheck {
  /** Assignee the ticket has now ('' when unassigned), or null when the ticket does not exist. */
  currentAssigneeId: string | null;
  /** Assignee the caller expects to remove. */
  expectedAssigneeId: string;
  closed: boolean;
  /** Latest assignment of this ticket in the audit log. */
  lastAssign: { actorId: string | null; assigneeId: string; atMs: number } | null;
  /** The assignee was written to myProject after that assignment. */
  writtenBack: boolean;
  callerId: string;
  nowMs: number;
}

/** Thai reason the undo is refused, or null when it may proceed. */
export function assignUndoRefusal(check: AssignUndoCheck): string | null {
  if (check.currentAssigneeId === null) return 'ไม่พบใบงาน';
  if (!check.expectedAssigneeId || check.currentAssigneeId !== check.expectedAssigneeId) {
    return 'ผู้รับใบนี้เปลี่ยนไปแล้ว จึงเลิกทำไม่ได้';
  }
  if (check.closed) return 'ใบนี้ปิดแล้ว จึงเลิกทำไม่ได้';
  const last = check.lastAssign;
  if (!last || last.assigneeId !== check.expectedAssigneeId || last.actorId !== check.callerId) {
    return 'เลิกทำได้เฉพาะการมอบหมายที่คุณเพิ่งทำเอง';
  }
  if (check.nowMs - last.atMs > ASSIGN_UNDO_WINDOW_MS) {
    return 'เลยเวลาเลิกทำแล้ว (เลิกทำได้ภายใน 10 นาทีหลังมอบหมาย)';
  }
  if (check.writtenBack) {
    return 'ผู้รับถูกเขียนกลับ myProject แล้ว จึงเลิกทำจากที่นี่ไม่ได้ — แก้ผู้รับใน myProject';
  }
  return null;
}
