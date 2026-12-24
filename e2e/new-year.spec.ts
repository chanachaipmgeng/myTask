import { expect, Page, test } from '@playwright/test';

// Statistics and the index count from 1 January, so for the first days of a year nobody has a closed ticket yet.
const WEB = 'http://127.0.0.1:4310';

/** The browser is on 4 January 2027 and the server has scored nobody this year; tickets closed in 2026 are still loaded. */
async function openInJanuary(page: Page, personId: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId }, headers: { Origin: WEB } });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
  await page.clock.install({ time: new Date('2027-01-04T09:00:00+07:00') });
  await page.route('**/api/scores/people', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const row of body.people) Object.assign(row.score, { developmentIndex: 0, closedCount: 0 });
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/cockpit/closed-tickets*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, tickets: [], closedSince: '2027-01-01' } });
  });
}

test.describe('first days of a year', () => {
  test('my index in the side menu has no value yet, instead of 0 below the target', async ({ page }) => {
    await openInJanuary(page, 'watchara');
    await page.goto('/work/list');
    const card = page.locator('.sidebar-score-card');
    await expect(card).toContainText(/ในมือ \d+ ใบ/);
    await expect(card.locator('.sidebar-score-card__val')).toHaveText('—');
    await expect(card).not.toContainText('ต่ำกว่าเป้า');
  });

  test('the team index on the overview has no value yet', async ({ page }) => {
    await openInJanuary(page, 'watchara');
    await page.goto('/cockpit');
    const metric = page.locator('app-hero-band').first();
    await expect(metric).toContainText('ยังไม่มีใบปิดในปีนี้');
    await expect(metric).not.toContainText('ต่ำกว่าเป้า');
  });

  test('the average index on the team page has no value yet', async ({ page }) => {
    await openInJanuary(page, 'watchara');
    await page.goto('/team');
    const kpi = page.locator('app-kpi-stat').filter({ hasText: 'ดัชนีเฉลี่ย' });
    await expect(kpi).toContainText('—');
    await expect(kpi).toContainText('ยังไม่มีใบปิด');
  });
});
