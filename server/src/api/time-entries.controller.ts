import { BadRequestException, Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { mapPool } from '../common/ttl-cache';
import { APP_CONFIG, AppConfig } from '../config';
import { getSettings } from '../data/settings.repo';
import { listWorkItems } from '../data/work-items.repo';
import { Db } from '../db/db.service';
import { gitlabEventsCache, resolveGitLabConnection } from '../integrations/gitlab/gitlab-resolver';
import { missingGitLabUsernames } from '../data/gitlab-status.repo';
import { isoDurationToHours } from '../integrations/openproject/openproject.mapper';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { opFormattableToText } from '../integrations/openproject/rich-text';

@Controller('api')
export class TimeEntriesController {
  constructor(
    private readonly db: Db,
    private readonly syncService: OpenProjectSyncService,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('team-time')
  @Roles('admin', 'lead', 'member')
  async teamTime(
    @Query('from') fromRaw: string | undefined,
    @Query('to') toRaw: string | undefined,
    @Req() req: AuthedRequest,
    @Query('git') gitRaw?: string,
    @Query('personId') personIdRaw?: string,
  ) {
    // git=0 → skip the GitLab activity dots (the page asks for them in a second, slower call).
    const withGit = gitRaw !== '0' && gitRaw !== 'false';
    const [ctx, settings] = await Promise.all([this.scope.resolve(req.authUser), getSettings(this.db)]);
    const hoursPerMd = settings.hoursPerMd || 6;
    const { from, to } = resolveWeekRange(fromRaw, toRaw);
    const days = enumerateDates(from, to, 62);
    // One person's calendar asks for that person alone, so myProject sends no one else's hours.
    const onlyPersonId = (personIdRaw ?? '').trim() || (ctx.access === 'member' ? ctx.selfId : '');
    if (onlyPersonId) ctx.assertCanAccessPerson(onlyPersonId, { selfOnlyForMember: true });
    const activeVisible = ctx.visiblePeople.filter((p) => p.active !== false);
    const visiblePeople = onlyPersonId ? activeVisible.filter((p) => p.id === onlyPersonId) : activeVisible;

    type DayCell = {
      date: string;
      hours: number;
      ticketIds: string[];
      hasGitlabActivity: boolean;
    };
    type PersonRow = {
      personId: string;
      nickname: string;
      openprojectUserId: number | null;
      gitlabUsername: string | null;
      days: DayCell[];
      totalHours: number;
    };

    const rows: PersonRow[] = visiblePeople.map((person) => ({
      personId: person.id,
      nickname: person.nickname,
      openprojectUserId: person.openprojectUserId ?? null,
      gitlabUsername: person.gitlabUsername ?? null,
      days: days.map((date) => ({ date, hours: 0, ticketIds: [], hasGitlabActivity: false })),
      totalHours: 0,
    }));
    const byPerson = new Map(rows.map((r) => [r.personId, r]));
    const byOpUser = new Map(
      rows.filter((r) => r.openprojectUserId != null).map((r) => [r.openprojectUserId!, r]),
    );

    const errors: string[] = [];

    // myProject hours and GitLab dots fill different fields of the cells → fetch both at once,
    // instead of waiting for myProject before starting the GitLab fan-out.
    const loadHours = async (): Promise<'live' | 'offline'> => {
      const client = await this.syncService.getClient();
      // Without an account in myProject there is nobody to ask for: no hours, and not an error.
      if (client && onlyPersonId && byOpUser.size === 0) return 'live';
      if (client) {
        const userId = onlyPersonId ? visiblePeople[0]?.openprojectUserId : null;
        try {
          for await (const entry of client.paginateTimeEntries({ spentFrom: from, spentTo: to, userId })) {
            const userId = client.userIdFromTimeEntry(entry);
            const row = userId != null ? byOpUser.get(userId) : undefined;
            if (!row) continue;
            const spentOn = (entry.spentOn ?? '').slice(0, 10);
            const cell = row.days.find((d) => d.date === spentOn);
            if (!cell) continue;
            const hours = isoDurationToHours(entry.hours);
            cell.hours = Math.round((cell.hours + hours) * 100) / 100;
            const wpId = client.workPackageIdFromTimeEntry(entry);
            if (wpId != null) {
              const ticketId = `OP-${wpId}`;
              if (!cell.ticketIds.includes(ticketId)) {
                cell.ticketIds.push(ticketId);
              }
            }
          }
          return 'live';
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      const tickets = await listWorkItems(this.db);
      for (const ticket of tickets) {
        if (!ticket.assigneeId || !ticket.actualMd) continue;
        const row = byPerson.get(ticket.assigneeId);
        if (!row) continue;
        const closedOn = normalizeDate(ticket.closedOn) || normalizeDate(ticket.dueOn);
        if (!closedOn || closedOn < from || closedOn > to) continue;
        const cell = row.days.find((d) => d.date === closedOn);
        if (!cell) continue;
        const hours = Math.round(ticket.actualMd * hoursPerMd * 100) / 100;
        cell.hours = Math.round((cell.hours + hours) * 100) / 100;
        if (!cell.ticketIds.includes(ticket.id)) {
          cell.ticketIds.push(ticket.id);
        }
      }
      return 'offline';
    };

    // Optional GitLab activity dots — pool of 8 + 5 min TTL cache. Unknown usernames are
    // negative-cached in GitLabClient.resolveUserId, so they no longer cost GitLab calls per request.
    const loadGitDots = async (): Promise<void> => {
      const gitlab = withGit ? await resolveGitLabConnection(this.db, this.config) : null;
      if (!gitlab) return;
      const missing = await missingGitLabUsernames(this.db);
      const gitRows = rows.filter((r) => r.gitlabUsername && !missing.has(r.gitlabUsername.trim().toLowerCase()));
      await mapPool(gitRows, 8, async (row) => {
        const username = row.gitlabUsername!;
        const cacheKey = `events:${username.toLowerCase()}:${from}:${to}`;
        try {
          const events = await gitlabEventsCache.getOrSet(
            cacheKey,
            () => gitlab.client.getUserEvents(username, { after: from, before: to, perPage: 50 }),
            TEAM_TIME_GIT_TTL_MS,
          );
          for (const event of events) {
            const day = (event.created_at ?? '').slice(0, 10);
            const cell = row.days.find((d) => d.date === day);
            if (cell) cell.hasGitlabActivity = true;
          }
        } catch {
          // ignore per-user event errors
        }
      });
    };

    const [source] = await Promise.all([loadHours(), loadGitDots()]);

    for (const row of rows) {
      row.totalHours = Math.round(row.days.reduce((sum, d) => sum + d.hours, 0) * 100) / 100;
    }

    return {
      source,
      from,
      to,
      days,
      hoursPerDayTarget: hoursPerMd,
      writeback: this.config.openproject.writeback,
      rows,
      errors,
    };
  }

  /**
   * รายการ time entry แบบแถว (คน/ช่วงวัน) — ต่างจาก team-time ที่เป็น matrix
   * GET /api/time-entries?personId=&from=&to=&page=&pageSize=
   */
  @Get('time-entries')
  @Roles('admin', 'lead', 'member')
  async listTimeEntries(
    @Req() req: AuthedRequest,
    @Query('personId') personIdRaw?: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const { from, to } = resolveWeekRange(fromRaw, toRaw);
    enumerateDates(from, to, 93);
    const people = ctx.visiblePeople.filter((p) => p.active !== false);
    const personId = (personIdRaw ?? '').trim() || (ctx.access === 'member' ? ctx.selfId : '');
    if (personId) {
      ctx.assertCanAccessPerson(personId, { selfOnlyForMember: true });
    }

    const person = personId ? people.find((p) => p.id === personId) : undefined;
    const pageNum = Math.max(1, Number(page) || 1);
    const size = Math.min(100, Math.max(1, Number(pageSize) || 25));

    type TimeEntryRow = {
      id: number | string;
      personId: string;
      nickname: string;
      spentOn: string;
      hours: number;
      ticketId: string | null;
      opWorkPackageId: number | null;
      comment: string;
    };

    const items: TimeEntryRow[] = [];
    let source: 'live' | 'offline' = 'offline';
    const errors: string[] = [];
    const client = await this.syncService.getClient();
    const opUserId = person?.openprojectUserId ?? null;

    if (client && (opUserId != null || !personId)) {
      source = 'live';
      try {
        const tickets = await listWorkItems(this.db);
        const byOpId = new Map(
          tickets
            .filter((t) => typeof t.opId === 'number')
            .map((t) => [t.opId as number, t.id]),
        );
        for await (const entry of client.paginateTimeEntries({
          spentFrom: from,
          spentTo: to,
          userId: opUserId,
        })) {
          const hours = isoDurationToHours(entry.hours) || 0;
          const wpHref = entry._links?.workPackage?.href ?? '';
          const wpMatch = /\/work_packages\/(\d+)/.exec(wpHref);
          const opWpId = wpMatch ? Number(wpMatch[1]) : null;
          const spentOn = String(entry.spentOn ?? '').slice(0, 10);
          const userHref = entry._links?.user?.href ?? '';
          const userMatch = /\/users\/(\d+)/.exec(userHref);
          const entryUserId = userMatch ? Number(userMatch[1]) : null;
          const matchedPerson =
            people.find((p) => p.openprojectUserId === entryUserId) ?? (personId ? person : null) ?? null;
          if (!ctx.isAdmin && !matchedPerson) continue;
          if (personId && matchedPerson && matchedPerson.id !== personId) continue;
          items.push({
            id: entry.id ?? `${spentOn}-${items.length}`,
            personId: matchedPerson?.id ?? personId ?? '',
            nickname: matchedPerson?.nickname ?? '',
            spentOn,
            hours: Math.round(hours * 100) / 100,
            ticketId: opWpId != null ? byOpId.get(opWpId) ?? null : null,
            opWorkPackageId: opWpId,
            comment: opFormattableToText(entry.comment),
          });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        source = 'offline';
      }
    }

    items.sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.hours - a.hours);
    const total = items.length;
    const pageCount = Math.max(1, Math.ceil(total / size));
    const safePage = Math.min(pageNum, pageCount);
    const offset = (safePage - 1) * size;
    const pageItems = items.slice(offset, offset + size);

    return {
      source,
      from,
      to,
      personId: personId || null,
      items: pageItems,
      result: pageItems,
      count: total,
      total,
      page: safePage,
      pageSize: size,
      errors,
    };
  }
}

/** GitLab activity dots only mark "had activity that day"; a few minutes stale is fine. */
const TEAM_TIME_GIT_TTL_MS = 5 * 60_000;

function normalizeDate(raw: string | Date | null | undefined): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function resolveWeekRange(fromRaw?: string, toRaw?: string): { from: string; to: string } {
  const todayIso = new Date().toISOString().slice(0, 10);
  const explicitFrom = normalizeDate(fromRaw);
  const explicitTo = normalizeDate(toRaw);
  if (explicitFrom && explicitTo) {
    return { from: explicitFrom, to: explicitTo };
  }
  const anchor = explicitTo || explicitFrom || todayIso;
  const anchorDate = new Date(`${anchor}T12:00:00Z`);
  const day = anchorDate.getUTCDay(); // 0 Sun .. 6 Sat
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(anchorDate);
  monday.setUTCDate(anchorDate.getUTCDate() + mondayOffset);
  const friday = new Date(monday);
  friday.setUTCDate(monday.getUTCDate() + 4);
  return {
    from: explicitFrom || monday.toISOString().slice(0, 10),
    // ค่าเริ่มโชว์จันทร์–ศุกร์ทั้งสัปดาห์ ไม่ตัดที่วันนี้
    to: explicitTo || friday.toISOString().slice(0, 10),
  };
}

function enumerateDates(from: string, to: string, maxDays = 62): string[] {
  const cursor = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  if (
    Number.isNaN(cursor.getTime()) ||
    Number.isNaN(end.getTime()) ||
    cursor.getTime() > end.getTime()
  ) {
    throw new BadRequestException('ช่วงวันที่ไม่ถูกต้อง (from ต้องไม่เกิน to)');
  }
  const diffDays = Math.floor((end.getTime() - cursor.getTime()) / 86_400_000) + 1;
  if (diffDays > maxDays) {
    throw new BadRequestException(`ช่วงวันที่ต้องไม่เกิน ${maxDays} วัน`);
  }
  const out: string[] = [];
  while (cursor.getTime() <= end.getTime()) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}
