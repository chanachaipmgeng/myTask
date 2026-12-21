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

export type NavGroup = {
  id: string;
  text: string;
  expanded: boolean;
  roles?: readonly AccessRole[];
  children: NavLeaf[];
};

export type SidebarSubItem = {
  id: string;
  text: string;
  route: string;
  queryParams?: Record<string, string>;
  iconCss?: string;
  roles?: readonly AccessRole[];
};

export type SidebarNavItem = {
  id: string;
  text: string;
  iconCss: string;
  route: string;
  exact?: boolean;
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

/** /admin sections that live in the "คะแนน: เกณฑ์ & รอบประเมิน" hub instead of "ตั้งค่าระบบ & ซิงก์". */
export const SCORING_ADMIN_TABS: readonly string[] = ['scoring', 'cycles'];

/**
 * Hub navigation with hover flyout submenus:
 * - Workspace section (5 hubs for all roles, child items filtered by role)
 * - Org & system section (people hub for lead+, scoring and settings hubs for admin)
 */
export const WORKSPACE_HUB_ITEMS: SidebarNavItem[] = [
  {
    id: 'hub-home',
    text: 'พื้นที่ของฉัน',
    iconCss: 'e-icons e-user',
    route: '/me',
    exact: true,
    children: [
      { id: 'me-bento', text: 'ภาพรวมของฉัน', route: '/me', iconCss: 'e-icons e-home' },
      { id: 'me-schedule', text: 'ปฏิทิน & วันลาของฉัน', route: '/schedule', iconCss: 'e-icons e-timeline-today' },
      { id: 'me-git', text: 'Git & MR ของฉัน', route: '/mygit', queryParams: { scope: 'mine' }, iconCss: 'e-icons e-refresh' },
    ],
  },
  {
    id: 'hub-cockpit',
    text: 'ภาพรวม & วิเคราะห์',
    iconCss: 'e-icons e-grid-view',
    route: '/cockpit',
    children: [
      // Members start at /me, which already sums up their own work.
      { id: 'ov-cockpit', text: 'ภาพรวมงาน', route: '/cockpit', iconCss: 'e-icons e-grid-view', roles: ['admin', 'executive', 'manager', 'lead'] },
      { id: 'ov-ols', text: 'วิเคราะห์รายคน', route: '/insights/ols', iconCss: 'e-icons e-user' },
      { id: 'ov-people-board', text: 'กระดานดัชนีพนักงาน', route: '/people', iconCss: 'e-icons e-chart', roles: ['admin', 'executive', 'manager', 'lead'] },
      { id: 'ov-ai', text: 'สัดส่วนงาน AI & Spike', route: '/quality/ai', iconCss: 'e-icons e-chart' },
      { id: 'ov-reports', text: 'รายงาน', route: '/reports', iconCss: 'e-icons e-chart', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-work',
    text: 'จัดการงาน',
    iconCss: 'e-icons e-timeline-work-week',
    route: '/work',
    children: [
      { id: 'wk-summary', text: 'สรุปงาน', route: '/work/summary', iconCss: 'e-icons e-home' },
      { id: 'wk-board', text: 'บอร์ด Kanban', route: '/work/board', iconCss: 'e-icons e-columns' },
      { id: 'wk-list', text: 'รายการใบงาน', route: '/work/list', iconCss: 'e-icons e-table' },
      { id: 'wk-timeline', text: 'ไทม์ไลน์ Gantt', route: '/work/timeline', iconCss: 'e-icons e-timeline-work-week' },
      { id: 'wk-backlog', text: 'งานรอจัด', route: '/work/backlog', iconCss: 'e-icons e-folder' },
      { id: 'wk-handoff', text: 'งานค้าง & SLA', route: '/work/handoff', iconCss: 'e-icons e-clock', roles: ['admin', 'lead'] },
    ],
  },
  {
    id: 'hub-git',
    text: 'ทีม',
    iconCss: 'e-icons e-people',
    route: '/mygit',
    children: [
      { id: 'gt-team', text: 'แดชบอร์ดทีม', route: '/team', iconCss: 'e-icons e-people', roles: ['admin', 'lead'] },
      { id: 'gt-team-sched', text: 'ปฏิทินทีม & วันลา', route: '/team/schedule', iconCss: 'e-icons e-timeline-today', roles: ['admin', 'executive', 'manager', 'lead'] },
      { id: 'gt-team-time', text: 'ลงเวลาทีม', route: '/team/time', iconCss: 'e-icons e-day' },
      { id: 'gt-mygit', text: 'Git & MR ทีม', route: '/mygit', iconCss: 'e-icons e-refresh' },
      { id: 'gt-notify', text: 'แจ้งเตือน & AI Briefing', route: '/teams', iconCss: 'e-icons e-comment-show', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-quality',
    text: 'คุณภาพ & คะแนน',
    iconCss: 'e-icons e-chart',
    route: '/quality/tickets',
    children: [
      { id: 'ql-tickets', text: 'ตารางคะแนน', route: '/quality/tickets', iconCss: 'e-icons e-table' },
      { id: 'ql-disputes', text: 'ขอทบทวนคะแนน', route: '/quality/disputes', iconCss: 'e-icons e-edit' },
      { id: 'ql-audit', text: 'ตรวจคุณภาพ QA', route: '/quality/audit', iconCss: 'e-icons e-check-box', roles: ['admin', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-data',
    text: 'ตรวจข้อมูล',
    iconCss: 'e-icons e-warning',
    route: '/quality/data-gaps',
    children: [
      { id: 'dt-gaps', text: 'ข้อมูลใบงานไม่ครบ', route: '/quality/data-gaps', iconCss: 'e-icons e-warning' },
      { id: 'dt-time', text: 'เวลาทำงานไม่ตรง', route: '/quality/time-audit', iconCss: 'e-icons e-clock' },
      { id: 'dt-risk', text: 'ข้อมูลซิงก์ & ความเสี่ยง', route: '/insights/report', iconCss: 'e-icons e-chart', roles: ['admin', 'lead'] },
    ],
  },
];

export const MANAGEMENT_HUB_ITEMS: SidebarNavItem[] = [
  {
    id: 'hub-org',
    text: 'องค์กร & บุคลากร',
    iconCss: 'e-icons e-people',
    route: '/workspace/people',
    children: [
      { id: 'org-structure', text: 'โครงสร้างองค์กร & แผนก', route: '/org/structure', iconCss: 'e-icons e-organization', roles: ['admin', 'executive', 'manager', 'lead'] },
      { id: 'org-people', text: 'ทำเนียบพนักงาน & ทีม', route: '/workspace/people', iconCss: 'e-icons e-people' },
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
      { id: 'sc-weights', text: 'โควตา & น้ำหนัก', route: '/admin', queryParams: { tab: 'scoring' }, iconCss: 'e-icons e-settings', roles: ['admin'] },
      { id: 'sc-cycles', text: 'รอบประเมิน', route: '/admin', queryParams: { tab: 'cycles' }, iconCss: 'e-icons e-day', roles: ['admin'] },
      { id: 'sc-snapshot', text: 'ตรวจก่อนล็อกคะแนน', route: '/admin/snapshot-check', iconCss: 'e-icons e-check-box', roles: ['admin'] },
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
      { id: 'adm-holidays', text: 'ปฏิทินวันหยุด', route: '/admin/holidays', iconCss: 'e-icons e-day', roles: ['admin'] },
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
  if (child.route === '/schedule' && qs.get('scope') === 'team') return false;
  if (child.route === '/work/backlog' && qs.get('assign') === 'unassigned') return false;
  if (child.route === '/admin' && path === '/admin') return !SCORING_ADMIN_TABS.includes(qs.get('tab') ?? '');
  return (
    path === child.route ||
    (child.route !== '/me' && child.route !== '/admin' && child.route !== '/team' && path.startsWith(child.route + '/'))
  );
}

export function buildSidebarSections(role: AccessRole): SidebarSection[] {
  const filterChildren = (children?: SidebarSubItem[]): SidebarSubItem[] | undefined => {
    if (!children) return undefined;
    return children.filter((c) => roleSatisfies(c.roles, role));
  };

  const workspaceItems = WORKSPACE_HUB_ITEMS
    .filter((item) => !(role === 'member' && item.id === 'hub-git'))
    .map((item) => ({
      ...item,
      text:
        role === 'member' && item.id === 'hub-work'
          ? 'งานของฉัน'
          : role === 'member' && item.id === 'hub-cockpit'
            ? 'วิเคราะห์ & AI'
            : item.text,
      route:
        item.id === 'hub-git' && role !== 'member'
          ? '/team'
          : role === 'member' && item.id === 'hub-cockpit'
            ? '/insights/ols'
            : item.route,
      children: filterChildren(item.children),
    }));

  const sections: SidebarSection[] = [
    { id: 'sec-workspace', label: 'พื้นที่ทำงาน', items: workspaceItems },
  ];

  if (role === 'admin' || role === 'executive' || role === 'manager' || role === 'lead') {
    const mgmtItems = MANAGEMENT_HUB_ITEMS.filter(
      (item) => role === 'admin' || item.id === 'hub-org',
    ).map((item) => ({
      ...item,
      text: role === 'lead' && item.id === 'hub-org' ? 'คนในทีม' : item.text,
      children: filterChildren(item.children),
    }));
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
  const roots = new Set<string>(['/org', '/projects', '/teams', '/people']);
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
  // Work and quality shells already render their own tab bar — avoid a second hub bar.
  if (
    path === '/me/privacy' ||
    path === '/work' ||
    path.startsWith('/work/') ||
    path === '/queue' ||
    path.startsWith('/queue/')
  ) {
    return [];
  }

  // 1. Project Detail View special tab
  if (path.startsWith('/org/projects/') && path !== '/org/projects') {
    return [
      { text: 'จัดการโปรเจกต์', route: '/admin/projects', icon: 'e-icons e-folder', active: false },
      { text: 'รายละเอียด & CI/CD', route: path, icon: 'e-icons e-chart', active: true },
    ];
  }

  // 2. Map from 7 Hubs to Synchronized Top Pill Tabs
  const hubId = matchNavId(url, role);
  const allHubs = [...WORKSPACE_HUB_ITEMS, ...MANAGEMENT_HUB_ITEMS];
  const hub = allHubs.find((h) => h.id === hubId);
  if (!hub || !hub.children || hub.children.length <= 1) {
    return [];
  }

  // Filter children allowed for this role
  const allowedChildren = hub.children.filter((c) => roleSatisfies(c.roles, role));
  if (allowedChildren.length <= 1) {
    return [];
  }

  return allowedChildren.map((c) => {
    const queryStr = c.queryParams ? '?' + new URLSearchParams(c.queryParams).toString() : '';
    return {
      text: c.text,
      route: c.route + queryStr,
      icon: c.iconCss || 'e-icons e-circle',
      active: isNavChildActive(c, url),
    };
  });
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

  // Hub 1: พื้นที่ของฉัน
  if (
    path === '/me' ||
    path === '/me/privacy' ||
    (path === '/schedule' && scope !== 'team') ||
    (path === '/mygit' && scope === 'mine')
  ) {
    return 'hub-home';
  }
  // Hub 2: ภาพรวม & วิเคราะห์
  if (
    path === '/cockpit' ||
    path.startsWith('/cockpit/') ||
    path === '/insights' ||
    path.startsWith('/insights/') ||
    path === '/reports' ||
    path.startsWith('/reports/') ||
    path === '/quality/ai' ||
    (path === '/people' && role !== 'member') ||
    (path.startsWith('/analytics') && !path.startsWith('/analytics/time-audit'))
  ) {
    // /insights/report belongs to the data-check hub (below).
    if (path !== '/insights/report') return 'hub-cockpit';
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
  // Hub 4: ทีม
  if (
    path === '/team' ||
    path === '/mygit' ||
    path.startsWith('/mygit/') ||
    path === '/team/schedule' ||
    path === '/team/time' ||
    path === '/teams' ||
    (path === '/schedule' && scope === 'team')
  ) {
    return 'hub-git';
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
  // Hub 5: คุณภาพ & คะแนน
  if (
    path === '/quality' ||
    path.startsWith('/quality/') ||
    path === '/tickets' ||
    path.startsWith('/tickets/') ||
    (role === 'member' && path.startsWith('/people/'))
  ) {
    return 'hub-quality';
  }
  // Hub 6: องค์กร & บุคลากร
  if (
    path.startsWith('/workspace/people') ||
    path === '/people' ||
    path.startsWith('/people/') ||
    path.startsWith('/org/structure') ||
    path === '/org/teams' ||
    path.startsWith('/org/teams/') ||
    path.startsWith('/org/projects') ||
    path.startsWith('/projects/') ||
    path.startsWith('/admin/projects')
  ) {
    return role === 'member' ? 'hub-cockpit' : 'hub-org';
  }
  // Hub 7: คะแนน: เกณฑ์ & รอบประเมิน
  if (
    path.startsWith('/admin/rubrics') ||
    path.startsWith('/admin/snapshot-check') ||
    (path === '/admin' && SCORING_ADMIN_TABS.includes(queryParams.get('tab') ?? ''))
  ) {
    return role === 'admin' ? 'hub-scoring' : 'hub-cockpit';
  }
  // เชื่อมต่อ & ซิงก์
  if (
    path.startsWith('/integrations') ||
    path.startsWith('/admin/data-integration') ||
    path.startsWith('/admin/holidays')
  ) {
    return role === 'admin' ? 'hub-sync' : 'hub-cockpit';
  }
  // สิทธิ์ & ทะเบียน
  if (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/integrations') ||
    path === '/teams'
  ) {
    return role === 'admin' ? 'hub-admin' : 'hub-cockpit';
  }

  return role === 'member' ? 'hub-home' : 'hub-cockpit';
}

export function screenTitle(url: string, role: AccessRole = 'member'): string {
  const isMember = role === 'member';
  const [rawPath, rawQuery] = url.split('?');
  if (rawPath === '/reports' || rawPath.startsWith('/reports/')) return 'รายงาน';
  const queryParams = new URLSearchParams(rawQuery || '');
  const scope = queryParams.get('scope');

  if (rawPath === '/me/privacy') return 'ความเป็นส่วนตัวของฉัน';
  if (rawPath === '/team/time' || rawPath === '/work/team-time') return isMember ? 'เวลาทีมของฉัน' : 'ลงเวลาทีม';
  if (rawPath === '/team/schedule' || (rawPath === '/schedule' && scope === 'team')) return 'ปฏิทินทีม & วันลา';
  if (rawPath === '/schedule') return 'ปฏิทิน & วันลาของฉัน';
  if (rawPath === '/team' || rawPath.startsWith('/team/')) return isMember ? 'ทีมของฉัน' : 'แดชบอร์ดทีม';
  if (url.startsWith('/workspace/people')) {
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
    return isMember ? 'วิเคราะห์รายคนของฉัน' : 'วิเคราะห์รายคน';
  }
  if (url.startsWith('/quality/ai') || url.startsWith('/insights/ai') || url.startsWith('/ai')) {
    return isMember ? 'งาน AI & Spike ของฉัน' : 'สัดส่วนงาน AI & Spike';
  }
  if (url.startsWith('/insights/report')) return 'ข้อมูลซิงก์ & ความเสี่ยง';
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
  if (url.startsWith('/cockpit')) return isMember ? 'ภาพรวมของฉัน' : 'ภาพรวมงาน';
  if (url.startsWith('/admin/feedback')) return 'ความเห็นผู้ใช้';
  if (url.startsWith('/admin/holidays')) return 'ปฏิทินวันหยุด';
  if (url.startsWith('/admin/data-integration')) return 'เชื่อมต่อข้อมูล HR';
  if (url.startsWith('/admin/master-data')) return 'ทะเบียนระบบ';
  if (url.startsWith('/admin/projects')) return 'จัดการโปรเจกต์';
  if (url.startsWith('/admin/rubrics')) return 'เกณฑ์คะแนน';
  if (url.startsWith('/admin/snapshot-check')) return 'ตรวจก่อนล็อกคะแนน';
  if (url.startsWith('/work/team-time')) return isMember ? 'ลงเวลางานของฉัน' : 'ลงเวลาทีม';
  if (url.startsWith('/work/handoff')) return 'งานค้าง & SLA';
  if (url.startsWith('/work/queue') || url.startsWith('/queue')) return 'คิวจ่ายงาน';
  if (url.startsWith('/work/board')) return isMember ? 'บอร์ดงานของฉัน' : 'บอร์ดงาน';
  if (url.startsWith('/work/timeline')) return isMember ? 'ไทม์ไลน์ของฉัน' : 'ไทม์ไลน์งาน';
  if (url.startsWith('/work')) return isMember ? 'งานของฉัน' : 'งานทีม';
  if (url.startsWith('/schedule')) return isMember ? 'ปฏิทินงานของฉัน' : 'ปฏิทิน & วันลา';
  if (url.startsWith('/me')) return 'พื้นที่ของฉัน';
  if (url.startsWith('/login')) return 'เข้าสู่ระบบ';
  if (url.startsWith('/analytics')) return 'วิเคราะห์ข้อมูล';
  if (url.startsWith('/people/')) return 'โปรไฟล์พนักงาน';
  if (url.startsWith('/people')) return 'กระดานดัชนีพนักงาน';
  if (url.startsWith('/teams')) return 'แจ้งเตือน & AI Briefing';
  if (url.startsWith('/integrations')) return 'เชื่อมต่อระบบ';
  if (url.startsWith('/admin')) return 'สิทธิ์ & ตั้งค่า';
  return 'แดชบอร์ดทีม';
}

export const titleForUrl = screenTitle;
