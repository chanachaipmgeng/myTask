import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FEEDBACK_KIND_LABEL,
  FEEDBACK_STATUS_LABEL,
  formatFeedbackTime,
  isFeedbackKind,
  isFeedbackStatus,
  normalizeFeedbackMessage,
  normalizeFeedbackRoute,
} from '../../../shared/domain/feedback';

describe('user feedback', () => {
  it('accepts problem, suggestion, and question only', () => {
    assert.equal(isFeedbackKind('problem'), true);
    assert.equal(isFeedbackKind('suggestion'), true);
    assert.equal(isFeedbackKind('question'), true);
    assert.equal(isFeedbackKind('dispute'), false);
    assert.equal(isFeedbackKind(''), false);
    assert.equal(FEEDBACK_KIND_LABEL.problem, 'ปัญหา');
    assert.equal(FEEDBACK_KIND_LABEL.suggestion, 'ข้อเสนอ');
    assert.equal(FEEDBACK_KIND_LABEL.question, 'คำถาม');
  });

  it('accepts new, read, and closed only', () => {
    assert.equal(isFeedbackStatus('new'), true);
    assert.equal(isFeedbackStatus('read'), true);
    assert.equal(isFeedbackStatus('closed'), true);
    assert.equal(isFeedbackStatus('APPROVED'), false);
    assert.equal(FEEDBACK_STATUS_LABEL.closed, 'ปิดแล้ว');
  });

  it('trims messages and rejects blank or oversized text', () => {
    assert.equal(normalizeFeedbackMessage('  ช่วยปรับปุ่ม  '), 'ช่วยปรับปุ่ม');
    assert.equal(normalizeFeedbackMessage('   '), null);
    assert.equal(normalizeFeedbackMessage(12), null);
    assert.equal(normalizeFeedbackMessage('ก'.repeat(4001)), null);
    assert.equal(normalizeFeedbackMessage('ก'.repeat(4000))?.length, 4000);
  });

  it('keeps the open in-app route and drops external urls', () => {
    assert.equal(normalizeFeedbackRoute('/work/board?week=1'), '/work/board?week=1');
    assert.equal(normalizeFeedbackRoute('  /me  '), '/me');
    assert.equal(normalizeFeedbackRoute('https://example.com'), null);
    assert.equal(normalizeFeedbackRoute('//evil.example'), null);
    assert.equal(normalizeFeedbackRoute('work/board'), null);
    assert.equal(normalizeFeedbackRoute('/me/' + 'a'.repeat(600))?.length, 500);
  });

  it('formats the stored time in Asia/Bangkok', () => {
    assert.equal(formatFeedbackTime('2026-11-29T05:08:00.000Z'), '29 พ.ย. 2569 12:08 น.');
    assert.equal(formatFeedbackTime(''), '—');
  });
});
