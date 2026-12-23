import { Ticket } from './models';
import { evaluatePolicySla } from './policy-sla';
import { formatMd, roundMd } from './scoring';
import { todayInBangkok } from './workflow';
import { displayDate } from './date-display';

export const COMMITTED_WEEK_DAYS = 5;
export const OVERRUN_LIMIT = 1.5;

export interface TicketAlert {
  id: string;
  ticketId: string;
  kind: 'deadline' | 'overrun' | 'policy-alert' | 'policy-breach';
  message: string;
  shortLabel: string;
}

/** Which alert kinds are on. policyAlert / policyBreach follow `deadline` when not set (settings saved before P22-3). */
export interface AlertKindRules {
  deadline: boolean;
  overrun: boolean;
  policyAlert?: boolean;
  policyBreach?: boolean;
}

export function alertKindEnabled(kind: TicketAlert['kind'], rules: AlertKindRules): boolean {
  switch (kind) {
    case 'overrun':
      return rules.overrun;
    case 'deadline':
      return rules.deadline;
    case 'policy-alert':
      return rules.policyAlert ?? rules.deadline;
    case 'policy-breach':
      return rules.policyBreach ?? rules.deadline;
  }
}

export function alertsForTicket(
  ticket: Ticket,
  overrunLimit = OVERRUN_LIMIT,
  todayIso?: string,
): TicketAlert[] {
  if (ticket.closed) {
    return [];
  }
  const alerts: TicketAlert[] = [];
  const today = (todayIso ?? todayInBangkok()).slice(0, 10);

  const sla = evaluatePolicySla(ticket, today);
  if (sla.state === 'breached') {
    alerts.push({
      id: `${ticket.id}:policy-breach`,
      ticketId: ticket.id,
      kind: 'policy-breach',
      shortLabel: 'เกิน Policy Date',
      message: `${ticket.id} เกินวันครบกำหนด Policy Date (${displayDate(ticket.policyDate)}) และยังไม่มี Reply / ยังไม่ปิดงาน`,
    });
  } else if (sla.state === 'alert-due') {
    alerts.push({
      id: `${ticket.id}:policy-alert`,
      ticketId: ticket.id,
      kind: 'policy-alert',
      shortLabel: 'ถึงวัน Alert SLA',
      message: `${ticket.id} ถึงกำหนดเตือน Alert Date (${displayDate(ticket.alertDate ?? ticket.policyDate)}) · ครบ Policy ${displayDate(ticket.policyDate)}`,
    });
  }

  if (ticket.workingDaysLeft !== null && ticket.workingDaysLeft < 1) {
    const overdue = ticket.workingDaysLeft < 0;
    alerts.push({
      id: `${ticket.id}:deadline`,
      ticketId: ticket.id,
      kind: 'deadline',
      shortLabel: overdue ? 'เกินกำหนดส่ง' : 'ใกล้ครบกำหนด',
      message: `${ticket.id} ${deadlineText(ticket.workingDaysLeft)}และยังไม่ปิด`,
    });
  }
  const projected = projectedActual(ticket);
  if (projected !== null && ticket.estimateMd > 0 && projected > ticket.estimateMd * overrunLimit) {
    const overPct = Math.max(0, Math.round((overrunLimit - 1) * 100));
    alerts.push({
      id: `${ticket.id}:overrun`,
      ticketId: ticket.id,
      kind: 'overrun',
      shortLabel: `เวลาจริงจะเกิน ${overPct}%`,
      message: `${ticket.id} เวลาจริงมีแนวโน้ม ${formatMd(projected)} MD เกินประมาณการ ${formatMd(ticket.estimateMd)} MD มากกว่า ${overPct}%`,
    });
  }
  return alerts;
}

/** Working days to the due date in words: today, days left, or how late. */
export function deadlineText(workingDaysLeft: number): string {
  if (workingDaysLeft < 0) return `เลยกำหนดส่ง ${formatMd(-workingDaysLeft)} วันทำการ`;
  if (workingDaysLeft === 0) return 'ครบกำหนดส่งวันนี้';
  return `เหลือ ${formatMd(workingDaysLeft)} วันทำการก่อนครบกำหนดส่ง`;
}

export function collectAlerts(
  tickets: readonly Ticket[],
  overrunLimit = OVERRUN_LIMIT,
  todayIso?: string,
): TicketAlert[] {
  const today = (todayIso ?? todayInBangkok()).slice(0, 10);
  return tickets.flatMap((ticket) => alertsForTicket(ticket, overrunLimit, today));
}

export function projectedActual(ticket: Ticket): number | null {
  if (ticket.workingDaysLeft === null) {
    return ticket.actualMd > 0 ? ticket.actualMd : null;
  }
  const elapsed = COMMITTED_WEEK_DAYS - ticket.workingDaysLeft;
  if (elapsed <= 0 || elapsed >= COMMITTED_WEEK_DAYS) {
    return ticket.actualMd;
  }
  return Math.max(ticket.actualMd, roundMd((ticket.actualMd / elapsed) * COMMITTED_WEEK_DAYS));
}
