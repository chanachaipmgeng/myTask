import { expect, Locator, Page, test } from '@playwright/test';

// The filter bar starts on open tickets. Pages about results (missing data, disputes, the team page) are about
// closed tickets, so there it must start on every status. watchara leads Implement; IMP-REOPEN is closed, IMP-OPEN open.
const WEB = 'http://127.0.0.1:4310';

async function openAs(page: Page, personId: string, path: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId }, headers: { Origin: WEB } });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
  await page.goto(path);
}

const row = (page: Page, id: string): Locator => page.locator('.e-gridcontent tr.e-row').filter({ hasText: id });

/** Picks a value of「สถานะ」in the filter bar. */
async function pickStatus(page: Page, label: string): Promise<void> {
  await page.getByRole('button', { name: 'ตัวกรองเพิ่ม' }).click();
  await statusField(page).locator('.e-ddl').click();
  // The list ignores a click while it still fades in.
  await expect(page.locator('.e-ddl.e-popup-open')).toHaveCSS('opacity', '1');
  await page.locator('.e-popup-open .e-list-item').filter({ hasText: label }).click();
  await expect(page).toHaveURL(/statusScope=/);
}
const statusField = (page: Page): Locator =>
  page.locator('.filter-popover .workspace-filter-field').filter({ hasText: 'สถานะ' });

test('missing data: a lead sees the closed tickets, until they pick open tickets only', async ({ page }) => {
  await openAs(page, 'watchara', '/quality/data-gaps?view=all');
  await expect(row(page, 'IMP-REOPEN')).toBeVisible();

  await pickStatus(page, 'งานเปิดอยู่');
  await expect(row(page, 'IMP-REOPEN')).toHaveCount(0);
  await expect(row(page, 'IMP-OPEN')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('statusScope')).toBe('unclosed');
});

test('missing data: a member sees their own closed tickets', async ({ page }) => {
  await openAs(page, 'kanchawee', '/quality/data-gaps?view=all');
  await expect(row(page, 'IMP-KAN-FEAT')).toBeVisible();
});

test('disputes: a lead can ask for a review of a closed ticket', async ({ page }) => {
  await openAs(page, 'watchara', '/quality/disputes');
  await page.getByRole('button', { name: /ยื่น/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /ยื่นขอทบทวนคะแนนใบงาน/ });
  await dialog.locator('.e-ddl').first().click();
  await expect(page.locator('.e-popup-open .e-list-item').filter({ hasText: 'IMP-REOPEN' })).toBeVisible();
});

test('the priority picked in the bar stays when moving to another page', async ({ page }) => {
  await openAs(page, 'watchara', '/work/list?priority=High');
  await expect(page.locator('.workspace-filter-summary')).toContainText('ความสำคัญ High');
  await page.locator('#app-nav').getByText('ภาพรวม & ทีม', { exact: true }).first().click();
  await expect(page).toHaveURL(/\/cockpit/);
  await expect(page.locator('.workspace-filter-summary')).toContainText('ความสำคัญ High');
  await page.locator('nav.shell-contextual-tabs').getByText('ผลงานทีม', { exact: true }).click();
  await expect(page).toHaveURL(/\/team/);
  await expect(page.locator('.workspace-filter-summary')).toContainText('ความสำคัญ High');
});

test('team page: the work by type counts the closed tickets', async ({ page }) => {
  await openAs(page, 'watchara', '/team');
  // "12.5 MD (ใบปิดใช้ MD จริง · ใบเปิดใช้ประมาณการ)": the open tickets of the team are only a small part of it.
  const card = page.locator('app-section-card').filter({ hasText: 'หมวดงานแยกสาย' }).first();
  const md = async () => Number((await card.innerText()).match(/([\d,.]+) MD \(/)?.[1].replace(/,/g, ''));
  await page.waitForLoadState('networkidle');
  const all = await md();
  await pickStatus(page, 'งานเปิดอยู่');
  await expect.poll(md).toBeLessThan(all);
});

test('the scores table still starts on closed tickets, and the work list on open ones', async ({ page }) => {
  await openAs(page, 'watchara', '/team');
  await expect(page.locator('app-hero-band, app-page-head').first()).toBeVisible();
  await page.evaluate(() => {
    history.pushState(null, '', '/quality/tickets');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(row(page, 'IMP-REOPEN')).toBeVisible();
  await expect(row(page, 'IMP-OPEN')).toHaveCount(0);

  await page.evaluate(() => {
    history.pushState(null, '', '/work/list');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(row(page, 'IMP-OPEN').first()).toBeVisible();
  await expect(row(page, 'IMP-REOPEN')).toHaveCount(0);
});
