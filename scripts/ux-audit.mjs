/**
 * UX/UI audit: captures every screen in light/dark × desktop/tablet/mobile and records
 * automatic checks (horizontal overflow, off-screen elements, console/page errors, failed
 * API calls, broken images, small tap targets, spinners left running).
 *
 * Needs the web + API with AUTH_DEV_LOGIN=true (Docker stack: web :8080).
 *
 *   node scripts/ux-audit.mjs --out=<dir>
 *   node scripts/ux-audit.mjs --out=<dir> --persona=admin --viewports=mobile --themes=dark --only=cockpit,team
 *   node scripts/ux-audit.mjs --out=<dir> --text   (also saves each screen's visible text as <screen>.txt)
 *
 * Output: <dir>/<persona>/<viewport>-<theme>/<screen>.png and <dir>/report.json
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

/** Replaces the local part of email addresses on the page with dots (text nodes and input values). */
function maskEmails() {
  const re = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (re.test(node.nodeValue ?? '')) node.nodeValue = node.nodeValue.replace(re, '•••@$1');
    re.lastIndex = 0;
  }
  for (const input of document.querySelectorAll('input, textarea')) {
    if (re.test(input.value)) input.value = input.value.replace(re, '•••@$1');
    re.lastIndex = 0;
  }
}

const BASE = process.env.CAPTURE_BASE || 'http://127.0.0.1:8080';
const OUT = resolve(arg('out', 'ux-audit-out'));
const PROJECT_ID = process.env.CAPTURE_PROJECT_ID || '31';
const TEAM_ID = process.env.CAPTURE_TEAM_ID || 'rd-research-and-development';

const PERSONAS = {
  admin: process.env.CAPTURE_ADMIN || 'chanachai',
  // Must hold the plain `member` role (no team-lead/manager rights), or the member shots show admin menus.
  member: process.env.CAPTURE_MEMBER || 'danusornkmyhrcoth',
};

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 834, height: 1112 }, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

/** Every routed screen. `personas` limits who opens it (default: admin). */
const SCREENS = [
  { id: 'login', path: '/login', anon: true },
  { id: 'me', path: '/me', personas: ['admin', 'member'] },
  { id: 'me-privacy', path: '/me/privacy', personas: ['admin', 'member'] },
  { id: 'cockpit', path: '/cockpit', personas: ['admin', 'member'] },
  { id: 'team', path: '/team', personas: ['admin', 'member'] },
  { id: 'team-time', path: '/team/time' },
  { id: 'team-schedule', path: '/team/schedule' },
  { id: 'reports', path: '/reports' },
  { id: 'org-structure', path: '/org/structure' },
  { id: 'org-teams', path: '/org/teams' },
  { id: 'org-team-people', path: `/org/teams/${TEAM_ID}/people` },
  { id: 'org-team-work', path: `/org/teams/${TEAM_ID}/work` },
  { id: 'org-team-tickets', path: `/org/teams/${TEAM_ID}/tickets` },
  { id: 'org-team-cockpit', path: `/org/teams/${TEAM_ID}/cockpit` },
  { id: 'workspace-people', path: '/workspace/people' },
  { id: 'workspace-person', path: `/workspace/people/${PERSONAS.admin}` },
  { id: 'workspace-person-git', path: `/workspace/people/${PERSONAS.admin}?tab=git` },
  { id: 'people', path: '/people' },
  { id: 'workspace-person-analysis', path: `/workspace/people/${PERSONAS.admin}?tab=analysis` },
  { id: 'work-summary', path: '/work/summary', personas: ['admin', 'member'] },
  // First point of the first bar/line chart (not a donut, whose centre is the hole): opens the shared drill-down list.
  { id: 'chart-drill', path: '/cockpit', action: 'click', click: '[id^="chart_"][id*="_Series_0_Point_0"]' },
  // Opens the form only (it reads the project list); nothing is created.
  { id: 'work-create', path: '/work/summary', action: 'click', click: 'button:has-text("+ สร้างใบงาน")' },
  { id: 'work-backlog', path: '/work/backlog' },
  { id: 'work-board', path: '/work/board', personas: ['admin', 'member'] },
  { id: 'work-timeline', path: '/work/timeline' },
  { id: 'work-list', path: '/work/list', personas: ['admin', 'member'] },
  { id: 'work-list-drawer', path: '/work/list', action: 'open-ticket-drawer' },
  { id: 'work-backlog-assign', path: '/work/backlog?assign=unassigned' },
  { id: 'work-handoff', path: '/work/handoff' },
  { id: 'my-calendar', path: '/me/time', personas: ['admin', 'member'] },
  { id: 'quality-tickets', path: '/quality/tickets', personas: ['admin', 'member'] },
  { id: 'quality-ticket-drawer', path: '/quality/tickets', action: 'open-ticket-drawer' },
  { id: 'quality-ols', path: '/insights/ols' },
  { id: 'quality-time-audit', path: '/quality/time-audit' },
  { id: 'quality-disputes', path: '/quality/disputes', personas: ['admin', 'member'] },
  { id: 'quality-data-gaps', path: '/quality/data-gaps', personas: ['admin', 'member'] },
  { id: 'quality-ai', path: '/quality/ai' },
  { id: 'quality-audit', path: '/quality/audit' },
  { id: 'quality-report', path: '/insights/report' },
  { id: 'mygit', path: '/mygit', personas: ['admin', 'member'] },
  { id: 'mygit-mine', path: '/mygit?scope=mine' },
  { id: 'teams', path: '/teams' },
  { id: 'integrations', path: '/integrations' },
  { id: 'integrations-ops', path: '/integrations', action: 'click', click: 'text=คิวส่งข้อความ & Webhook' },
  { id: 'bell', path: '/me', action: 'click', click: '#appbar-alerts-btn', personas: ['admin', 'member'] },
  { id: 'omnisearch', path: '/me', action: 'click', click: '.navbar-search-input', type: 'OP' },
  { id: 'ai-copilot', path: '/me', action: 'click', click: 'button[aria-label="เปิดผู้ช่วย AI"]' },
  { id: 'workspace-people-table', path: '/workspace/people', action: 'click', click: 'button.chip-pill-btn:has-text("ตาราง")' },
  { id: 'work-board-mine', path: '/work/board', action: 'click', click: 'button:has-text("เฉพาะฉัน")' },
  { id: 'admin-master-data', path: '/admin/master-data' },
  { id: 'admin-master-data-roles', path: '/admin/master-data', action: 'click', click: 'li:has-text("บทบาท (Role"), button:has-text("บทบาท (Role")' },
  { id: 'admin', path: '/admin' },
  { id: 'admin-users', path: '/admin?tab=users' },
  { id: 'admin-rbac', path: '/admin?tab=rbac' },
  { id: 'admin-matrix', path: '/admin?tab=matrix' },
  { id: 'admin-scoring', path: '/admin?tab=scoring' },
  { id: 'admin-cycles', path: '/admin?tab=cycles' },
  { id: 'admin-audit', path: '/admin?tab=audit' },
  { id: 'admin-governance', path: '/admin?tab=governance' },
  { id: 'admin-projects', path: '/admin/projects' },
  { id: 'project-overview', path: `/org/projects/${PROJECT_ID}` },
  { id: 'project-op-edit', path: `/org/projects/${PROJECT_ID}`, action: 'click', click: '.opov__actions button:has-text("แก้ไข")' },
  { id: 'project-tickets', path: `/org/projects/${PROJECT_ID}?tab=tickets` },
  { id: 'project-git', path: `/org/projects/${PROJECT_ID}?tab=git` },
  { id: 'project-teams', path: `/org/projects/${PROJECT_ID}?tab=teams` },
  { id: 'admin-feedback', path: '/admin/feedback' },
  { id: 'admin-holidays', path: '/admin/holidays' },
  { id: 'admin-data-integration', path: '/admin/data-integration' },
  { id: 'admin-rubrics', path: '/admin/rubrics' },
  { id: 'admin-snapshot-check', path: '/admin/snapshot-check' },
];

const personas = arg('persona', 'admin,member').split(',');
const viewports = arg('viewports', 'desktop,tablet,mobile').split(',');
const themes = arg('themes', 'light,dark').split(',');
const only = arg('only', '') ? new Set(arg('only', '').split(',')) : null;

/** Runs inside the page: layout and content checks. */
function pageChecks() {
  const vw = window.innerWidth;
  const doc = document.scrollingElement || document.documentElement;
  const describe = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls ? '.' + cls : ''}`;
  };
  const clipsX = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true;
    }
    return false;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
  };

  const offscreen = [];
  for (const el of document.querySelectorAll('main *, header *, nav *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= vw + 2 || r.left >= vw) continue;
    if (clipsX(el)) continue;
    if (!visible(el)) continue;
    offscreen.push(`${describe(el)} right=${Math.round(r.right)}`);
    if (offscreen.length >= 6) break;
  }

  const smallTargets = [];
  if (vw < 640) {
    for (const el of document.querySelectorAll('main button, main a[href], main [role="tab"], main input[type="checkbox"]')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.top > window.innerHeight * 3) continue;
      if (r.height < 30 || r.width < 30) smallTargets.push(`${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)} "${(el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 20)}"`);
      if (smallTargets.length >= 8) break;
    }
  }

  const truncated = [];
  for (const el of document.querySelectorAll('main h1, main h2, main h3, main .e-btn, main .kpi-stat *, main label')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 2 && s.overflow !== 'visible' && s.textOverflow !== 'ellipsis') {
      truncated.push(`${describe(el)} "${el.innerText.trim().slice(0, 30)}"`);
      if (truncated.length >= 6) break;
    }
  }

  const brokenImages = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && visible(i)).map((i) => i.src.slice(-60));
  const spinners = [...document.querySelectorAll('.e-spinner-pane.e-spin-show, .e-skeleton, [aria-busy="true"]')].filter(visible).length;
  const main = document.querySelector('main');
  const emptyStates = [...document.querySelectorAll('main')].map((m) => m.innerText.match(/ไม่มีข้อมูล|ยังไม่มี|No records|ไม่พบ/g)?.length ?? 0)[0] ?? 0;

  return {
    url: location.pathname + location.search,
    title: document.querySelector('main h1, main h2')?.textContent?.trim().slice(0, 60) ?? '',
    docOverflowX: doc.scrollWidth - vw,
    pageHeight: doc.scrollHeight,
    offscreen,
    smallTargets,
    truncated,
    brokenImages,
    spinners,
    emptyStates,
    mainTextLength: main?.innerText.trim().length ?? 0,
    theme: document.body.classList.contains('e-dark-mode') ? 'dark' : 'light',
    drawerOpen: [...document.querySelectorAll('#ticket-detail-drawer, .ticket-drawer')].some(visible),
  };
}

async function settle(page) {
  // Live connections (SSE/polling) can keep the network busy, so idle is only waited for briefly.
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => null);
  await page.waitForTimeout(1500);
  // Panels that load after the page (Git activity, heatmaps) show「กำลังโหลด…」, and the pre-lock check「กำลังตรวจ…」: wait for them, up to 15 s.
  await page
    .waitForFunction(() => !/กำลังโหลด|กำลังตรวจ…/.test(document.body.innerText), null, { timeout: 15000, polling: 500 })
    .catch(() => null);
  // Charts draw themselves in over about a second once their data is there.
  if (await page.locator('ejs-chart, ejs-accumulationchart, ejs-heatmap').count()) await page.waitForTimeout(2000);
}

async function login(context, personId) {
  const res = await context.request.post(`${BASE}/api/auth/dev`, {
    data: { personId },
    headers: { Origin: process.env.CAPTURE_ORIGIN || BASE },
  });
  if (!res.ok()) throw new Error(`dev login ${personId} failed: ${res.status()} ${await res.text()}`);
}

/** Ticket text that must not appear in a manual screenshot (server logins, IPs). */
const SENSITIVE_TICKET_TEXT = /\b\d{1,3}(?:\.\d{1,3}){3}\b|pass(?:word)?\s*[:=]|user(?:name)?\s*[:=]|รหัสผ่าน|ซ่อนโดยระบบ/i;

async function runAction(page, action, screen = {}) {
  if (action === 'click') {
    // Opens a panel or tab that has no URL of its own (bell, integration sections).
    await page.locator(screen.click).first().click({ timeout: 8000 }).catch(() => null);
    // Optional text typed after the click (e.g. a query in ⌘K search).
    if (screen.type) await page.keyboard.type(screen.type, { delay: 40 }).catch(() => null);
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => null);
    await page.waitForTimeout(1500);
    return;
  }
  if (action !== 'open-ticket-drawer') return;
  const drawer = page.locator('#ticket-detail-drawer, .ticket-drawer, .e-dialog').first();
  // CAPTURE_TICKET=OP-123 opens that ticket (one already known to be fit for the manual).
  if (process.env.CAPTURE_TICKET) {
    await page.locator('input[placeholder^="ค้นหารหัส"], input[placeholder^="รหัส โมดูล"]').first().fill(process.env.CAPTURE_TICKET);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
  }
  // Open rows in turn and keep the first ticket whose drawer has nothing sensitive in it. Pasted pictures
  // are often chats with customers, so a ticket whose drawer shows one is passed over too.
  for (let i = 0; i < 15; i += 1) {
    const row = page.locator('.e-row').nth(i);
    if (!(await row.isVisible({ timeout: 3000 }).catch(() => false))) break;
    const button = row.locator('.e-rowcell button, .e-rowcell a').first();
    const target = (await button.isVisible().catch(() => false)) ? button : row.locator('.e-rowcell').first();
    await target.click({ timeout: 5000 }).catch(() => null);
    await drawer.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    // The description arrives after the drawer opens; read it only once the network is quiet.
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => null);
    await page.waitForTimeout(2000);
    const text = await page.evaluate(() => document.body.innerText).catch(() => '');
    const pictures = await page.evaluate(() => [...document.images].filter((i) => i.clientWidth > 80 && !i.closest('main, #app-nav')).length);
    if (!SENSITIVE_TICKET_TEXT.test(text) && !pictures) return;
    await page.keyboard.press('Escape').catch(() => null);
    await page.locator('button[aria-label="ปิด"]:visible').first().click({ timeout: 2000 }).catch(() => null);
    await page.waitForTimeout(800);
  }
}

async function run() {
  mkdirSync(OUT, { recursive: true });
  const reportPath = join(OUT, 'report.json');
  let report = {};
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    // No earlier report (or unreadable): start fresh.
  }
  // Installed Edge avoids a Playwright browser download; set CAPTURE_CHANNEL= to use bundled Chromium.
  const channel = process.env.CAPTURE_CHANNEL ?? 'msedge';
  const browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });

  for (const persona of personas) {
    for (const vp of viewports) {
      for (const theme of themes) {
        const context = await browser.newContext({ ...VIEWPORTS[vp], colorScheme: theme, locale: 'th-TH', reducedMotion: 'reduce' });
        await context.addInitScript((t) => {
          try { localStorage.setItem('md-theme', t); } catch { /* ignore */ }
        }, theme);
        await login(context, PERSONAS[persona]);
        const page = await context.newPage();
        let consoleErrors = [];
        let failed = [];
        page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
        page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e.message).slice(0, 200)}`));
        page.on('response', (r) => {
          if (r.status() >= 400 && r.url().includes('/api/')) failed.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
        });

        let afterAction = false;
        const dir = join(OUT, persona, `${vp}-${theme}`);
        mkdirSync(dir, { recursive: true });

        for (const s of SCREENS) {
          if (only && !only.has(s.id)) continue;
          const allowed = s.personas ?? ['admin'];
          if (!s.anon && !allowed.includes(persona)) continue;
          if (s.anon && persona !== 'admin') continue;
          consoleErrors = [];
          failed = [];
          let target = page;
          let anonCtx = null;
          if (s.anon) {
            anonCtx = await browser.newContext({ ...VIEWPORTS[vp], colorScheme: theme, locale: 'th-TH', reducedMotion: 'reduce' });
            target = await anonCtx.newPage();
          }
          const url = new URL(BASE + s.path);
          url.searchParams.set('theme', theme);
          const key = `${persona}/${vp}-${theme}/${s.id}`;
          if (process.argv.includes('--resume') && report[key] && !report[key].error && existsSync(join(dir, `${s.id}.png`))) {
            if (anonCtx) await anonCtx.close();
            continue;
          }
          process.stdout.write(`${key} ... `);
          try {
            // In-app navigation (like a user clicking the menu) once the shell is loaded; a full
            // reload per screen re-downloads bootstrap data and trips the API rate limit.
            const inApp = !s.anon && !afterAction && target.url().startsWith(BASE) && !target.url().includes('/login');
            if (inApp) {
              await target.evaluate((href) => {
                history.pushState({}, '', href);
                dispatchEvent(new PopStateEvent('popstate', { state: {} }));
              }, url.pathname + url.search);
            } else {
              await target.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
            }
            await settle(target);
            if (failed.some((f) => f.startsWith('429'))) {
              await target.waitForTimeout(61000);
              failed = [];
              consoleErrors = [];
              await target.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 60000 });
              await settle(target);
            }
            await runAction(target, s.action, s);
            afterAction = Boolean(s.action);
            const checks = await target.evaluate(pageChecks);
            // Manual screenshots must not show staff emails: mask the local part of any address in text and inputs.
            if (process.env.CAPTURE_MASK_EMAILS !== '0') await target.evaluate(maskEmails);
            if (s.action === 'open-ticket-drawer') {
              const drawerText = await target.evaluate(() => document.body.innerText).catch(() => '');
              const open = (await target.locator('#ticket-detail-drawer:visible').count()) > 0;
              if (!open || SENSITIVE_TICKET_TEXT.test(drawerText)) {
                console.log(`  ${key} skipped: every tried ticket has pictures or server/login details`);
                continue;
              }
            }
            await target.screenshot({ path: join(dir, `${s.id}.png`), animations: 'disabled', timeout: 60000 });
            // --text: keep the on-screen text (emails already masked) so the manual can quote real figures.
            if (process.argv.includes('--text')) {
              const text = await target.evaluate(() => (document.querySelector('.app-content, main, .e-main-content') ?? document.body).innerText).catch(() => '');
              writeFileSync(join(dir, `${s.id}.txt`), text);
            }
            report[key] = { ...checks, consoleErrors: [...new Set(consoleErrors)].slice(0, 8), failedRequests: [...new Set(failed)].slice(0, 8) };
            const flags = [
              checks.docOverflowX > 1 && `overflowX+${checks.docOverflowX}`,
              checks.offscreen.length && `offscreen${checks.offscreen.length}`,
              consoleErrors.length && `console${consoleErrors.length}`,
              failed.length && `http${failed.length}`,
              checks.spinners && `spin${checks.spinners}`,
              checks.url.split('?')[0] !== s.path.split('?')[0] && `→${checks.url}`,
            ].filter(Boolean);
            console.log(flags.length ? flags.join(' ') : 'ok');
          } catch (e) {
            report[key] = { error: String(e?.message || e).slice(0, 300) };
            console.log('ERROR', report[key].error);
          }
          if (anonCtx) await anonCtx.close();
          writeFileSync(reportPath, JSON.stringify(report, null, 2));
        }
        await context.close();
      }
    }
  }
  await browser.close();
  console.log('report →', reportPath);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
