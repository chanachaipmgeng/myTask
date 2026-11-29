/** ความเห็นผู้ใช้สำหรับปรับปรุงระบบ — ไม่เข้าสูตรคะแนนและไม่เกี่ยวกับขอทบทวนคะแนน */

export const FEEDBACK_KINDS = ['problem', 'suggestion', 'question'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_STATUSES = ['new', 'read', 'closed'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_KIND_LABEL: Record<FeedbackKind, string> = {
  problem: 'ปัญหา',
  suggestion: 'ข้อเสนอ',
  question: 'คำถาม',
};

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  new: 'ใหม่',
  read: 'อ่านแล้ว',
  closed: 'ปิดแล้ว',
};

export const MAX_FEEDBACK_MESSAGE = 4000;
export const MAX_FEEDBACK_ROUTE = 500;

export interface UserFeedback {
  id: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  message: string;
  route: string;
  personId: string;
  personName: string;
  createdAt: string;
  updatedAt: string;
}

export function isFeedbackKind(value: unknown): value is FeedbackKind {
  return typeof value === 'string' && (FEEDBACK_KINDS as readonly string[]).includes(value);
}

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === 'string' && (FEEDBACK_STATUSES as readonly string[]).includes(value);
}

export function normalizeFeedbackMessage(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > MAX_FEEDBACK_MESSAGE) return null;
  return text;
}

/** เก็บเฉพาะ path ในแอป ไม่รับ URL ภายนอก */
export function isSafeAppRoute(route: string): boolean {
  return (
    route.startsWith('/') &&
    !route.startsWith('//') &&
    !route.includes('\\') &&
    !route.includes('://') &&
    !/[\u0000-\u001F\u007F]/.test(route)
  );
}

export function normalizeFeedbackRoute(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/[\u0000-\u001F\u007F]/g, '');
  if (!text) return null;
  const clipped = text.length > MAX_FEEDBACK_ROUTE ? text.slice(0, MAX_FEEDBACK_ROUTE) : text;
  return isSafeAppRoute(clipped) ? clipped : null;
}

const BANGKOK_TIME = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatFeedbackTime(raw: string | null | undefined): string {
  if (!raw) return '—';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '—';
  return `${BANGKOK_TIME.format(date)} น.`;
}
