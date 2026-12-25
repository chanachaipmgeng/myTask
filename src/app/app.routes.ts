import { inject } from '@angular/core';
import { CanActivateFn, Router, RouterStateSnapshot, Routes, UrlTree } from '@angular/router';
import { currentViewer, effectiveRole } from './core/admin-settings';
import { currentSession } from './core/session';
import { ScorecardService } from './core/scorecard.service';
import { ShellNotice } from './core/shell-notice';
import { requireRoles, requireRolesOrSendMembers } from './core/role.guard';
import { ROUTE_ROLES } from './core/route-access';

/** Members open /me instead of the lead overview: it already sums up their own work. */
const memberToMe = (_url: string, router: Router): UrlTree => router.createUrlTree(['/me']);

/** Of the team's calendar and time log a member has only their own part, which is the calendar tab on /me. */
const memberToOwnCalendar = (_url: string, router: Router): UrlTree =>
  router.createUrlTree(['/me'], { queryParams: { tab: 'schedule' } });

/** A member's Git is the Git tab on /me. */
const memberToOwnGit = (_url: string, router: Router): UrlTree =>
  router.createUrlTree(['/me'], { queryParams: { tab: 'git' } });

/** Old「ของฉัน」Git links open the Git tab. The team page stays at /mygit. */
const mineGitToTab: CanActivateFn = (route) => {
  if (route.queryParamMap.get('scope') !== 'mine') return true;
  return inject(Router).createUrlTree(['/me'], { queryParams: { tab: 'git' } });
};

const workChildren: Routes = [
  { path: '', pathMatch: 'full' as const, redirectTo: 'summary' },
  {
    path: 'summary',
    loadComponent: () => import('./pages/work/work-summary').then((m) => m.WorkSummary),
  },
  {
    path: 'timeline',
    loadComponent: () => import('./pages/work/work-timeline').then((m) => m.WorkTimeline),
  },
  {
    path: 'backlog',
    loadComponent: () => import('./pages/work/work-backlog').then((m) => m.WorkBacklog),
  },
  {
    path: 'board',
    loadComponent: () => import('./pages/work/work-board').then((m) => m.WorkBoard),
  },
  {
    path: 'list',
    loadComponent: () => import('./pages/work/work-list').then((m) => m.WorkList),
  },
  {
    path: 'projects',
    loadComponent: () => import('./pages/work/work-projects').then((m) => m.WorkProjects),
  },
  // Old queue URL → backlog「ยังไม่มีผู้รับ」, staying inside /work or /org/teams/:id/work.
  // A relative redirectTo drops its query params, so rewrite the full URL in a guard instead.
  {
    path: 'queue',
    pathMatch: 'full',
    children: [],
    canActivate: [
      (_route: unknown, state: RouterStateSnapshot) => {
        const tree = inject(Router).parseUrl(state.url.replace(/\/queue(?=$|[?#])/, '/backlog'));
        tree.queryParams = { ...tree.queryParams, assign: 'unassigned' };
        return tree;
      },
    ],
  },
];

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'login' },
  {
    path: 'login',
    loadComponent: () => import('./pages/login/login').then((m) => m.LoginPage),
  },

  // หน้าแรกสรุปงานวันนี้ (ทุกสิทธิ์ใช้ร่วมกัน) + Redirect ลิงก์เดิม /me/* ไปยังวิวรวมชุดเดียว
  // PDPA self-service — every role, so it sits before the 'me' hub (which is admin/lead/member only)
  {
    path: 'me/privacy',
    canActivate: [requireRoles(...ROUTE_ROLES.everyone)],
    loadComponent: () => import('./pages/my-privacy/my-privacy').then((m) => m.MyPrivacyPage),
  },
  {
    path: 'me',
    canActivate: [requireRoles(...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/hub-shells/mine-shell').then((m) => m.MineShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./pages/my-workspace/my-workspace').then((m) => m.MyWorkspacePage),
      },
      {
        path: 'time',
        pathMatch: 'full',
        redirectTo: () => inject(Router).createUrlTree(['/me'], { queryParams: { tab: 'schedule' } }),
      },
      { path: 'cockpit', pathMatch: 'full', redirectTo: '/cockpit' },
      { path: 'work', pathMatch: 'full', redirectTo: '/work' },
      { path: 'work/summary', pathMatch: 'full', redirectTo: '/work/summary' },
      { path: 'work/timeline', pathMatch: 'full', redirectTo: '/work/timeline' },
      { path: 'work/backlog', pathMatch: 'full', redirectTo: '/work/backlog' },
      { path: 'work/board', pathMatch: 'full', redirectTo: '/work/board' },
      { path: 'work/list', pathMatch: 'full', redirectTo: '/work/list' },
      {
        path: 'time-log',
        pathMatch: 'full',
        redirectTo: () => inject(Router).createUrlTree(['/me'], { queryParams: { tab: 'schedule' } }),
      },
      {
        path: 'schedule',
        pathMatch: 'full',
        redirectTo: () => inject(Router).createUrlTree(['/me'], { queryParams: { tab: 'schedule' } }),
      },
      { path: 'tickets', pathMatch: 'full', redirectTo: '/quality/tickets' },
      { path: 'time-audit', pathMatch: 'full', redirectTo: '/quality/time-audit' },
      { path: 'disputes', pathMatch: 'full', redirectTo: '/quality/disputes' },
      { path: 'analytics', pathMatch: 'full', redirectTo: '/insights/ols' },
      { path: 'mygit', pathMatch: 'full', redirectTo: '/mygit' },
      { path: 'ai', pathMatch: 'full', redirectTo: '/quality/ai' },
    ],
  },

  // Person Workspace — directory เฉพาะ lead+ · รายคน: member เปิดได้เฉพาะของตัวเอง
  {
    path: 'workspace/people',
    canActivate: [requireRoles(...ROUTE_ROLES.everyone)],
    loadChildren: () =>
      import('./pages/person-workspace/person-workspace.routes').then(
        (m) => m.PERSON_WORKSPACE_ROUTES,
      ),
  },

  // Unified Quality & Score Hub (ทุกสิทธิ์ใช้ร่วมกัน · QA/DoD เฉพาะ Lead/Admin)
  // Unified Quality, Score & Analytics Hub (ผลงาน & วิเคราะห์)
  {
    path: 'quality',
    canActivate: [requireRoles(...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/hub-shells/quality-shell').then((m) => m.QualityShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'tickets',
      },
      {
        path: 'tickets',
        loadComponent: () => import('./pages/tickets/tickets').then((m) => m.TicketsPage),
      },
      // Moved to the ภาพรวม & วิเคราะห์ hub (/insights/*); old links redirect.
      { path: 'ols', pathMatch: 'full', redirectTo: '/insights/ols' },
      {
        path: 'time-audit',
        loadComponent: () => import('./pages/analytics/time-audit').then((m) => m.TimeAuditPage),
      },
      {
        path: 'disputes',
        loadComponent: () => import('./pages/tickets/disputes').then((m) => m.DisputesPage),
      },
      {
        path: 'data-gaps',
        loadComponent: () => import('./pages/tickets/data-gaps').then((m) => m.DataGapsPage),
      },
      {
        path: 'ai',
        loadComponent: () => import('./pages/ai-tracking/ai-tracking').then((m) => m.AiTrackingPage),
      },
      {
        path: 'audit',
        canActivate: [requireRoles(...ROUTE_ROLES.leadOnly)],
        loadComponent: () => import('./pages/quality-audit/quality-audit').then((m) => m.QualityAuditPage),
      },
      { path: 'report', pathMatch: 'full', redirectTo: '/insights/report' },
      {
        path: 'mockup',
        pathMatch: 'full',
        redirectTo: 'tickets',
      },
    ],
  },

  // กล่องงาน Git & MR (Git Inbox)
  {
    path: 'mygit',
    canActivate: [requireRolesOrSendMembers(memberToOwnGit, ...ROUTE_ROLES.workspace), mineGitToTab],
    loadComponent: () => import('./pages/mygit/mygit').then((m) => m.MyGitPage),
  },
  { path: 'git-inbox', redirectTo: 'mygit', pathMatch: 'full' },

  // Legacy redirects → hubs
  // ภาพรวม & วิเคราะห์ hub pages: the URL matches the menu group they sit in, and so does the bare /insights.
  { path: 'insights', redirectTo: 'insights/ols', pathMatch: 'full' },
  {
    path: 'insights/ols',
    pathMatch: 'full',
    children: [],
    canActivate: [
      async () => {
        const router = inject(Router);
        const scorecard = inject(ScorecardService);
        await scorecard.whenReady();
        const selfId = currentSession()?.person.id ?? currentViewer().id;
        if (!selfId) return router.createUrlTree(['/me'], { queryParams: { tab: 'analysis' } });
        // Own analysis is the first-page tab. The person page stays for looking at someone else.
        return router.createUrlTree(['/me'], { queryParams: { tab: 'analysis' } });
      },
    ],
  },
  {
    path: 'insights/report',
    pathMatch: 'full',
    children: [],
    canActivate: [
      async () => {
        const router = inject(Router);
        const scorecard = inject(ScorecardService);
        const notice = inject(ShellNotice);
        await scorecard.whenReady();
        if (effectiveRole() === 'member') {
          notice.info('จุดติดขัดโมดูลเปิดได้เฉพาะหัวหน้าทีมหรือผู้ดูแลระบบ · เปิดตารางเวลาทำงานของคุณแทน');
          return router.createUrlTree(['/quality/time-audit']);
        }
        return router.createUrlTree(['/quality/time-audit'], {
          queryParams: { tab: 'bottlenecks' },
          queryParamsHandling: 'merge',
        });
      },
    ],
  },
  { path: 'insights/mygit', redirectTo: 'mygit', pathMatch: 'full' },
  { path: 'insights/ai', redirectTo: 'quality/ai', pathMatch: 'full' },
  { path: 'insights/mockup', redirectTo: 'quality/tickets', pathMatch: 'full' },
  { path: 'analytics/time-audit', redirectTo: 'quality/time-audit', pathMatch: 'full' },
  { path: 'tickets/disputes', redirectTo: 'quality/disputes', pathMatch: 'full' },
  {
    path: 'analytics',
    canActivate: [requireRoles(...ROUTE_ROLES.everyone)],
    loadComponent: () => import('./pages/not-found/not-found').then((m) => m.NotFoundPage),
  },
  { path: 'ai', redirectTo: 'quality/ai', pathMatch: 'full' },
  { path: 'tickets', redirectTo: 'quality/tickets', pathMatch: 'full' },

  {
    path: 'team',
    canActivate: [requireRoles(...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/team-dashboard/team-dashboard').then((m) => m.TeamDashboard),
  },
  {
    path: 'team/members',
    canActivate: [
      requireRoles(...ROUTE_ROLES.directory),
      async () => {
        const router = inject(Router);
        const scorecard = inject(ScorecardService);
        // Guards on one route run together, so wait until the signed-in role is known.
        await scorecard.whenReady();
        return effectiveRole() === 'lead' ? router.createUrlTree(['/workspace/people']) : true;
      },
    ],
    loadComponent: () =>
      import('./pages/person-workspace/person-directory').then((m) => m.PersonDirectoryPage),
    data: { scope: 'team-members' },
  },
  {
    path: 'team/time',
    canActivate: [requireRolesOrSendMembers(memberToOwnCalendar, ...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/work/team-time').then((m) => m.TeamTimePage),
  },
  {
    path: 'team/schedule',
    canActivate: [requireRolesOrSendMembers(memberToOwnCalendar, ...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/schedule/schedule').then((m) => m.SchedulePage),
  },
  {
    path: 'cockpit',
    canActivate: [requireRolesOrSendMembers(memberToMe, ...ROUTE_ROLES.leadOnly)],
    loadComponent: () => import('./pages/cockpit/cockpit').then((m) => m.CockpitPage),
  },
  {
    path: 'reports',
    canActivate: [requireRoles(...ROUTE_ROLES.leadOnly)],
    loadComponent: () => import('./pages/reports/reports').then((m) => m.ReportsPage),
  },
  {
    path: 'org/structure',
    canActivate: [requireRoles(...ROUTE_ROLES.directory)],
    loadComponent: () => import('./pages/org-structure/org-structure').then((m) => m.OrgStructurePage),
  },
  {
    path: 'org/teams',
    canActivate: [requireRoles(...ROUTE_ROLES.directory)],
    loadComponent: () =>
      import('./pages/org-teams/redirect-org-teams-hub').then((m) => m.RedirectOrgTeamsHub),
  },
  {
    path: 'org/teams/:teamId',
    canActivate: [requireRoles(...ROUTE_ROLES.directory)],
    loadComponent: () => import('./pages/org-teams/team-workspace-shell').then((m) => m.TeamWorkspaceShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'people' },
      {
        path: 'people',
        // Members render inside the team workspace frame (the old redirect left /org/teams/:id).
        loadComponent: () => import('./pages/org-teams/team-people').then((m) => m.TeamPeoplePage),
      },
      {
        path: 'work',
        loadComponent: () => import('./pages/work/work-shell').then((m) => m.WorkShell),
        data: { scope: 'team' },
        children: [
          ...workChildren,
          {
            path: 'handoff',
            canActivate: [requireRoles(...ROUTE_ROLES.leadOnly)],
            loadComponent: () => import('./pages/work/work-handoff').then((m) => m.WorkHandoffPage),
          },
          {
            path: 'team-time',
            loadComponent: () => import('./pages/work/team-time').then((m) => m.TeamTimePage),
            data: { scope: 'team' },
          },
        ],
      },
      {
        path: 'tickets',
        loadComponent: () => import('./pages/tickets/tickets').then((m) => m.TicketsPage),
      },
      {
        path: 'cockpit',
        loadComponent: () => import('./pages/cockpit/cockpit').then((m) => m.CockpitPage),
      },
    ],
  },
  {
    path: 'people',
    canActivate: [requireRoles(...ROUTE_ROLES.directory)],
    loadComponent: () => import('./pages/people-board/people-board').then((m) => m.PeopleBoard),
  },
  // The full per-person profile now lives in the Workspace "วิเคราะห์" tab. Old links keep their query
  // (teamId, …); /workspace/people/:personId applies the same self-or-manager guard.
  {
    path: 'people/:personId',
    redirectTo: ({ params, queryParams }) =>
      inject(Router).createUrlTree(['/workspace/people', params['personId']], {
        queryParams: { ...queryParams, tab: 'analysis' },
      }),
  },
  {
    path: 'work',
    canActivate: [requireRoles(...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/work/work-shell').then((m) => m.WorkShell),
    children: [
      ...workChildren,
      {
        path: 'handoff',
        canActivate: [requireRoles(...ROUTE_ROLES.leadOnly)],
        loadComponent: () => import('./pages/work/work-handoff').then((m) => m.WorkHandoffPage),
      },
      {
        path: 'team-time',
        pathMatch: 'full',
        redirectTo: '/team/time',
      },
    ],
  },
  { path: 'pipeline', redirectTo: 'work/board', pathMatch: 'full' },
  // The old address of both calendars: mine is the calendar tab on /me, the team's kept its own page.
  {
    path: 'schedule',
    pathMatch: 'full',
    redirectTo: ({ queryParams: { scope, ...queryParams } }) =>
      inject(Router).createUrlTree(scope === 'team' ? ['/team/schedule'] : ['/me'], {
        queryParams: scope === 'team' ? queryParams : { tab: 'schedule' },
      }),
  },
  {
    path: 'queue',
    pathMatch: 'full',
    redirectTo: () =>
      inject(Router).createUrlTree(['/work/backlog'], {
        queryParams: { assign: 'unassigned' },
        queryParamsHandling: 'merge',
      }),
  },
  {
    path: 'teams',
    canActivate: [requireRoles(...ROUTE_ROLES.directory)],
    loadComponent: () => import('./pages/teams/teams').then((m) => m.TeamsPage),
  },
  {
    path: 'integrations',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/integrations/integrations').then((m) => m.IntegrationsPage),
  },
  {
    path: 'admin/scoring',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/admin').then((m) => m.AdminPage),
    data: { initialSection: 'scoring' },
  },
  {
    path: 'admin/cycles',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/admin').then((m) => m.AdminPage),
    data: { initialSection: 'cycles' },
  },
  {
    path: 'admin',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/admin').then((m) => m.AdminPage),
  },
  {
    path: 'admin/master-data',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () =>
      import('./pages/admin/master-data/admin-master-data').then((m) => m.AdminMasterDataPage),
  },
  {
    path: 'admin/people',
    redirectTo: 'workspace/people',
    pathMatch: 'full',
  },
  {
    path: 'admin/projects',
    canActivate: [requireRoles(...ROUTE_ROLES.adminProjects)],
    loadComponent: () => import('./pages/admin/projects/admin-projects').then((m) => m.AdminProjectsComponent),
  },
  {
    path: 'org/projects/:id',
    canActivate: [requireRoles(...ROUTE_ROLES.workspace)],
    loadComponent: () => import('./pages/project-detail/project-detail').then((m) => m.ProjectDetailPage),
  },
  {
    path: 'projects/:id',
    redirectTo: 'org/projects/:id',
    pathMatch: 'full',
  },
  {
    path: 'admin/feedback',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/feedback/admin-feedback').then((m) => m.AdminFeedbackPage),
  },
  {
    path: 'admin/holidays',
    pathMatch: 'full',
    redirectTo: () =>
      inject(Router).createUrlTree(['/team/schedule'], {
        queryParams: { tab: 'holidays' },
      }),
  },
  {
    path: 'admin/data-integration',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () =>
      import('./pages/admin/data-integration/admin-data-integration').then((m) => m.AdminDataIntegrationPage),
  },
  {
    path: 'admin/rubrics',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/rubrics/admin-rubrics').then((m) => m.AdminRubricsPage),
  },
  {
    path: 'admin/snapshot-check',
    canActivate: [requireRoles(...ROUTE_ROLES.admin)],
    loadComponent: () => import('./pages/admin/snapshot-check').then((m) => m.SnapshotCheckPage),
  },
  {
    path: 'mockup',
    redirectTo: 'quality/tickets',
    pathMatch: 'full',
  },
  {
    path: '**',
    canActivate: [requireRoles(...ROUTE_ROLES.everyone)],
    loadComponent: () => import('./pages/not-found/not-found').then((m) => m.NotFoundPage),
  },
];
