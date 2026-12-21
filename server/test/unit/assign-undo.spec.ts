import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { ASSIGN_UNDO_WINDOW_MS, assignUndoRefusal, type AssignUndoCheck } from '../../../shared/domain/assign-undo';

const NOW = Date.parse('2026-12-22T03:00:00Z');

function check(over: Partial<AssignUndoCheck> = {}): AssignUndoCheck {
  return {
    currentAssigneeId: 'dev1',
    expectedAssigneeId: 'dev1',
    closed: false,
    lastAssign: { actorId: 'lead1', assigneeId: 'dev1', atMs: NOW - 5_000 },
    writtenBack: false,
    callerId: 'lead1',
    nowMs: NOW,
    ...over,
  };
}

describe('assignUndoRefusal', () => {
  it('lets the person who just assigned take it back', () => {
    assert.equal(assignUndoRefusal(check()), null);
  });

  it('refuses a missing ticket', () => {
    assert.equal(assignUndoRefusal(check({ currentAssigneeId: null })), 'ไม่พบใบงาน');
  });

  it('refuses when the assignee is no longer the one being undone', () => {
    assert.match(assignUndoRefusal(check({ currentAssigneeId: 'dev2' }))!, /ผู้รับใบนี้เปลี่ยนไปแล้ว/);
    assert.match(assignUndoRefusal(check({ currentAssigneeId: '' }))!, /ผู้รับใบนี้เปลี่ยนไปแล้ว/);
    assert.match(assignUndoRefusal(check({ currentAssigneeId: '', expectedAssigneeId: '' }))!, /ผู้รับใบนี้เปลี่ยนไปแล้ว/);
  });

  it('refuses a closed ticket', () => {
    assert.match(assignUndoRefusal(check({ closed: true }))!, /ปิดแล้ว/);
  });

  it('is not a general unassign: only the caller own latest assignment', () => {
    assert.match(assignUndoRefusal(check({ lastAssign: null }))!, /เพิ่งทำเอง/);
    assert.match(assignUndoRefusal(check({ callerId: 'lead2' }))!, /เพิ่งทำเอง/);
    assert.match(
      assignUndoRefusal(check({ lastAssign: { actorId: 'lead1', assigneeId: 'dev2', atMs: NOW - 5_000 } }))!,
      /เพิ่งทำเอง/,
    );
  });

  it('refuses after the undo window', () => {
    const late = { actorId: 'lead1', assigneeId: 'dev1', atMs: NOW - ASSIGN_UNDO_WINDOW_MS - 1 };
    assert.match(assignUndoRefusal(check({ lastAssign: late }))!, /เลยเวลาเลิกทำ/);
    const edge = { actorId: 'lead1', assigneeId: 'dev1', atMs: NOW - ASSIGN_UNDO_WINDOW_MS };
    assert.equal(assignUndoRefusal(check({ lastAssign: edge })), null);
  });

  it('refuses once the assignee was written to myProject', () => {
    assert.match(assignUndoRefusal(check({ writtenBack: true }))!, /myProject/);
  });
});
