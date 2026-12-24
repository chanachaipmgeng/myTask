import { expect, Page, test } from '@playwright/test';

const WEB = 'http://127.0.0.1:4310';

const status = (name: string, stageBucket: string, more: object = {}) => ({
  id: name, opStatusId: 1, name, color: null, isClosed: false, stageBucket, isFairCutoff: false, isReopenTrigger: false,
  active: true, sortOrder: 10, source: 'openproject', ...more,
});
const type = (name: string, scoringCategory: string, defaultTrack: string | null = null) => ({
  id: name, opTypeId: 1, name, color: null, isMilestone: false, scoringCategory, defaultTrack, active: true, sortOrder: 10, source: 'openproject',
});

/** Opens a section of the integrations page as the admin, with a few entries in the system registry. */
async function openIntegrations(page: Page, section: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'chanachai' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  await page.route(/\/api\/bootstrap(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.masterData = {
      ...body.masterData,
      statuses: [
        status('Waiting for Code Review', 'Code Review'),
        status('*Developed', 'Ready for QA', { isFairCutoff: true }),
        status('Rejected/Cancelled', 'Done', { isClosed: true }),
      ],
      types: [type('DEV-Bugs Fix', 'Bug-Fix', 'RND'), type('CS-Service Request', 'Ops')],
    };
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/integrations?section=${section}`);
}

test('integrations: the status tab shows what the system registry says and leads there to change it', async ({ page }) => {
  await openIntegrations(page, 'op-audit');
  const row = (name: string) => page.locator('.e-grid .e-row').filter({ hasText: name });
  await expect(row('Waiting for Code Review').locator('app-status-badge')).toHaveText('Code Review');
  await expect(row('*Developed')).toContainText('นับเป็นวันส่งงาน');
  await expect(row('Rejected/Cancelled')).toContainText('ปิดงาน');
  await expect(row('DEV-Bugs Fix')).toContainText('Bug-Fix');
  await expect(row('CS-Service Request')).toContainText('Ops');
  // Nothing here can be typed over: the registry decides. (Each grid keeps a hidden clipboard box.)
  await expect(page.locator('app-integrations textarea:not(.e-clipboard)')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'จับคู่', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'แก้สถานะในทะเบียนระบบ' }).click();
  await expect(page).toHaveURL(/\/admin\/master-data\?tab=statuses$/);
  await page.goto('/integrations?section=op-audit');
  await page.getByRole('link', { name: 'แก้ประเภทในทะเบียนระบบ' }).click();
  await expect(page).toHaveURL(/\/admin\/master-data\?tab=types$/);
});

test('integrations: saving another section keeps the stored status and type pairs', async ({ page }) => {
  await openIntegrations(page, 'op-sla');
  const stored = (await (await page.request.get('/api/integrations/openproject')).json()).mapping;
  expect(Object.keys(stored.statusMap).length).toBeGreaterThan(0);
  const sent = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/integrations/openproject'));
  await page.getByRole('button', { name: 'บันทึกฟิลด์' }).click();
  const { mapping } = (await sent).postDataJSON();
  expect(mapping.statusMap).toEqual(stored.statusMap);
  expect(mapping.typeMap).toEqual(stored.typeMap);
});
