import { ForbiddenException, Injectable } from '@nestjs/common';
import { AccessRole, Person, Ticket } from '../../../shared/domain/models';
import {
  computeEffectiveAllowedTeams,
  findSubordinatePersonIds,
  VisibilityConfig,
} from '../../../shared/domain/team-visibility';
import { resolvePersonTeamId } from '../../../shared/domain/work-views';
import { filterPeopleByWorkspace } from '../../../shared/domain/workspace-scope';
import { TtlCache } from '../common/ttl-cache';
import { listPeople } from '../data/people.repo';
import { getVisibilityConfig } from '../data/visibility.repo';
import { Db } from '../db/db.service';
import { AuthUser } from './auth.types';

export interface ScopeContext {
  isAdmin: boolean;
  access: AccessRole;
  selfId: string;
  allowedTeams: string[] | null;
  allPeople: Person[];
  visiblePeople: Person[];
  allowedPersonIds: Set<string> | null;
  /** Returns assigneeIds filtered for a requested team, or throws ForbiddenException if outside scope. */
  resolveTeamAssignees(requestedTeamId?: string): string[] | null;
  /** Checks whether caller can view/access target person. */
  assertCanAccessPerson(personId: string, opts?: { selfOnlyForMember?: boolean }): void;
  /** Checks whether caller can view/access target ticket. */
  assertCanAccessTicket(ticket: Ticket, opts?: { allowUnassignedForMember?: boolean }): void;
  /** Returns true if caller can view/access target ticket without throwing. */
  canAccessTicket(ticket: Ticket): boolean;
}

@Injectable()
export class VisibilityScopeService {
  private readonly scopeDataCache = new TtlCache<{
    allPeople: Person[];
    visibility: VisibilityConfig;
  }>(15_000, 4);

  constructor(private readonly db: Db) {}

  invalidateCache(): void {
    this.scopeDataCache.clear();
  }

  async resolve(authUser: AuthUser | undefined): Promise<ScopeContext> {
    if (!authUser?.person) {
      throw new ForbiddenException('login required');
    }
    const { allPeople, visibility } = await this.scopeDataCache.getOrSet('org-scope', async () => {
      const [people, vis] = await Promise.all([
        listPeople(this.db),
        getVisibilityConfig(this.db),
      ]);
      return { allPeople: people, visibility: vis };
    });
    const access = authUser.access;
    // Admin sees the whole org only in the admin menus; elsewhere the SPA asks for the home scope,
    // which is the same team set a lead in the admin's team would get.
    const homeScoped = access === 'admin' && authUser.teamScope === 'home';
    const isAdmin = access === 'admin' && !homeScoped;
    const isExecutive = access === 'executive';
    const selfId = authUser.person.id;
    const allowedTeams = homeScoped
      ? computeEffectiveAllowedTeams({ ...authUser.person, access: 'lead' }, visibility)
      : computeEffectiveAllowedTeams(authUser.person, visibility);

    let visiblePeople: Person[];
    let allowedPersonIds: Set<string> | null;

    if (isAdmin || isExecutive || allowedTeams === null) {
      visiblePeople = allPeople;
      allowedPersonIds = null;
    } else {
      const teamPeople = filterPeopleByWorkspace(allPeople, { allowedTeams });
      const personIdSet = new Set<string>(teamPeople.map((p) => p.id));
      personIdSet.add(selfId);

      // Hybrid Reporting Line: Manager and Lead can see all direct and indirect reportees
      if (access === 'manager' || access === 'lead' || homeScoped) {
        const subordinates = findSubordinatePersonIds(selfId, allPeople);
        for (const subId of subordinates) {
          personIdSet.add(subId);
        }
      }

      visiblePeople = allPeople.filter((p) => personIdSet.has(p.id));
      allowedPersonIds = personIdSet;
    }

    return {
      isAdmin,
      access,
      selfId,
      allowedTeams,
      allPeople,
      visiblePeople,
      allowedPersonIds,
      resolveTeamAssignees: (requestedTeamId?: string): string[] | null => {
        const cleanTeam = requestedTeamId?.trim();
        if (cleanTeam) {
          if (allowedTeams !== null && !allowedTeams.includes(cleanTeam)) {
            throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงข้อมูลทีมนี้');
          }
          return visiblePeople
            .filter((p) => resolvePersonTeamId(p, p.track) === cleanTeam)
            .map((p) => p.id);
        }
        return allowedPersonIds ? [...allowedPersonIds] : null;
      },
      assertCanAccessPerson: (personId: string, opts?: { selfOnlyForMember?: boolean }): void => {
        if (isAdmin || isExecutive) return;
        const target = personId.trim();
        if (access === 'member' && opts?.selfOnlyForMember) {
          if (target !== selfId) {
            throw new ForbiddenException('สมาชิกดูข้อมูลส่วนตัวของผู้อื่นไม่ได้');
          }
          return;
        }
        if (allowedPersonIds && !allowedPersonIds.has(target)) {
          throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงข้อมูลพนักงานนอกสายงานหรือทีม');
        }
      },
      canAccessTicket: (ticket: Ticket): boolean => {
        if (isAdmin || isExecutive || allowedPersonIds === null) return true;
        const assignee = ticket.assigneeId?.trim() ?? '';
        if (!assignee) {
          return true;
        }
        return allowedPersonIds.has(assignee);
      },
      assertCanAccessTicket: (ticket: Ticket, opts?: { allowUnassignedForMember?: boolean }): void => {
        if (isAdmin || isExecutive || allowedPersonIds === null) return;
        const assignee = ticket.assigneeId?.trim() ?? '';
        if (!assignee) {
          if (access === 'member' && opts?.allowUnassignedForMember === false) {
            throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงใบงานนี้');
          }
          return;
        }
        if (!allowedPersonIds.has(assignee)) {
          throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงใบงานนอกขอบเขตทีมหรือสายงาน');
        }
      },
    };
  }
}
