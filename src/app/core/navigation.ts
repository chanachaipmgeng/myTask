import { AccessRole } from './models';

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

/**
 * 7-Hub Enterprise Navigation with Hover Flyout Submenus:
 * - Workspace section (5 Hubs for all roles, child items filtered by role)
 * - Org & Admin section (2 Hubs for Lead / Admin)
 */
export const WORKSPACE_HUB_ITEMS: SidebarNavItem[] = [
  {
    id: 'hub-home',
    text: 'พื้นที่ของฉัน',
    iconCss: 'e-icons e-user',
    route: '/me',
    exact: true,
    children: [
      { id: 'me-bento', text: 'งานของฉัน', route: '/me', iconCss: 'e-icons e-home' },
      { id: 'me-schedule', text: 'ปฏิทิน & วันลาของฉัน', route: '/schedule', iconCss: 'e-icons e-timeline-today' },
      { id: 'me-git', text: 'Git & MR ของฉัน', route: '/mygit', queryParams: { scope: 'mine' }, iconCss: 'e-icons e-refresh' },
      { id: 'me-privacy', text: 'ความเป็นส่วนตัวของฉัน', route: '/me/privacy', iconCss: 'e-icons e-lock' },
    ],
  },
  {
    id: 'hub-cockpit',
    text: 'ภาพรวม & วิเคราะห์',
    iconCss: 'e-icons e-grid-view',
    route: '/cockpit',
    children: [
      { id: 'ov-cockpit', text: 'ภาพรวมงาน', route: '/cockpit', iconCss: 'e-icons e-grid-view' },
      { id: 'ov-report', text: 'วิเคราะห์ทีม', route: '/quality/report', iconCss: 'e-icons e-chart', roles: ['admin', 'lead'] },
      { id: 'ov-time-audit', text: 'ตรวจสอบเวลาทำงาน', route: '/quality/time-audit', iconCss: 'e-icons e-clock' },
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
      { id: 'wk-backlog', text: 'งานรอจัด (Backlog)', route: '/work/backlog', iconCss: 'e-icons e-folder' },
      { id: 'wk-queue', text: 'คิวจ่ายงาน & AI Match', route: '/work/queue', iconCss: 'e-icons e-list-unordered', roles: ['admin', 'lead'] },
      { id: 'wk-handoff', text: 'งานค้าง & SLA', route: '/work/handoff', iconCss: 'e-icons e-clock', roles: ['admin', 'lead'] },
      { id: 'wk-team-time', text: 'ลงเวลาทีม', route: '/work/team-time', iconCss: 'e-icons e-day' },
    ],
  },
  {
    id: 'hub-git',
    text: 'ทีม & โค้ด',
    iconCss: 'e-icons e-people',
    route: '/mygit',
    children: [
      { id: 'gt-team', text: 'แดชบอร์ดทีม', route: '/team', iconCss: 'e-icons e-people', roles: ['admin', 'lead'] },
      { id: 'gt-mygit', text: 'Git & MR / Branch', route: '/mygit', iconCss: 'e-icons e-refresh' },
      { id: 'gt-team-sched', text: 'ปฏิทินทีม & วันลา', route: '/team/schedule', iconCss: 'e-icons e-timeline-today', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
  {
    id: 'hub-quality',
    text: 'คุณภาพ & คะแนน',
    iconCss: 'e-icons e-chart',
    route: '/quality/tickets',
    children: [
      { id: 'ql-tickets', text: 'ตารางคะแนน', route: '/quality/tickets', iconCss: 'e-icons e-table' },
      { id: 'ql-ols', text: 'วิเคราะห์รายคน', route: '/quality/ols', iconCss: 'e-icons e-user' },
      { id: 'ql-disputes', text: 'ขอทบทวนคะแนน', route: '/quality/disputes', iconCss: 'e-icons e-edit' },
      { id: 'ql-ai', text: 'งาน AI & Spike', route: '/quality/ai', iconCss: 'e-icons e-chart' },
      { id: 'ql-audit', text: 'ตรวจคุณภาพ QA', route: '/quality/audit', iconCss: 'e-icons e-check-box', roles: ['admin', 'manager', 'lead'] },
      { id: 'ql-mockup', text: 'โหมดจำลอง', route: '/quality/mockup', iconCss: 'e-icons e-play', roles: ['admin', 'manager', 'lead'] },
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
    id: 'hub-admin',
    text: 'ตั้งค่าระบบ & ซิงก์',
    iconCss: 'e-icons e-settings',
    route: '/admin',
    children: [
      { id: 'adm-rbac', text: 'สิทธิ์ RBAC & ตั้งค่า', route: '/admin', iconCss: 'e-icons e-lock', roles: ['admin'] },
      { id: 'adm-master-data', text: 'ทะเบียนระบบ', route: '/admin/master-data', iconCss: 'e-icons e-list-unordered', roles: ['admin'] },
      { id: 'adm-feedback', text: 'ความเห็นผู้ใช้', route: '/admin/feedback', iconCss: 'e-icons e-comment-show', roles: ['admin'] },
      { id: 'adm-rubrics', text: 'เกณฑ์คะแนน Rubric', route: '/admin/rubrics', iconCss: 'e-icons e-bookmark', roles: ['admin'] },
      { id: 'adm-snapshot', text: 'ตรวจก่อนล็อกคะแนน', route: '/admin/snapshot-check', iconCss: 'e-icons e-check-box', roles: ['admin'] },
      { id: 'adm-integrations', text: 'เชื่อมต่อระบบ & Auto-SLA', route: '/integrations', iconCss: 'e-icons e-settings', roles: ['admin'] },
      { id: 'adm-teams', text: 'แจ้งเตือน & AI Briefing', route: '/teams', iconCss: 'e-icons e-comment-show', roles: ['admin', 'executive', 'manager', 'lead'] },
    ],
  },
];

export function buildSidebarSections(role: AccessRole): SidebarSection[] {
  const filterChildren = (children?: SidebarSubItem[]): SidebarSubItem[] | undefined => {
    if (!children) return undefined;
    return children.filter((c) => !c.roles || c.roles.includes(role));
  };

  const workspaceItems = WORKSPACE_HUB_ITEMS.map((item) => ({
    ...item,
    text: role === 'member' && item.id === 'hub-work' ? 'งานของฉัน' : item.text,
    route:
      item.id === 'hub-git' && (role === 'admin' || role === 'lead')
        ? '/team'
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

  if (role === 'admin' || role === 'lead') {
    sections.push({
      id: 'sec-reports',
      label: 'รายงาน',
      items: [
        {
          id: 'hub-reports',
          text: 'รายงาน',
          iconCss: 'e-icons e-chart',
          route: '/reports',
        },
      ],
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

export function isManagerOrAdminOnlyPath(path: string): boolean {
  return (
    path.startsWith('/org/teams') ||
    path.startsWith('/workspace') ||
    path === '/people' ||
    path.startsWith('/queue') ||
    path.startsWith('/work/queue') ||
    path.startsWith('/work/handoff') ||
    path.startsWith('/quality/audit') ||
    path.startsWith('/quality/report') ||
    path.startsWith('/quality/mockup') ||
    path.startsWith('/reports') ||
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/integrations') ||
    path === '/teams'
  );
}

export function memberFallbackPathFor(path: string): string | null {
  if (path.startsWith('/work/handoff') || path.startsWith('/work/queue')) return '/work/board';
  if (path.startsWith('/quality/audit') || path.startsWith('/quality/report') || path.startsWith('/quality/mockup')) {
    return '/quality/tickets';
  }
  if (isManagerOrAdminOnlyPath(path)) return '/cockpit';
  return null;
}

export function buildContextualTabs(url: string, role: AccessRole): ContextualTab[] {
  const [rawPath, rawQuery] = url.split('?');
  const path = (rawPath || '/').replace(/\/$/, '') || '/';
  const queryParams = new URLSearchParams(rawQuery || '');
  const scope = queryParams.get('scope');

  // Work and quality shells already render their own tab bar — avoid a second hub bar.
  // Exception: /quality/report and /quality/time-audit belong to ภาพรวม & วิเคราะห์ and use this contextual hub bar.
  const isOverviewQualityRoute =
    path.startsWith('/quality/report') || path.startsWith('/quality/time-audit');
  if (
    path === '/work' ||
    path.startsWith('/work/') ||
    path === '/queue' ||
    path.startsWith('/queue/') ||
    (!isOverviewQualityRoute && (path === '/quality' || path.startsWith('/quality/')))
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
  const allowedChildren = hub.children.filter((c) => !c.roles || c.roles.includes(role));
  if (allowedChildren.length <= 1) {
    return [];
  }

  return allowedChildren.map((c) => {
    let active = false;
    if (c.queryParams?.['scope']) {
      active = path === c.route && scope === c.queryParams['scope'];
    } else if (c.route === '/mygit' && scope === 'mine') {
      active = false;
    } else if (c.route === '/schedule' && scope === 'team') {
      active = false;
    } else {
      active = path === c.route || (c.route !== '/me' && c.route !== '/admin' && path.startsWith(c.route + '/'));
    }

    const queryStr = c.queryParams ? '?' + new URLSearchParams(c.queryParams).toString() : '';
    return {
      text: c.text,
      route: c.route + queryStr,
      icon: c.iconCss || 'e-icons e-circle',
      active,
    };
  });
}

export const allNavGroups: NavGroup[] = [
  {
    id: 'shared-workspace',
    text: 'เมนูหลัก',
    expanded: true,
    roles: ['member', 'lead', 'admin'],
    children: [
      { id: 'hub-home', text: 'งานของฉัน', iconCss: 'e-icons e-user', route: '/me', exact: true },
      { id: 'hub-cockpit', text: 'ภาพรวมงาน', iconCss: 'e-icons e-grid-view', route: '/cockpit' },
      { id: 'hub-team', text: 'ทีมของฉัน', iconCss: 'e-icons e-people', route: '/team' },
      { id: 'hub-work', text: 'งานทีม', iconCss: 'e-icons e-timeline-work-week', route: '/work' },
      { id: 'work-board', text: 'บอร์ดงาน', iconCss: 'e-icons e-columns', route: '/work/board' },
      { id: 'work-timeline', text: 'ไทม์ไลน์', iconCss: 'e-icons e-timeline-work-week', route: '/work/timeline' },
      { id: 'work-time', text: 'ลงเวลารายวัน', iconCss: 'e-icons e-day', route: '/work/team-time' },
      { id: 'hub-schedule', text: 'ปฏิทิน & วันลา', iconCss: 'e-icons e-timeline-today', route: '/schedule' },
      { id: 'quality-tickets', text: 'ตารางคะแนนใบงาน', iconCss: 'e-icons e-table', route: '/quality/tickets' },
      { id: 'quality-ols', text: 'วิเคราะห์รายคน', iconCss: 'e-icons e-chart', route: '/quality/ols' },
      { id: 'quality-time-audit', text: 'ตรวจสอบเวลาทำงาน', iconCss: 'e-icons e-clock', route: '/quality/time-audit' },
      { id: 'quality-disputes', text: 'ขอทบทวนคะแนน', iconCss: 'e-icons e-edit', route: '/quality/disputes' },
      { id: 'quality-ai', text: 'งาน AI & Spike', iconCss: 'e-icons e-chart', route: '/quality/ai' },
      { id: 'hub-git', text: 'Git & MR', iconCss: 'e-icons e-refresh', route: '/mygit' },
    ],
  },
  {
    id: 'team-management',
    text: 'บริหารทีม (Lead)',
    expanded: true,
    roles: ['lead'],
    children: [
      { id: 'hub-people', text: 'คนในทีม', iconCss: 'e-icons e-people', route: '/workspace/people' },
      { id: 'people', text: 'ตารางพนักงาน', iconCss: 'e-icons e-table', route: '/people', exact: true },
      { id: 'team-dash', text: 'แดชบอร์ดทีม', iconCss: 'e-icons e-home', route: '/team' },
      { id: 'hub-queue', text: 'คิวจ่ายงาน', iconCss: 'e-icons e-list-unordered', route: '/work/queue' },
      { id: 'work-handoff', text: 'งานค้าง & SLA', iconCss: 'e-icons e-clock', route: '/work/handoff' },
      { id: 'quality-audit', text: 'ตรวจคุณภาพ QA', iconCss: 'e-icons e-check-box', route: '/quality/audit' },
      { id: 'insights-report', text: 'วิเคราะห์ทีม', iconCss: 'e-icons e-chart', route: '/quality/report' },
      { id: 'insights-mockup', text: 'โหมดจำลอง', iconCss: 'e-icons e-play', route: '/quality/mockup' },
      { id: 'hub-reports', text: 'รายงาน', iconCss: 'e-icons e-chart', route: '/reports', exact: true },
    ],
  },
  {
    id: 'admin-ops',
    text: 'งานทีมขั้นสูง (Admin)',
    expanded: true,
    roles: ['admin'],
    children: [
      { id: 'people', text: 'ตารางพนักงาน', iconCss: 'e-icons e-table', route: '/people', exact: true },
      { id: 'hub-queue', text: 'คิวจ่ายงาน', iconCss: 'e-icons e-list-unordered', route: '/work/queue' },
      { id: 'work-handoff', text: 'งานค้าง & SLA', iconCss: 'e-icons e-clock', route: '/work/handoff' },
      { id: 'quality-audit', text: 'ตรวจคุณภาพ QA', iconCss: 'e-icons e-check-box', route: '/quality/audit' },
      { id: 'insights-report', text: 'วิเคราะห์ทีม', iconCss: 'e-icons e-chart', route: '/quality/report' },
      { id: 'insights-mockup', text: 'โหมดจำลอง', iconCss: 'e-icons e-play', route: '/quality/mockup' },
      { id: 'hub-reports', text: 'รายงาน', iconCss: 'e-icons e-chart', route: '/reports', exact: true },
    ],
  },
  {
    id: 'admin-zone',
    text: 'ตั้งค่าระบบ (Admin)',
    expanded: true,
    roles: ['admin'],
    children: [
      { id: 'hub-admin', text: 'สิทธิ์ & ตั้งค่า', iconCss: 'e-icons e-lock', route: '/admin', exact: true },
      { id: 'hub-feedback', text: 'ความเห็นผู้ใช้', iconCss: 'e-icons e-comment-show', route: '/admin/feedback' },
      { id: 'hub-admin-people', text: 'พนักงาน & ทีม', iconCss: 'e-icons e-people', route: '/workspace/people' },
      { id: 'hub-projects', text: 'จัดการโปรเจกต์', iconCss: 'e-icons e-folder', route: '/admin/projects' },
      { id: 'hub-rubrics', text: 'เกณฑ์คะแนน', iconCss: 'e-icons e-bookmark', route: '/admin/rubrics' },
      { id: 'hub-snapshot', text: 'ตรวจก่อนล็อกคะแนน', iconCss: 'e-icons e-check-box', route: '/admin/snapshot-check' },
      { id: 'hub-integrations', text: 'เชื่อมต่อระบบ & Auto-SLA', iconCss: 'e-icons e-settings', route: '/integrations' },
      { id: 'teams', text: 'แจ้งเตือน Teams', iconCss: 'e-icons e-comment-show', route: '/teams' },
    ],
  },
];

export function leavesFor(role: AccessRole): NavLeaf[] {
  const allowed: readonly AccessRole[] =
    role === 'admin' ? ['member', 'lead', 'admin'] : role === 'lead' ? ['member', 'lead'] : ['member'];
  const seen = new Set<string>();
  const out: NavLeaf[] = [];
  for (const group of allNavGroups) {
    if (group.roles && !group.roles.some((r) => allowed.includes(r))) continue;
    for (const leaf of group.children) {
      if (leaf.roles && !leaf.roles.some((r) => allowed.includes(r))) continue;
      if (seen.has(leaf.route)) continue;
      seen.add(leaf.route);
      out.push(leaf);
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
  if (path === '/reports' || path.startsWith('/reports/')) {
    return 'hub-reports';
  }
  // Hub 2: ภาพรวม & วิเคราะห์
  if (
    path === '/cockpit' ||
    path.startsWith('/cockpit/') ||
    path.startsWith('/quality/report') ||
    path.startsWith('/quality/time-audit') ||
    path.startsWith('/analytics')
  ) {
    return 'hub-cockpit';
  }
  // Hub 4: ทีม & โค้ด
  if (
    path === '/team' ||
    path === '/mygit' ||
    path.startsWith('/mygit/') ||
    path === '/team/schedule' ||
    path === '/team/time' ||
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
    path === '/mockup' ||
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
  // Hub 7: ตั้งค่าระบบ & ซิงก์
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
    return isMember ? 'ตรวจสอบเวลาทำงานของฉัน' : 'เช็กเวลา 3 ทาง';
  }
  if (url.startsWith('/quality/disputes') || url.startsWith('/tickets/disputes')) {
    return isMember ? 'ขอทบทวนคะแนนของฉัน' : 'ขอทบทวนคะแนน';
  }
  if (url.startsWith('/quality/tickets') || url.startsWith('/tickets')) {
    return isMember ? 'คะแนนใบงานของฉัน' : 'ตารางคะแนนใบงาน';
  }
  if (url.startsWith('/quality/ols') || url.startsWith('/insights/ols')) {
    return isMember ? 'วิเคราะห์รายคนของฉัน' : 'วิเคราะห์รายคน';
  }
  if (url.startsWith('/quality/ai') || url.startsWith('/insights/ai') || url.startsWith('/ai')) {
    return isMember ? 'งาน AI & Spike ของฉัน' : 'งาน AI & Spike';
  }
  if (url.startsWith('/quality/report')) return 'วิเคราะห์ทีม';
  if (url.startsWith('/quality/mockup') || url.startsWith('/mockup')) return 'โหมดจำลอง';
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
  if (url.startsWith('/me')) return 'งานของฉัน';
  if (url.startsWith('/login')) return 'เข้าสู่ระบบ';
  if (url.startsWith('/analytics')) return 'วิเคราะห์ข้อมูล';
  if (url.startsWith('/people/')) return 'โปรไฟล์พนักงาน';
  if (url.startsWith('/people')) return 'ตารางพนักงาน';
  if (url.startsWith('/teams')) return 'แจ้งเตือน Teams';
  if (url.startsWith('/integrations')) return 'เชื่อมต่อระบบ';
  if (url.startsWith('/admin')) return 'สิทธิ์ & ตั้งค่า';
  return 'แดชบอร์ดทีม';
}

export const titleForUrl = screenTitle;
