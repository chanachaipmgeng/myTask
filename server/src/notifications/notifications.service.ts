import { Injectable, Logger } from '@nestjs/common';
import { CENTRAL_DESTINATION, groupByDestination, resolveAlertTeam, routeAlert } from '../../../shared/domain/alert-routing';
import { Ticket, TicketDispute } from '../../../shared/domain/models';
import { NOTIFICATION_KIND_LABEL } from '../../../shared/domain/notifications';
import { resolvePersonTeamId } from '../../../shared/domain/team-visibility';
import { loadAlertRouting } from '../data/alert-routes.repo';
import { insertNotifications } from '../data/notifications.repo';
import { listPeople, listTeams } from '../data/people.repo';
import { getSettings } from '../data/settings.repo';
import { Db } from '../db/db.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';

export interface QaBounce {
  ticket: Ticket;
  from: string;
  to: string;
  /** Who moved it; null when it came from a myProject sync. */
  actorId: string | null;
  /** Same key = same bounce (a sync window that overlaps the previous one sees it twice). */
  dedupeKey: string;
}

const MAX_BOUNCES_PER_POST = 20;

/**
 * Events that used to be silent (P22-3 part 3): a score review request (to the team lead) and
 * its outcome (to the requester), a rubric change waiting for approval (to the other admins)
 * and a ticket sent back from QA (to its assignee). Each goes to the bell, and to the team's Teams channel when switched on.
 * Never throws: a notification problem must not fail the action that caused it.
 */
@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    private readonly db: Db,
    private readonly outbox: TeamsOutboxService,
  ) {}

  /** Lead(s) of a team: teams.lead_id and active people with access 'lead' in that team. */
  async teamLeads(teamId: string | null): Promise<string[]> {
    if (!teamId) return [];
    const [teams, people] = await Promise.all([listTeams(this.db), listPeople(this.db, true)]);
    const ids = new Set<string>();
    const lead = teams.find((t) => t.id === teamId)?.leadId;
    if (lead) ids.add(lead);
    for (const p of people) {
      if (p.access === 'lead' && resolvePersonTeamId(p) === teamId) ids.add(p.id);
    }
    return [...ids];
  }

  /** id → nickname (or full name) for message text; falls back to the id. */
  private async personNames(): Promise<(id: string | null | undefined) => string> {
    const people = await listPeople(this.db, false);
    const names = new Map(people.map((p) => [p.id, p.nickname || p.fullName || p.id] as const));
    return (id) => (id ? (names.get(id) ?? id) : '');
  }

  async admins(): Promise<string[]> {
    const people = await listPeople(this.db, true);
    return people.filter((p) => p.access === 'admin').map((p) => p.id);
  }

  async disputeOpened(dispute: TicketDispute, ticket: Ticket): Promise<void> {
    await this.safely('dispute-opened', async () => {
      const settings = await getSettings(this.db);
      const { routing } = await loadAlertRouting(this.db, settings.openprojectProjectCatalog ?? []);
      const teamId = resolveAlertTeam({ ...ticket, assigneeId: ticket.assigneeId || dispute.requesterId }, routing).teamId;
      let recipients = (await this.teamLeads(teamId)).filter((id) => id !== dispute.requesterId);
      if (recipients.length === 0) recipients = (await this.admins()).filter((id) => id !== dispute.requesterId);
      const name = await this.personNames();
      const title = `${NOTIFICATION_KIND_LABEL['dispute-opened']} ${dispute.disputeCode} · ใบ ${ticket.id}`;
      const body = `${name(dispute.requesterId)} ขอทบทวนคะแนน (${dispute.requestedFlag}) ${dispute.scoreBefore} → ${dispute.scoreProjected}: ${dispute.reason.slice(0, 300)}`;
      await insertNotifications(this.db, recipients, {
        kind: 'dispute-opened',
        title,
        body,
        link: '/quality/disputes',
        ticketId: ticket.id,
        dedupeKey: `dispute:${dispute.disputeCode}`,
        createdBy: dispute.requesterId,
      });
      if (settings.alertRules.notifyDisputes) {
        const route = routeAlert({ ...ticket, assigneeId: ticket.assigneeId || dispute.requesterId }, routing);
        await this.postTeams(`**${title}**\n\n${body}`, 'event.dispute', dispute.requesterId, route.destination);
      }
    });
  }

  /**
   * Tells the requester how their score review request ended. Bell only: the outcome concerns
   * one person, so it is not posted to the team channel. Nothing is sent when the reviewer is
   * the requester (an admin resolving their own request already saw the result).
   */
  async disputeResolved(dispute: TicketDispute): Promise<void> {
    if (dispute.status !== 'APPROVED' && dispute.status !== 'REJECTED') return;
    await this.safely('dispute-resolved', async () => {
      const recipients = dispute.requesterId && dispute.requesterId !== dispute.reviewerId ? [dispute.requesterId] : [];
      if (recipients.length === 0) return;
      const name = await this.personNames();
      const approved = dispute.status === 'APPROVED';
      const title = `${approved ? 'อนุมัติ' : 'ปฏิเสธ'}คำขอทบทวนคะแนน ${dispute.disputeCode} · ใบ ${dispute.ticketId}`;
      const by = name(dispute.reviewerId);
      const outcome = approved
        ? `ติดป้ายยกเว้น ${dispute.requestedFlag} ให้ใบงานแล้ว คะแนนคำนวณใหม่ตามป้ายนี้`
        : 'คะแนนใบงานคงเดิม';
      const comment = (dispute.reviewerComment ?? '').trim();
      const body = `${by ? `${by} ` : ''}${approved ? 'อนุมัติ' : 'ปฏิเสธ'}คำขอของคุณ · ${outcome}${comment ? ` · หมายเหตุ: ${comment.slice(0, 300)}` : ''}`;
      await insertNotifications(this.db, recipients, {
        kind: 'dispute-resolved',
        title,
        body,
        link: '/quality/disputes',
        ticketId: dispute.ticketId,
        dedupeKey: `dispute-resolved:${dispute.disputeCode}`,
        createdBy: dispute.reviewerId ?? null,
      });
    });
  }

  async rubricChangeProposed(input: { requestId: number; rubricId: string; kind: string; proposedBy: string; reason?: string }): Promise<void> {
    await this.safely('rubric-change', async () => {
      const recipients = (await this.admins()).filter((id) => id !== input.proposedBy);
      const title = `${NOTIFICATION_KIND_LABEL['rubric-change']} · ${input.rubricId}`;
      const name = await this.personNames();
      const body = `${name(input.proposedBy)} เสนอ${input.kind === 'create' ? 'สร้าง' : 'แก้'}เกณฑ์ ${input.rubricId} (คำขอ #${input.requestId}) — ต้องให้ผู้ดูแลอีกคนอนุมัติ${input.reason ? ` · เหตุผล: ${input.reason.slice(0, 300)}` : ''}`;
      await insertNotifications(this.db, recipients, {
        kind: 'rubric-change',
        title,
        body,
        link: '/admin/rubrics',
        dedupeKey: `rubric-change:${input.requestId}`,
        createdBy: input.proposedBy,
      });
      const settings = await getSettings(this.db);
      if (settings.alertRules.notifyRubricChanges) {
        await this.postTeams(`**${title}**\n\n${body}`, 'event.rubric', input.proposedBy, CENTRAL_DESTINATION);
      }
    });
  }

  /** One bell item per ticket for its assignee; Teams gets one post per team channel. */
  async qaBounced(bounces: readonly QaBounce[]): Promise<void> {
    if (bounces.length === 0) return;
    await this.safely('qa-bounce', async () => {
      const settings = await getSettings(this.db);
      const { routing } = await loadAlertRouting(this.db, settings.openprojectProjectCatalog ?? []);
      const name = await this.personNames();
      const items: { destination: string; line: string }[] = [];
      for (const b of bounces) {
        const owner = (b.ticket.programmerId || b.ticket.assigneeId || '').trim();
        const recipients = owner && owner !== b.actorId ? [owner] : [];
        const title = `${NOTIFICATION_KIND_LABEL['qa-bounce']} · ใบ ${b.ticket.id}`;
        const reopen = b.ticket.reopenCount ?? 0;
        const body = `${b.ticket.title ? `${b.ticket.title.slice(0, 120)} · ` : ''}${b.from} → ${b.to}${reopen > 0 ? ` (ตีกลับครั้งที่ ${reopen})` : ''}${b.actorId ? ` โดย ${name(b.actorId)}` : ' (จาก myProject)'}`;
        await insertNotifications(this.db, recipients, {
          kind: 'qa-bounce',
          title,
          body,
          ticketId: b.ticket.id,
          dedupeKey: b.dedupeKey,
          createdBy: b.actorId,
        });
        items.push({ destination: routeAlert(b.ticket, routing).destination, line: `- **${b.ticket.id}** ${body}${owner ? ` · ผู้รับงาน ${name(owner)}` : ''}` });
      }
      if (!settings.alertRules.notifyQaBounce) return;
      for (const [destination, group] of groupByDestination(items)) {
        const lines = group.slice(0, MAX_BOUNCES_PER_POST).map((g) => g.line);
        if (group.length > MAX_BOUNCES_PER_POST) lines.push(`- …และอีก ${group.length - MAX_BOUNCES_PER_POST} ใบ`);
        const actor = bounces.length === 1 ? bounces[0]!.actorId : null;
        await this.postTeams(`**${NOTIFICATION_KIND_LABEL['qa-bounce']} (${group.length} ใบ)**\n\n${lines.join('\n')}`, 'event.qa-bounce', actor, destination);
      }
    });
  }

  /** Posts only when a webhook exists for the destination (team or central). */
  private async postTeams(text: string, source: string, actorId: string | null, destination: string): Promise<void> {
    const teamId = destination === CENTRAL_DESTINATION ? null : destination;
    if (!(await this.outbox.webhookUrl(teamId))) return;
    await this.outbox.sendTeams(text, source, actorId, { teamId });
  }

  private async safely(kind: string, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.log.warn(`notification ${kind} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
