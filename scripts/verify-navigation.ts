import assert from 'node:assert/strict';
import {
  buildContextualTabs,
  buildSidebarSections,
  isAdminAreaPath,
  isNavChildActive,
  leavesFor,
  matchNavId,
  navLabel,
  otherScopePage,
  screenTitle,
} from '../src/app/core/navigation';
import { canOpenRoute } from '../src/app/core/route-access';
import { searchGroupOrder } from '../src/app/core/search-order';
import type { AccessRole } from '../shared/domain/models';

const ROLES: AccessRole[] = ['admin', 'executive', 'manager', 'lead', 'member'];
const hubs = (role: AccessRole) => buildSidebarSections(role).flatMap((section) => section.items);
const childIds = (role: AccessRole, hubId: string) =>
  (hubs(role).find((hub) => hub.id === hubId)?.children ?? []).map((child) => child.id);

// Menu regroup (Phase 2 IA): 5 Workspace hubs + 4 Admin hubs.
assert.deepEqual(childIds('admin', 'hub-home'), ['me-bento', 'me-privacy']);
assert.deepEqual(childIds('admin', 'hub-git'), ['ov-cockpit', 'gt-team', 'gt-team-members', 'gt-team-sched', 'gt-holidays', 'gt-team-time', 'gt-mygit']);
assert.deepEqual(childIds('lead', 'hub-git'), ['ov-cockpit', 'gt-team', 'gt-team-sched', 'gt-holidays', 'gt-team-time', 'gt-mygit', 'gt-notify']);
assert.deepEqual(childIds('admin', 'hub-quality'), ['ql-tickets', 'ql-people-board', 'ql-disputes', 'ql-ai', 'ql-audit', 'ql-reports']);
assert.deepEqual(childIds('admin', 'hub-data'), ['dt-gaps', 'dt-time']);
assert.deepEqual(childIds('admin', 'hub-org'), ['org-people', 'org-projects']);
assert.deepEqual(childIds('admin', 'hub-scoring'), ['sc-rubrics', 'sc-weights', 'sc-cycles', 'sc-snapshot']);
assert.deepEqual(childIds('admin', 'hub-sync'), ['adm-integrations', 'adm-data-integration', 'gt-notify']);
// Members get four groups; their one analysis page sits with their scores.
assert.deepEqual(hubs('member').map((hub) => hub.id), ['hub-home', 'hub-work', 'hub-quality', 'hub-data']);
assert.deepEqual(childIds('member', 'hub-quality'), ['ql-tickets', 'ov-ols', 'ql-disputes', 'ql-ai']);
assert.equal(leavesFor('member').some((leaf) => leaf.route === '/me?tab=analysis'), true);
assert.equal(leavesFor('lead').some((leaf) => leaf.route === '/team/members'), false);
assert.equal(leavesFor('admin').some((leaf) => leaf.route === '/team/members'), true);
assert.equal(leavesFor('lead').some((leaf) => leaf.route === '/teams'), true);
assert.equal(leavesFor('admin').some((leaf) => leaf.text.includes('วันหยุด')), true);
assert.equal(leavesFor('member').some((leaf) => leaf.text.includes('AI & Spike')), true);
assert.equal(leavesFor('member').some((leaf) => leaf.route === '/me/privacy'), true);

for (const role of ROLES) {
  const leaves = leavesFor(role);
  assert.ok(childIds(role, 'hub-home').includes('me-bento'), `${role} opens their own first page`);
  assert.equal(canOpenRoute('/me/time', role), true, `${role} can still open the old calendar link`);
  assert.ok(!leaves.some((leaf) => leaf.route === '/org/structure'), `${role}: /org/structure is not a menu entry of its own`);
  assert.ok(leaves.some((leaf) => leaf.route === '/quality/ai'), `${role}: AI & Spike is in the scores menu`);
  for (const leaf of leaves) assert.ok(canOpenRoute(leaf.route, role), `${role} cannot open ${leaf.route}`);
  // No two entries share a name. A group with a single page may carry that page's name.
  const groups = hubs(role).filter((hub) => (hub.children?.length ?? 0) > 1);
  const names = [...groups.map((hub) => hub.text), ...leaves.map((leaf) => leaf.text)];
  assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), [], `${role}: names used twice`);
  // Opening an entry highlights its own group and tab, and the page is titled like the entry.
  for (const hub of hubs(role)) {
    for (const child of hub.children ?? []) {
      const url = child.route + (child.queryParams ? `?${new URLSearchParams(child.queryParams)}` : '');
      assert.equal(matchNavId(url, role), hub.id, `${role} ${url}`);
      assert.ok(isNavChildActive(child, url), `${role} ${url} is not its own tab`);
      assert.equal(screenTitle(url, role), child.text, `${role} ${url}`);
    }
  }
}

// The org chart is a tab of พนักงาน & ทีม. AI & Spike is a tab of the scores hub.
assert.equal(buildContextualTabs('/org/structure', 'admin').find((tab) => tab.active)?.route, '/workspace/people');
assert.equal(matchNavId('/quality/ai', 'admin'), 'hub-quality');
assert.equal(buildContextualTabs('/quality/ai', 'admin').find((tab) => tab.active)?.route, '/quality/ai');
assert.equal(matchNavId('/me?tab=analysis', 'member'), 'hub-quality');
assert.equal(screenTitle('/me?tab=analysis', 'member'), 'วิเคราะห์คะแนนของฉัน');
assert.equal(matchNavId('/team/schedule?tab=holidays', 'lead'), 'hub-git');
assert.equal(screenTitle('/team/schedule?tab=holidays', 'lead'), 'วันหยุดบริษัท');
assert.equal(screenTitle('/this-route-does-not-exist', 'admin'), 'ไม่พบหน้านี้');
assert.equal(screenTitle('/analytics', 'admin'), 'ไม่พบหน้านี้');

// My own page and the team's are two menu entries: each links to the other, with the filters kept.
const SCOPE_PAIRS = [
  ['/me?tab=schedule', 'schedule', '/team/time'],
  ['/me?tab=git', 'git', '/mygit'],
] as const;
for (const role of ROLES) {
  for (const [mine, tab, team] of SCOPE_PAIRS) {
    const toTeam = otherScopePage(`${mine}&teamId=rd`, role);
    if (role === 'member') {
      assert.equal(toTeam, null, `member ${mine}: no way to the team page`);
      continue;
    }
    assert.equal(toTeam?.text, 'ดูของทีม', `${role} ${mine}`);
    assert.equal(toTeam?.route, team, `${role} ${mine}`);
    assert.equal(toTeam?.queryParams.scope, null, `${role} ${mine}`);
    assert.equal(toTeam?.queryParams.tab, null, `${role} ${mine}`);
    const toMine = otherScopePage(team, role);
    assert.equal(toMine?.text, 'ดูของฉัน', `${role} ${team}`);
    assert.equal(toMine?.route, '/me', `${role} ${team}`);
    assert.equal(toMine?.queryParams.scope, null, `${role} ${team}`);
    assert.equal(toMine?.queryParams.tab, tab, `${role} ${team}`);
  }
}
assert.equal(otherScopePage('/me/time', 'lead')?.route, '/team/time');
assert.equal(otherScopePage('/me', 'lead'), null);
// My calendar holds my time log too, so the team's calendar links back to the same page as the team's time log.
assert.deepEqual(
  [otherScopePage('/team/schedule', 'lead')?.text, otherScopePage('/team/schedule', 'lead')?.route, otherScopePage('/team/schedule', 'lead')?.queryParams.tab],
  ['ดูของฉัน', '/me', 'schedule'],
);
assert.equal(navLabel('me-bento', 'lead'), 'ภาพรวมของฉัน');
assert.deepEqual(buildContextualTabs('/me', 'lead'), []);
// Pages without a counterpart offer nothing, nor does the time log inside a team's workspace.
for (const url of ['/me', '/team', '/work/board', '/org/teams/rd/work/team-time']) {
  assert.equal(otherScopePage(url, 'admin'), null, url);
}

// Names say what each page holds.
assert.equal(navLabel('ov-cockpit', 'admin'), 'ภาพรวมทุกสายงาน');
assert.equal(navLabel('wk-summary', 'admin'), 'งานตามกำหนดส่ง');
assert.equal(navLabel('wk-backlog', 'member'), 'งานรอเริ่ม');
assert.equal(navLabel('wk-projects', 'member'), 'โปรเจกต์ของฉัน');
assert.equal(navLabel('wk-projects', 'lead'), 'โปรเจกต์ที่ดูแล');
assert.equal(navLabel('gt-team', 'lead'), 'ผลงานทีม');
assert.equal(navLabel('sc-snapshot', 'admin'), 'ตรวจและล็อกคะแนน');

// Moving a page to another group does not change which teams an admin sees on it.
for (const path of ['/people', '/teams', '/admin/holidays', '/org/structure', '/workspace/people']) {
  assert.ok(isAdminAreaPath(path), path);
}
for (const path of ['/reports', '/quality/tickets', '/me/time', '/team/time', '/insights/ols']) {
  assert.ok(!isAdminAreaPath(path), path);
}

// A team's own page has its tabs already: the hub's bar above them would be a third row.
assert.deepEqual(buildContextualTabs('/org/teams/rd/work/board', 'admin'), []);
assert.deepEqual(buildContextualTabs('/org/teams/rd/people?teamId=rd', 'manager'), []);

// ⌘K: words look for a page or a person first, a number looks for a ticket.
assert.deepEqual(searchGroupOrder('ปฏิทิน'), ['menus', 'people', 'tickets', 'projects']);
assert.deepEqual(searchGroupOrder(''), ['menus', 'people', 'tickets', 'projects']);
for (const q of ['OP-74201', 'op-7', '74201', '#74201', 'rd-demo']) {
  assert.deepEqual(searchGroupOrder(q), ['tickets', 'projects', 'people', 'menus'], q);
}
