import { AccessRole } from './models';
import { roleSatisfies } from '../../../shared/domain/rbac';

export type NavLeaf = {
  id: string;
  text: string;
  iconCss: string;
  route: string;
  exact?: boolean;
  roles?: readonly AccessRole[];
  searchHidden?: boolean;
};

export type SidebarSubItem = {
  id: string;
  text: string;
  route: string;
  queryParams?: Record<string, string>;
  iconCss?: string;
  roles?: readonly AccessRole[];
  /** Shown to exactly these roles (no manager/executive inheritance), e.g. a member-only entry. */
  onlyRoles?: readonly AccessRole[];
  /** Menu name for a role that sees the same page under another name. */
  textFor?: Partial<Record<AccessRole, string>>;
};

export type SidebarNavItem = {
  id: string;
  text: string;
  iconCss: string;
  route: string;
  exact?: boolean;
  /** Menu name for a role that sees the same hub under another name. */
  textFor?: Partial<Record<AccessRole, string>>;
  children?: SidebarSubItem[];
};

export type SidebarSection = {
  id: string;
  label: string;
  items: SidebarNavItem[];
};

export type ContextualTab = {
  text: string;
  route: string;
  icon: string;
  active: boolean;
};

/** /admin sections that live in the "เกณฑ์ & รอบคะแนน" hub instead of "สิทธิ์ & ทะเบียน". */
export const SCORING_ADMIN_TABS: readonly string[] = ['scoring', 'cycles'];

/**
 * Hub navigation with flyout submenus — 10 hubs in two sections:
 * - Workspace section (6 hubs; members get 4, see `MEMBER_HIDDEN_HUBS`; child items filtered by role)
 * - Org & system section (4 hubs: people hub for lead+, scoring, sync and access hubs for admin)
 *
 * The names here are the only source for what a page is called: the sidebar, the hub tabs, ⌘K and
 * the page headers (`navLabel` / `navCrumb`) all read them, so a tab and the page it opens never differ.
 */
export const WORKSPACE_HUB_ITEMS: SidebarNavItem[] = [
  {
    id: 'hub-home',
    text: 'หน้าแรก',
    iconCss: 'e-icons e-user',
    route: '/me',
    exact: true,
    children: [
      { id: 'me-bento', text: 'ภาพรวมของฉัน', route: '/me', iconCss: 'e-icons e-home' },
      { id: 'me-privacy', text: 'ความเป็นส่วนตัวของฉัน', route: '/me/privacy', iconCss: 'e-icons e-lock' },
    ],
  },
  {
    id: 'hub-work',
    text: 'จัดการงาน',
    textFor: { member: 'งานของฉัน' },
    iconCss: 'e-icons e-timeline-work-week',
    route: '/work',
    children: [
      { id: 'wk-summary', text: 'งานตามกำหนดส่ง', route: '/work/summary', iconCss: 'e-icons e-timeline-today' },
      { id: 'wk-board', text: 'บอร์ด Kanban', route: '/work/board', iconCss: 'e-icons e-columns' },
      { id: 'wk-list', text: 'รายการใบงาน', route: '/work/list', iconCss: 'e-icons e-table' },
      { id: 'wk-timeline', text: 'ไทม์ไลน์ Gantt', route: '/work/timeline', iconCss: 'e-icons e-timeline-work-week' },
      { id: 'wk-backlog', text: 'งานรอเริ่ม', route: '/work/backlog', iconCss: 'e-icons e-folder' },
      { id: 'wk-projects', text: 'โปรเจกต์ที่ดูแล', textFor: { member: 'โปรเจกต์ของฉัน' }, route: '/work/projects', iconCss: 'e-icons e-folder' },
      { id: 'wk-handoff', text: 'งานค้าง & SLA', route: '/work/handoff', iconCss: 'e-icons e-clock', roles: ['admin', 'lead'] },
    ],
  },
  {
    id: 'hub-git',
    text: 'ภาพรวม & ทีม',
    iconCss: 'e-icons e-people',
    route: '/cockpit',
    children: [
      // Members start at /me, which already sums up their own work.
      { id: 'ov-cockpit', text: 'ภาพรวมทุกสายงาน', route: '/cockpit', iconCss: 'e-icons e-grid-view', roles: ['admin', 'executive', 'manager', 'lead'] },
      { id: 'gt-team', text: 'ผลงานทีม', route: '/team', iconCss: 'e-icons e-people', roles: ['admin', 'lead'] },
      // Lead keeps one people list at「คนในทีม」. Admin still has the team roster beside the org directory.
      { id: 'gt-team-members', text: 'สมาชิกทีม', route: '/team/members', iconCss: 'e-icons e-people', onlyRoles: ['admin', 'executive', 'manager'] },
      { id: 'gt-team-sched', text: 'ปฏิทินทีม & วันลา', route: '/team/schedule', iconCss: 'e-icons e-timeline-today', roles: ['admin', 'executive', 'manager', 'lead'] },
      {
        id: 'gt-holidays',
        text: 'วันหยุดบริษัท',
        route: '/team/schedule',
        queryParams: { tab: 'holidays' },
        iconCss: 'e-icons e-day',
        roles: ['admin', 'executive', 'manager', 'lead'],
      },
      { id: 'gt-team-time', text: 'ลงเวลาทีม', route: '/team/time', iconCss: 'e-icons e-day' },
      { id: 'gt-mygit', text: 'Git & MR ทีม', route: '/mygit', iconCss: 'e-icons e-refresh' },
      // Admin already opens this page from「เชื่อมต่อ & ซิงก์」. Lead has no sync hub, so the team group holds it.
      {
        id: 'gt-notify',
        text: 'แจ้งเตือน & AI Briefing',
        route: '/teams',
        iconCss: 'e-icons e-comment-show',
        onlyRoles: ['lead', 'executive', 'manager'],
      },
    ],
  },
  {
    id: 'hub-quality',
    text: 'คุณภาพ & คะแนน',
    iconCss: 'e-icons e-chart',
    route: '/quality/tickets',
    children: [
      { id: 'ql-tickets', text: 'ตารางคะแนน', route: '/quality/tickets', iconCss: 'e-icons e-table' },
      // The one page that compares everyone's index; other pages link here instead of repeating the numbers.
      { id: 'ql-people-board', text: 'กระดานดัชนีพนักงาน', route: '/people', iconCss: 'e-icons e-chart', roles: ['admin', 'executive', 'manager', 'lead'] },
      // Own analysis lives on the first page. The person page stays for looking at someone else.
      { id: 'ov-ols', text: 'วิเคราะห์คะแนนของฉัน', route: '/me', queryParams: { tab: 'analysis' }, iconCss: 'e-icons e-user', onlyRoles: ['member'] },
      { id: 'ql-disputes', text: 'ขอทบทวนคะแนน', route: '/quality/disputes', iconCss: 'e-icons e-edit' },
      { id: 'ql-ai', text: 'สัดส่วนงาน AI & Spike', route: '/quality/ai', iconCss: 'e-icons e-chart' },
      { id: 'ql-audit', text: 'ตรวจคุณภาพ QA', route: '/quality/audit', iconCss: 'e-icons e-check-box', roles: ['admin', 'manager', 'lead'] },
      { id: 'ql-reports', text: 'รายงาน', route: '/reports', iconCss: 'e-icons e-chart', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-data',
    text: 'ตรวจข้อมูล',
    iconCss: 'e-icons e-warning',
    route: '/quality/data-gaps',
    children: [
      { id: 'dt-gaps', text: 'ข้อมูลใบงานไม่ครบ', route: '/quality/data-gaps', iconCss: 'e-icons e-warning' },
      { id: 'dt-time', text: 'เวลาทำงานไม่ตรง & จุดติดขัด', route: '/quality/time-audit', iconCss: 'e-icons e-clock' },
    ],
  },
];

export const MANAGEMENT_HUB_ITEMS: SidebarNavItem[] = [
  {
    id: 'hub-org',
    text: 'องค์กร & บุคลากร',
    textFor: { lead: 'คนในทีม' },
    iconCss: 'e-icons e-people',
    route: '/workspace/people',
    children: [
      // The org chart (/org/structure) is a tab of this page.
      { id: 'org-people', text: 'พนักงาน & ทีม', textFor: { lead: 'คนในทีม' }, route: '/workspace/people', iconCss: 'e-icons e-people' },
      { id: 'org-projects', text: 'จัดการโปรเจกต์', route: '/admin/projects', iconCss: 'e-icons e-folder', roles: ['admin', 'executive', 'manager'] },
    ],
  },
  {
    id: 'hub-scoring',
    text: 'เกณฑ์ & รอบคะแนน',
    iconCss: 'e-icons e-bookmark',
    route: '/admin/rubrics',
    children: [
      { id: 'sc-rubrics', text: 'เกณฑ์คะแนน Rubric', route: '/admin/rubrics', iconCss: 'e-icons e-bookmark', roles: ['admin'] },
      { id: 'sc-weights', text: 'โควตา & น้ำหนัก', route: '/admin/scoring', iconCss: 'e-icons e-settings', roles: ['admin'] },
      { id: 'sc-cycles', text: 'รอบประเมิน', route: '/admin/cycles', iconCss: 'e-icons e-day', roles: ['admin'] },
      { id: 'sc-snapshot', text: 'ตรวจและล็อกคะแนน', route: '/admin/snapshot-check', iconCss: 'e-icons e-check-box', roles: ['admin'] },
    ],
  },
  {
    id: 'hub-sync',
    text: 'เชื่อมต่อ & ซิงก์',
    iconCss: 'e-icons e-refresh',
    route: '/integrations',
    children: [
      { id: 'adm-integrations', text: 'myProject · GitLab & Auto-SLA', route: '/integrations', iconCss: 'e-icons e-settings', roles: ['admin'] },
      {
        id: 'adm-data-integration',
        text: 'เชื่อมต่อข้อมูล HR',
        route: '/admin/data-integration',
        iconCss: 'e-icons e-refresh',
        roles: ['admin'],
      },
      { id: 'gt-notify', text: 'แจ้งเตือน & AI Briefing', route: '/teams', iconCss: 'e-icons e-comment-show', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-admin',
    text: 'สิทธิ์ & ทะเบียน',
    iconCss: 'e-icons e-lock',
    route: '/admin',
    children: [
      { id: 'adm-rbac', text: 'สิทธิ์ & บทบาท', route: '/admin', iconCss: 'e-icons e-lock', roles: ['admin'] },
      { id: 'adm-master-data', text: 'ทะเบียนระบบ', route: '/admin/master-data', iconCss: 'e-icons e-list-unordered', roles: ['admin'] },
      { id: 'adm-feedback', text: 'ความเห็นผู้ใช้', route: '/admin/feedback', iconCss: 'e-icons e-comment-show', roles: ['admin'] },
    ],
  },
];

/**
 * Whether a hub child is the page at `url`. Children that carry query params (`scope`, `tab`) match
 * only when those params match; a plain `/admin` child does not match the scoring tabs.
 */
export function isNavChildActive(child: Pick<SidebarSubItem, 'route' | 'queryParams'>, url: string): boolean {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath || '/').replace(/\/$/, '') || '/';
  const qs = new URLSearchParams(rawQuery || '');
  if (child.queryParams && Object.keys(child.queryParams).length > 0) {
    return path === child.route && Object.entries(child.queryParams).every(([k, v]) => qs.get(k) === v);
  }
  if (child.route === '/mygit' && qs.get('scope') === 'mine') return false;
  if (child.route === '/work/backlog' && qs.get('assign') === 'unassigned') return false;
  if (child.route === '/me' && !child.queryParams && qs.get('tab')) return false;
  if (child.route === '/team/schedule' && !child.queryParams && qs.get('tab') === 'holidays') return false;
  if (child.route === '/admin' && path === '/admin') return !SCORING_ADMIN_TABS.includes(qs.get('tab') ?? '');
  // The org chart and a team's workspace are opened from the tabs of the people directory, like a person's workspace.
  if (
    child.route === '/workspace/people' &&
    (path === '/org/structure' || path === '/org/teams' || path.startsWith('/org/teams/'))
  ) {
    return true;
  }
  return (
    path === child.route ||
    (child.route !== '/me' && child.route !== '/admin' && child.route !== '/team' && path.startsWith(child.route + '/'))
  );
}

function childVisible(child: SidebarSubItem, role: AccessRole): boolean {
  return child.onlyRoles ? child.onlyRoles.includes(role) : roleSatisfies(child.roles, role);
}

/** The hub as `role` sees it: its own name, and only the children that role may open. */
function hubForRole(item: SidebarNavItem, role: AccessRole): SidebarNavItem {
  return {
    ...item,
    text: item.textFor?.[role] ?? item.text,
    children: item.children
      ?.filter((child) => childVisible(child, role))
      .map((child) => ({ ...child, text: child.textFor?.[role] ?? child.text })),
  };
}

/** A member's team pages show only their own data, and their one analysis page sits with their scores. */
const MEMBER_HIDDEN_HUBS: readonly string[] = ['hub-git'];

export function buildSidebarSections(role: AccessRole): SidebarSection[] {
  const workspaceItems = WORKSPACE_HUB_ITEMS
    .filter((item) => !(role === 'member' && MEMBER_HIDDEN_HUBS.includes(item.id)))
    .map((item) => hubForRole(item, role));

  const sections: SidebarSection[] = [
    { id: 'sec-workspace', label: 'พื้นที่ทำงาน', items: workspaceItems },
  ];

  if (role === 'admin' || role === 'executive' || role === 'manager' || role === 'lead') {
    const mgmtItems = MANAGEMENT_HUB_ITEMS.filter(
      (item) => role === 'admin' || item.id === 'hub-org',
    ).map((item) => hubForRole(item, role));
    sections.push({
      id: 'sec-manage',
      label:
        role === 'admin'
          ? 'องค์กร & ระบบ'
          : role === 'executive'
          ? 'ภาพรวมองค์กร'
          : 'บริหารทีม',
      items: mgmtItems,
    });
  }

  return sections;
}

function hubsFor(role: AccessRole): SidebarNavItem[] {
  return buildSidebarSections(role).flatMap((section) => section.items);
}

function findNavChild(
  childId: string,
  role: AccessRole,
): { hub: SidebarNavItem; child: SidebarSubItem } | null {
  for (const hub of hubsFor(role)) {
    const child = hub.children?.find((c) => c.id === childId);
    if (child) return { hub, child };
  }
  // A page can be open for a role whose menu has no entry for it (e.g. inside a team workspace).
  for (const hub of [...WORKSPACE_HUB_ITEMS, ...MANAGEMENT_HUB_ITEMS]) {
    const child = hub.children?.find((c) => c.id === childId);
    if (child) {
      return {
        hub: { ...hub, text: hub.textFor?.[role] ?? hub.text },
        child: { ...child, text: child.textFor?.[role] ?? child.text },
      };
    }
  }
  return null;
}

/** Page title for a page header: the menu name of hub child `childId` as `role` sees it. */
export function navLabel(childId: string, role: AccessRole): string {
  return findNavChild(childId, role)?.child.text ?? '';
}

/** Breadcrumb for a page header:「hub > page」with the same names as the sidebar. */
export function navCrumb(childId: string, role: AccessRole): string {
  const hit = findNavChild(childId, role);
  return hit ? `${hit.hub.text} > ${hit.child.text}` : '';
}

/** The menu entry that is the page at `url` for `role`, if the menu has one. */
function activeNavChild(url: string, role: AccessRole): SidebarSubItem | null {
  const hubId = matchNavId(url, role);
  const hub = hubsFor(role).find((h) => h.id === hubId);
  return hub?.children?.find((c) => isNavChildActive(c, url)) ?? null;
}

/**
 * My calendar and my Git live as tabs on /me. The team pages still have their own menu entries,
 * and each links back to the matching tab. My calendar holds my time log and my leave, so both
 * team pages link back to that tab; it links to the team time log.
 */
const TEAM_SCOPE: Record<'schedule' | 'git', string> = {
  schedule: 'gt-team-time',
  git: 'gt-mygit',
};

export type ScopeLink = {
  text: string;
  pageName: string;
  route: string;
  /** Merged into the current params, so the filters stay; null takes that param off. */
  queryParams: { scope: string | null; tab: string | null };
};

function mineTab(url: string): 'schedule' | 'git' | null {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath || '/').replace(/\/$/, '') || '/';
  const tab = new URLSearchParams(rawQuery || '').get('tab');
  if (path === '/me' && (tab === 'schedule' || tab === 'git')) return tab;
  if (path === '/me/time') return 'schedule';
  return null;
}

/** The link from the page at `url` to its「ของทีม」or「ของฉัน」counterpart. */
export function otherScopePage(url: string, role: AccessRole): ScopeLink | null {
  const tab = mineTab(url);
  if (tab) {
    if (role === 'member') return null;
    const targetId = TEAM_SCOPE[tab];
    const target = hubsFor(role).flatMap((hub) => hub.children ?? []).find((child) => child.id === targetId);
    if (!target) return null;
    return {
      text: 'ดูของทีม',
      pageName: target.text,
      route: target.route,
      queryParams: { scope: null, tab: null },
    };
  }

  const here = activeNavChild(url, role)?.id;
  const teamTab = here === 'gt-team-time' || here === 'gt-team-sched' ? 'schedule' : here === 'gt-mygit' ? 'git' : null;
  if (!teamTab || role === 'member') return null;
  if (!hubsFor(role).some((hub) => hub.children?.some((child) => child.id === here))) return null;
  return {
    text: 'ดูของฉัน',
    pageName: teamTab === 'schedule' ? 'ปฏิทิน & เวลา' : 'Git & โค้ด',
    route: '/me',
    queryParams: { scope: null, tab: teamTab },
  };
}

/** Legacy exports kept for compatibility */
export const SHARED_WORKSPACE_SECTION: SidebarSection = {
  id: 'sec-workspace',
  label: 'พื้นที่ทำงาน',
  items: WORKSPACE_HUB_ITEMS,
};

export const MANAGER_SIDEBAR_SECTION: SidebarSection = {
  id: 'sec-team',
  label: 'บริหารทีม',
  items: MANAGEMENT_HUB_ITEMS.filter((i) => i.id === 'hub-org'),
};

export const ADMIN_SIDEBAR_SECTION: SidebarSection = {
  id: 'sec-admin',
  label: 'องค์กร & ระบบ',
  items: MANAGEMENT_HUB_ITEMS,
};

/**
 * เมนูกลุ่มแอดมิน (「องค์กร & ระบบ」) — ที่เดียวที่แอดมินเห็นข้อมูลทุกทีมในองค์กร
 * หน้าอื่นแอดมินเห็นเท่าทีมตัวเอง + ทีมที่อนุญาต เหมือนหัวหน้าทีม
 */
export function isAdminAreaPath(url: string): boolean {
  const path = (url.split('?')[0] || '/').replace(/\/+$/, '') || '/';
  // `/people` and `/teams` sit in workspace groups but still cover the whole organisation.
  const roots = new Set<string>(['/org', '/projects', '/teams', '/people', '/admin/holidays']);
  for (const hub of MANAGEMENT_HUB_ITEMS) {
    roots.add(hub.route);
    for (const child of hub.children ?? []) {
      roots.add(child.route);
    }
  }
  for (const root of roots) {
    if (path === root || path.startsWith(`${root}/`)) {
      return true;
    }
  }
  return false;
}

export function isManagerOrAdminOnlyPath(path: string): boolean {
  return (
    path.startsWith('/org/teams') ||
    path.startsWith('/workspace') ||
    path === '/people' ||
    path.startsWith('/queue') ||
    path.startsWith('/work/queue') ||
    path.startsWith('/work/handoff') ||
    path.startsWith('/quality/audit') ||
    path.startsWith('/insights/report') ||
    path.startsWith('/reports') ||
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/integrations') ||
    path === '/teams'
  );
}

export function buildContextualTabs(url: string, role: AccessRole): ContextualTab[] {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath || '/').replace(/\/$/, '') || '/';
  // The work shell and a team's own page already render their own tab bar — avoid a second hub bar.
  if (
    path === '/me' ||
    path === '/me/privacy' ||
    path === '/work' ||
    path.startsWith('/work/') ||
    path.startsWith('/org/teams/') ||
    path === '/queue' ||
    path.startsWith('/queue/')
  ) {
    return [];
  }

  // 1. Project detail: the catalog tab only for roles that can open the catalog.
  if (path.startsWith('/org/projects/') && path !== '/org/projects') {
    if (!canOpenProjectCatalog(role)) return [];
    return [
      { text: navLabel('org-projects', role), route: '/admin/projects', icon: 'e-icons e-folder', active: false },
      { text: 'รายละเอียด & CI/CD', route: path, icon: 'e-icons e-chart', active: true },
    ];
  }

  // 2. The hub's pages as tabs, for the hub this role has in its sidebar.
  const hubId = matchNavId(url, role);
  const hub = hubsFor(role).find((h) => h.id === hubId);
  if (!hub || !hub.children || hub.children.length <= 1) {
    return [];
  }

  const tabs = hub.children.map((c) => {
    const queryStr = c.queryParams ? '?' + new URLSearchParams(c.queryParams).toString() : '';
    return {
      text: c.text,
      route: c.route + queryStr,
      icon: c.iconCss || 'e-icons e-circle',
      active: isNavChildActive(c, url),
    };
  });
  // A page that is not one of the hub's tabs (opened from a link) gets no tab bar with nothing selected.
  return tabs.some((tab) => tab.active) ? tabs : [];
}

/** Roles that may open the project catalog (/admin/projects) — the same list as its menu entry. */
function canOpenProjectCatalog(role: AccessRole): boolean {
  const entry = MANAGEMENT_HUB_ITEMS.flatMap((hub) => hub.children ?? []).find((c) => c.id === 'org-projects');
  return roleSatisfies(entry?.roles, role);
}

/** Menu entries for ⌘K search, taken from the sidebar hubs so both always match. */
export function leavesFor(role: AccessRole): NavLeaf[] {
  const seen = new Set<string>();
  const out: NavLeaf[] = [];
  for (const section of buildSidebarSections(role)) {
    for (const hub of section.items) {
      for (const child of hub.children ?? []) {
        const route = child.queryParams
          ? `${child.route}?${new URLSearchParams(child.queryParams).toString()}`
          : child.route;
        if (seen.has(route)) continue;
        seen.add(route);
        out.push({ id: child.id, text: child.text, iconCss: child.iconCss ?? hub.iconCss, route });
      }
    }
  }
  return out;
}

export function matchNavId(url: string, role: AccessRole = 'member'): string {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath || '/').replace(/\/$/, '') || '/';
  const queryParams = new URLSearchParams(rawQuery || '');
  const scope = queryParams.get('scope');

  // Members have no「ทีม」hub: the team pages they can open show their own data and sit under「หน้าแรก」,
  // as does their own workspace (opened from /me).
  if (
    role === 'member' &&
    (path === '/team' ||
      path.startsWith('/team/') ||
      path === '/mygit' ||
      path.startsWith('/mygit/') ||
      path.startsWith('/workspace/people/'))
  ) {
    return 'hub-home';
  }
  // A project page for roles without the catalog: they come from a ticket or the timeline.
  if ((path.startsWith('/org/projects/') || path.startsWith('/projects/')) && !canOpenProjectCatalog(role)) {
    return 'hub-work';
  }

  // A member's own analysis is a tab of the first page, opened from the scores menu.
  if (role === 'member' && path === '/me' && queryParams.get('tab') === 'analysis') {
    return 'hub-quality';
  }
  // Hub 1: หน้าแรก
  if (
    path === '/me' ||
    path.startsWith('/me/') ||
    (path === '/mygit' && scope === 'mine')
  ) {
    return 'hub-home';
  }
  // Hub: คุณภาพ & คะแนน (รวมวิเคราะห์รายคน)
  if (
    path === '/insights/ols' ||
    path === '/insights' ||
    (path.startsWith('/insights/') && path !== '/insights/report') ||
    (path.startsWith('/analytics') && !path.startsWith('/analytics/time-audit'))
  ) {
    return 'hub-quality';
  }
  // ตรวจข้อมูล
  if (
    path === '/insights/report' ||
    path === '/quality/data-gaps' ||
    path === '/quality/time-audit' ||
    path === '/analytics/time-audit'
  ) {
    return 'hub-data';
  }
  // Hub: ภาพรวม & ทีม
  if (
    path === '/cockpit' ||
    path.startsWith('/cockpit/') ||
    path === '/team' ||
    path === '/mygit' ||
    path.startsWith('/mygit/') ||
    path === '/team/schedule' ||
    path.startsWith('/admin/holidays') ||
    path === '/team/time'
  ) {
    return role === 'member' ? 'hub-home' : 'hub-git';
  }
  // Hub 3: งานทีม / งานของฉัน
  if (
    path === '/work' ||
    path.startsWith('/work/') ||
    path === '/queue' ||
    path.startsWith('/queue/')
  ) {
    return 'hub-work';
  }
  // Hub: คุณภาพ & คะแนน
  if (
    path === '/quality' ||
    path.startsWith('/quality/') ||
    path === '/tickets' ||
    path.startsWith('/tickets/') ||
    path === '/reports' ||
    path.startsWith('/reports/') ||
    path === '/people' ||
    (role === 'member' && path.startsWith('/people/'))
  ) {
    return 'hub-quality';
  }
  // Hub: องค์กร & บุคลากร
  if (
    path.startsWith('/workspace/people') ||
    path.startsWith('/people/') ||
    path.startsWith('/org/structure') ||
    path === '/org/teams' ||
    path.startsWith('/org/teams/') ||
    path.startsWith('/org/projects') ||
    path.startsWith('/projects/') ||
    path.startsWith('/admin/projects')
  ) {
    return role === 'member' ? 'hub-home' : 'hub-org';
  }
  // Hub: เกณฑ์ & รอบคะแนน
  if (
    path.startsWith('/admin/rubrics') ||
    path.startsWith('/admin/scoring') ||
    path.startsWith('/admin/cycles') ||
    path.startsWith('/admin/snapshot-check') ||
    (path === '/admin' && SCORING_ADMIN_TABS.includes(queryParams.get('tab') ?? ''))
  ) {
    return role === 'admin' ? 'hub-scoring' : 'hub-git';
  }
  // เชื่อมต่อ & ซิงก์
  if (
    path.startsWith('/integrations') ||
    path.startsWith('/admin/data-integration') ||
    path === '/teams'
  ) {
    return role === 'admin' ? 'hub-sync' : 'hub-git';
  }
  // สิทธิ์ & ทะเบียน
  if (
    path === '/admin' ||
    path.startsWith('/admin/')
  ) {
    return role === 'admin' ? 'hub-admin' : 'hub-git';
  }

  return role === 'member' ? 'hub-home' : 'hub-git';
}

/** Name of the page at `url`: its menu name when the menu has it, else a name for the off-menu page. */
export function screenTitle(url: string, role: AccessRole = 'member'): string {
  const fromMenu = activeNavChild(url, role);
  if (fromMenu) return fromMenu.text;
  const isMember = role === 'member';
  const rawPath = url.split('?')[0];
  if (rawPath === '/reports' || rawPath.startsWith('/reports/')) return 'รายงาน';

  if (rawPath === '/me/privacy') return 'ความเป็นส่วนตัวของฉัน';
  if (rawPath === '/me' && new URLSearchParams(url.split('?')[1] || '').get('tab') === 'analysis' && isMember) {
    return 'วิเคราะห์คะแนนของฉัน';
  }
  if (rawPath === '/me' || rawPath === '/me/time') return 'ภาพรวมของฉัน';
  if (rawPath === '/team/time' || rawPath === '/work/team-time') return isMember ? 'เวลาทีมของฉัน' : 'ลงเวลาทีม';
  if (rawPath === '/team/schedule') return 'ปฏิทินทีม & วันลา';
  if (rawPath === '/team/members' || rawPath.startsWith('/team/members/')) return 'สมาชิกทีม';
  if (rawPath === '/team' || rawPath.startsWith('/team/')) return isMember ? 'ทีมของฉัน' : 'ผลงานทีม';
  if (url.startsWith('/workspace/people')) {
    if (isMember) return 'งานและคะแนนของฉัน';
    return role === 'admin' ? 'พนักงาน & ทีม' : 'คนในทีม';
  }
  if (url.startsWith('/quality/audit')) return 'ตรวจคุณภาพ QA';
  if (url.startsWith('/quality/time-audit') || url.startsWith('/analytics/time-audit')) {
    return isMember ? 'เวลาทำงานของฉัน' : 'เวลาทำงานไม่ตรง';
  }
  if (url.startsWith('/quality/data-gaps')) {
    return isMember ? 'ข้อมูลใบงานของฉัน' : 'ข้อมูลใบงานไม่ครบ';
  }
  if (url.startsWith('/quality/disputes') || url.startsWith('/tickets/disputes')) {
    return isMember ? 'ขอทบทวนคะแนนของฉัน' : 'ขอทบทวนคะแนน';
  }
  if (url.startsWith('/quality/tickets') || url.startsWith('/tickets')) {
    return isMember ? 'คะแนนใบงานของฉัน' : 'ตารางคะแนนใบงาน';
  }
  if (url.startsWith('/insights/ols')) {
    return isMember ? 'วิเคราะห์คะแนนของฉัน' : 'วิเคราะห์รายคน';
  }
  if (url.startsWith('/quality/ai') || url.startsWith('/insights/ai') || url.startsWith('/ai')) {
    return isMember ? 'งาน AI & Spike ของฉัน' : 'สัดส่วนงาน AI & Spike';
  }
  if (url.startsWith('/insights/report')) return 'ข้อมูลผิดปกติ & จุดติดขัด';
  if (url.startsWith('/mygit') || url.startsWith('/insights/mygit')) {
    return isMember ? 'Git & MR ของฉัน' : 'Git & MR';
  }
  if (url.startsWith('/quality')) return isMember ? 'คะแนน & วิเคราะห์ของฉัน' : 'คะแนน & วิเคราะห์';
  if (url.startsWith('/insights')) return isMember ? 'วิเคราะห์ & Git MR' : 'วิเคราะห์ & ซิงก์';
  if (url.startsWith('/org/teams/') && url.includes('/people')) return 'ทีม · คน';
  if (url.startsWith('/org/teams/') && url.includes('/work')) return 'ทีม · งาน';
  if (url.startsWith('/org/teams/') && url.includes('/tickets')) return 'ทีม · คะแนน';
  if (url.startsWith('/org/teams/') && url.includes('/cockpit')) return 'ทีม · ภาพรวม';
  if (url.startsWith('/org/teams')) {
    return role === 'admin' ? 'พนักงาน & ทีม' : 'คนในทีม';
  }
  if (url.startsWith('/org/structure')) return 'โครงสร้างองค์กร & แผนก';
  if (url.startsWith('/org/projects') || url.startsWith('/projects/')) return 'รายละเอียดโปรเจกต์';
  if (url.startsWith('/cockpit')) return isMember ? 'ภาพรวมของฉัน' : 'ภาพรวมทุกสายงาน';
  if (url.startsWith('/admin/feedback')) return 'ความเห็นผู้ใช้';
  if (url.startsWith('/admin/holidays')) return 'วันหยุดบริษัท';
  if (url.startsWith('/team/schedule') && new URLSearchParams(url.split('?')[1] || '').get('tab') === 'holidays') {
    return 'วันหยุดบริษัท';
  }
  if (url.startsWith('/admin/data-integration')) return 'เชื่อมต่อข้อมูล HR';
  if (url.startsWith('/admin/master-data')) return 'ทะเบียนระบบ';
  if (url.startsWith('/admin/projects')) return 'จัดการโปรเจกต์';
  if (url.startsWith('/admin/rubrics')) return 'เกณฑ์คะแนน';
  if (url.startsWith('/admin/snapshot-check')) return 'ตรวจและล็อกคะแนน';
  if (url.startsWith('/work/handoff')) return 'งานค้าง & SLA';
  if (url.startsWith('/work/queue') || url.startsWith('/queue')) return 'คิวจ่ายงาน';
  if (url.startsWith('/work/board')) return isMember ? 'บอร์ดงานของฉัน' : 'บอร์ดงาน';
  if (url.startsWith('/work/timeline')) return isMember ? 'ไทม์ไลน์ของฉัน' : 'ไทม์ไลน์งาน';
  if (url.startsWith('/work/projects')) return isMember ? 'โปรเจกต์ของฉัน' : 'โปรเจกต์ที่ดูแล';
  if (url.startsWith('/work')) return isMember ? 'งานของฉัน' : 'งานทีม';
  if (url.startsWith('/me')) return 'หน้าแรก';
  if (url.startsWith('/login')) return 'เข้าสู่ระบบ';
  if (url.split('?')[0] === '/analytics') return 'ไม่พบหน้านี้';
  if (url.startsWith('/analytics')) return 'วิเคราะห์ข้อมูล';
  if (url.startsWith('/people/')) return 'โปรไฟล์พนักงาน';
  if (url.startsWith('/people')) return 'กระดานดัชนีพนักงาน';
  if (url.startsWith('/teams')) return 'แจ้งเตือน & AI Briefing';
  if (url.startsWith('/integrations')) return 'เชื่อมต่อระบบ';
  if (url.startsWith('/admin')) return 'สิทธิ์ & ตั้งค่า';
  return 'ไม่พบหน้านี้';
}
