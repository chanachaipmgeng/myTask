import { expect, Locator, Page, test } from '@playwright/test';

// The page of a person shows the same work as that person's own first page. watchara leads kanchawee.
const WEB = 'http://127.0.0.1:4310';
const CARDS = ['กำลังทำ', 'ปิดสมบูรณ์แล้ว', 'เลยกำหนด / เสี่ยง', /โควตา(ว่าง)?สัปดาห์นี้/];

async function openAs(page: Page, personId: string, path: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId }, headers: { Origin: WEB } });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
  // The numbers count up from 0 otherwise, and a slow machine reads them on the way.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

/** One ticket as the server sends it, wherever the app reads tickets from. */
async function patchTicket(page: Page, id: string, patch: Record<string, unknown>): Promise<void> {
  await page.route(/\/api\/bootstrap(\/tickets)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.tickets = body.tickets.map((t: { id: string }) => (t.id === id ? { ...t, ...patch } : t));
    await route.fulfill({ response, json: body });
  });
}

const card = (page: Page, title: string | RegExp): Locator =>
  page.locator('app-kpi-stat').filter({ has: page.locator('.kpi-stat__title', { hasText: title }) });
const section = (page: Page, title: string): Locator => page.locator('app-section-card').filter({ hasText: title }).first();

/** Shown on a person page until that person's closed tickets for this year have arrived. */
const CLOSED_LOADING = 'กำลังโหลดใบปิดของปีนี้ ตัวเลขในหน้านี้ยังไม่ครบ';

/**
 * A person page asks for the closed list after the route changes, and the cards stay at 0 until it arrives.
 * `/me` already has the signed-in person's closed tickets, so this wait is only for `/workspace/people/:id`.
 */
async function waitForPersonClosedTickets(page: Page): Promise<void> {
  const loading = page.getByText(CLOSED_LOADING);
  try {
    await loading.waitFor({ state: 'visible', timeout: 5_000 });
  } catch {
    // The list for this person was already loaded, so the notice never appeared.
  }
  await expect(loading).toHaveCount(0);
}

const value = (page: Page, title: string | RegExp): Locator => card(page, title).locator('.kpi-stat__value');

/** The card values, once none of them is still loading. */
async function numbers(page: Page): Promise<string[]> {
  for (const title of CARDS) await expect(value(page, title)).toHaveText(/\d/);
  return Promise.all(CARDS.map((title) => value(page, title).innerText()));
}

test('a lead sees the same numbers and work on a person’s page as that person on their first page', async ({ page }) => {
  await patchTicket(page, 'ALERT-BURN', { dueOn: '2026-01-05', firstDueOn: '2026-01-05', workingDaysLeft: -1 });
  await openAs(page, 'kanchawee', '/me');
  const own = await numbers(page);
  const todo = await section(page, 'สิ่งที่ต้องทำวันนี้').locator('.me-todo-row__title').allInnerTexts();
  const legend = await section(page, 'ภาพรวมสถานะงาน').locator('.me-overview-legend__row').allInnerTexts();
  expect(todo.length).toBeGreaterThan(0);

  await openAs(page, 'watchara', '/workspace/people/kanchawee');
  await waitForPersonClosedTickets(page);
  expect(await numbers(page)).toEqual(own);
  expect(await section(page, 'สิ่งที่ต้องทำวันนี้').locator('.me-todo-row__title').allInnerTexts()).toEqual(todo);
  expect(await section(page, 'ภาพรวมสถานะงาน').locator('.me-overview-legend__row').allInnerTexts()).toEqual(legend);
  await expect(section(page, 'ไทม์ไลน์กิจกรรมล่าสุด')).toBeVisible();
});

test('the page of another person speaks of them, not of the reader', async ({ page }) => {
  await openAs(page, 'watchara', '/workspace/people/kanchawee');
  await expect(section(page, 'สิ่งที่ต้องทำวันนี้')).toBeVisible();
  const main = await page.locator('app-page-workspace').innerText();
  expect(main).not.toMatch(/ของฉัน|ของคุณ|ให้คุณ|AI Coach|ทางลัด/);
  await expect(page.locator('.hero-band__kpi-strip')).toContainText('ดัชนีพัฒนาการ');
  await expect(page.locator('.hero-band__kpi-strip')).toContainText('แผนส่งมอบ');

  await card(page, 'ปิดสมบูรณ์แล้ว').locator('.kpi-stat').click();
  await expect(page.locator('app-chart-drill-drawer')).toContainText('IMP-KAN-FEAT');
});

test('tickets the person holds to check are listed on their page, asked for by person', async ({ page }) => {
  const asked: (string | null)[] = [];
  await page.route(/\/api\/work-items\/held(\?.*)?$/, async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('personId'));
    const row = {
      id: 'OP-9011', title: 'Ready to test', status: '*Developed', stage: 'Ready for QA', ownerId: 'nakarin',
      ownerName: 'นครินทร์', dueOn: '2026-12-20', opUrl: null, canOpen: false,
    };
    await route.fulfill({ json: { total: 1, rows: [row] } });
  });
  await openAs(page, 'watchara', '/workspace/people/kanchawee');
  await expect(section(page, 'ใบที่ถือไว้ตรวจ')).toContainText('OP-9011');
  expect(new Set(asked)).toEqual(new Set(['kanchawee']));
  await page.getByRole('button', { name: /ถือไว้ตรวจ 1 ใบ/ }).click();
  await expect(section(page, 'ใบที่ถือไว้ตรวจ')).toBeInViewport();
});

test('switching to another person changes every number to theirs', async ({ page }) => {
  await openAs(page, 'natthaphat', '/me');
  const own = await numbers(page);
  await openAs(page, 'watchara', '/workspace/people/kanchawee');
  await page.evaluate(() => {
    history.pushState(null, '', '/workspace/people/natthaphat');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { name: 'พนักงาน · ณัฐภัทร' })).toBeVisible();
  await waitForPersonClosedTickets(page);
  await page.waitForLoadState('networkidle');
  expect(await numbers(page)).toEqual(own);
});

test('the closed tickets are not counted before all of them are there', async ({ page }) => {
  let answer = (): void => undefined;
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/cockpit/closed-tickets*', async (route) => {
    await asked;
    await route.continue();
  });
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'watchara' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  await page.goto('/workspace/people/kanchawee');
  await expect(value(page, 'กำลังทำ')).toHaveText('1');
  await expect(value(page, 'ปิดสมบูรณ์แล้ว')).toHaveText('…');
  answer();
  await expect(value(page, 'ปิดสมบูรณ์แล้ว')).toHaveText('3');
});

test('the score tab shows the score of each closed ticket', async ({ page }) => {
  await openAs(page, 'kanchawee', '/me?tab=tickets');
  const own = page.locator('app-section-card').filter({ hasText: 'คะแนนใบงาน' });
  await expect(own.getByRole('columnheader', { name: 'คะแนน' })).toBeVisible();
  await expect(own.getByRole('columnheader', { name: 'ใช้จริง' })).toBeVisible();
  await own.getByRole('textbox', { name: 'ค้นหา' }).fill('IMP-KAN-FEAT');
  await own.getByRole('textbox', { name: 'ค้นหา' }).press('Enter');
  const ownRow = own.locator('.e-gridcontent tr.e-row').filter({ hasText: 'IMP-KAN-FEAT' });
  await expect(ownRow).toBeVisible();
  await expect(ownRow.locator('.sf-grid-score')).toHaveText(/^\d+(\.\d+)?$/);
  await expect(ownRow).toContainText('1.60');

  await openAs(page, 'watchara', '/workspace/people/kanchawee?tab=tickets');
  await waitForPersonClosedTickets(page);
  const other = page.locator('app-section-card').filter({ hasText: 'คะแนนใบงาน' });
  await expect(other.getByRole('columnheader', { name: 'คะแนน' })).toBeVisible();
  await other.getByRole('textbox', { name: 'ค้นหา' }).fill('IMP-KAN-FEAT');
  await other.getByRole('textbox', { name: 'ค้นหา' }).press('Enter');
  const otherRow = other.locator('.e-gridcontent tr.e-row').filter({ hasText: 'IMP-KAN-FEAT' });
  await expect(otherRow.locator('.sf-grid-score')).toHaveText(/^\d+(\.\d+)?$/);
});
