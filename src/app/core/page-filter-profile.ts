/** มิติบริบทองค์กรบนแถบ Global — คน/สถานะใบงาน/สัปดาห์เป็นของหน้า ไม่ได้อยู่ในชุดนี้ */
export type OrgFilterKey =
  | 'team'
  | 'track'
  | 'project'
  | 'type'
  | 'priority'
  | 'cycle'
  | 'year'
  | 'dates'
  | 'status';

export type StatusScope = 'unclosed' | 'closed' | 'all';

export interface PageFilterProfile {
  /** มิติที่หน้านี้ใช้ และให้แถบบนแสดง */
  org: readonly OrgFilterKey[];
  /** สถานะใบงานเมื่อผู้ใช้ยังไม่ได้เลือก — ไม่ระบุ = ทุกสถานะ เพราะหน้าผลงานและคะแนนต้องนับใบที่ปิดแล้ว */
  statusDefault?: StatusScope;
  /** ไม่แสดงแถบ Global ทั้งแถบ (ค่าที่ประกาศใน org ยังใช้กรองข้อมูลได้) */
  hideBar: boolean;
}

const NONE: PageFilterProfile = { org: [], hideBar: true };
const WORK: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status'];
const COCKPIT: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status', 'cycle'];
const ANALYTICS: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status', 'cycle', 'year', 'dates'];
const TEAM: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status'];
const SCORE: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status', 'cycle', 'year', 'dates'];
const PAGE_OWNED: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status'];
const TICKET_LIST: readonly OrgFilterKey[] = ['team', 'project', 'type', 'priority', 'status', 'cycle', 'dates'];

function pathOf(url: string): string {
  const path = (url.split('?')[0] || '/').replace(/\/+$/, '') || '/';
  return path;
}

/** ประกาศตัวกรององค์กรตามเส้นทาง — คนไม่ตามข้ามหน้า */
export function pageFilterProfile(url: string): PageFilterProfile {
  const path = pathOf(url);
  if (path === '/admin/snapshot-check' || path.startsWith('/admin/snapshot-check')) {
    return { org: TEAM, hideBar: false };
  }
  if (path === '/admin/projects' || path.startsWith('/admin/projects')) {
    return { org: ['team'], hideBar: false };
  }
  if (
    path === '/login' ||
    path === '/org/structure' ||
    path.startsWith('/admin') ||
    path.startsWith('/integrations') ||
    path === '/teams'
  ) {
    return NONE;
  }
  if (path === '/me' || path.startsWith('/me/')) {
    return NONE;
  }
  if (path === '/work/projects' || path.startsWith('/work/projects/')) {
    return { org: ['team'], hideBar: false };
  }
  if (path.startsWith('/work') || (path.startsWith('/org/teams/') && path.includes('/work'))) {
    return { org: WORK, statusDefault: 'unclosed', hideBar: false };
  }
  if (path === '/cockpit') {
    return { org: COCKPIT, hideBar: false };
  }
  if (path === '/team/members' || path.startsWith('/team/members/')) {
    return { org: ['team'], hideBar: false };
  }
  if (path === '/team' || path.startsWith('/team/')) {
    return { org: TEAM, hideBar: false };
  }
  if (path === '/schedule' || path.startsWith('/schedule')) {
    // ปฏิทินของฉันไม่ต้องมีแถบ · มุมทีมใช้ทีม/คนจากแถบกลาง (ไม่มี dropdown คนซ้ำในหน้า)
    const scope = new URLSearchParams(url.split('?')[1] || '').get('scope');
    return { org: TEAM, hideBar: scope !== 'team' };
  }
  if (path === '/reports' || path.startsWith('/reports/')) {
    return { org: ['team'], hideBar: false };
  }
  if (
    path.startsWith('/insights/report') ||
    path.startsWith('/quality/time-audit') ||
    path.startsWith('/analytics')
  ) {
    return { org: ANALYTICS, hideBar: false };
  }
  if (path.startsWith('/quality/tickets')) {
    // สาย/ชนิดใบงานอยู่บนแถบหลักจุดเดียว — หน้ารายการไม่มี dropdown ซ้ำ
    return { org: TICKET_LIST, statusDefault: 'closed', hideBar: false };
  }
  if (
    path.startsWith('/quality/audit') ||
    path.startsWith('/quality/disputes')
  ) {
    return { org: PAGE_OWNED, hideBar: false };
  }
  if (path.startsWith('/quality') || path.startsWith('/insights/ols') || path.startsWith('/tickets')) {
    return { org: SCORE, hideBar: false };
  }
  if (path.startsWith('/mygit')) {
    const rawQuery = url.split('?')[1] || '';
    const scope = new URLSearchParams(rawQuery).get('scope');
    return scope === 'mine' ? NONE : { org: TEAM, hideBar: false };
  }
  if (path === '/people' || path.startsWith('/workspace/people')) {
    return { org: TEAM, hideBar: false };
  }
  if (path.startsWith('/people/')) {
    return { org: ['team', 'project', 'type', 'priority', 'status', 'cycle'], hideBar: false };
  }
  if (path.startsWith('/org/')) {
    return { org: TEAM, hideBar: false };
  }
  return NONE;
}

export function profileHas(profile: PageFilterProfile, key: OrgFilterKey): boolean {
  return profile.org.includes(key);
}
