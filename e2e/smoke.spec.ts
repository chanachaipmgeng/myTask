import { expect, Page, test } from '@playwright/test';

// Seed accounts: itsara = member in watchara's team, watchara = lead, chanachai = admin.
const WEB = 'http://127.0.0.1:4310';

async function loginAs(page: Page, personId: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', {
    data: { personId },
    headers: { Origin: WEB },
  });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
}

test.describe('UI smoke', () => {
  test('lead: my work, board, scores table and ticket drawer', async ({ page }) => {
    await loginAs(page, 'watchara');

    await page.goto('/me');
    await expect(page.getByRole('heading', { name: 'พื้นที่ของฉัน' }).first()).toBeVisible();

    await page.goto('/work/board');
    await expect(page.locator('ejs-kanban, .e-kanban').first()).toBeVisible();

    await page.goto('/quality/tickets');
    await expect(page.getByText('คะแนนตรงกับเซิร์ฟเวอร์')).toBeVisible();

    const ticketLink = page.locator('.e-grid .e-row button.e-link').first();
    await expect(ticketLink).toBeVisible();
    await ticketLink.click();
    await expect(page.locator('.score-history summary')).toContainText('ประวัติคะแนนที่เซิร์ฟเวอร์บันทึก');
  });

  test('member: privacy page lists the lead view and downloads my data', async ({ page }) => {
    // A lead opens the team scores first, so the member has an access-log entry.
    await loginAs(page, 'watchara');
    expect((await page.request.get('/api/scores/totals')).ok()).toBeTruthy();

    await loginAs(page, 'itsara');
    await page.goto('/me/privacy');
    await expect(page.getByRole('heading', { name: 'ความเป็นส่วนตัวของฉัน' }).first()).toBeVisible();
    await expect(page.getByText('วัชระ').first()).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /ดาวน์โหลดข้อมูลของฉัน/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^my-data-itsara-\d{4}-\d{2}-\d{2}\.json$/);
    await expect(page.getByText('ส่งออกข้อมูลส่วนตัว').first()).toBeVisible();
  });

  test('admin: governance tab verifies the audit chain', async ({ page }) => {
    await loginAs(page, 'chanachai');
    await page.goto('/admin?tab=governance');
    await expect(page.getByText('คะแนนทางการ (Score Ledger)')).toBeVisible();
    await page.getByRole('button', { name: 'ตรวจ audit chain' }).click();
    await expect(page.getByText(/^สมบูรณ์ \d/)).toBeVisible();
  });
});
