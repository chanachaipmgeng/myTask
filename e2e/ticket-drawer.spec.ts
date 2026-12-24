import { expect, Page, test } from '@playwright/test';

const WEB = 'http://127.0.0.1:4310';
const CARD = 'IMP-OPEN';
const ID = 'OP-900100';

const UNIT_TEST = {
  key: 'unitTest', label: 'Unit Test', kind: 'options', group: 'test', cfKey: 'customField195', cfName: 'Unit Test',
  writable: true, multiple: true, value: [1],
  options: [{ id: 1, label: 'ไม่ได้ทดสอบ' }, { id: 2, label: 'ใบงานไม่ต้องทดสอบ' }],
};

/** Opens a myProject ticket from the list; its myProject fields are answered here. */
async function openTicket(page: Page): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'watchara' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  const own = (rows?: { id: string }[]) =>
    rows?.map((t) => (t.id === CARD ? { ...t, id: ID, opId: 900100, source: 'openproject' } : t));
  await page.route(/\/api\/(bootstrap(\/tickets)?|work-items)(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.openprojectWriteback = true;
    for (const key of ['tickets', 'items', 'result']) if (body[key]) body[key] = own(body[key]);
    await route.fulfill({ response, json: body });
  });
  await page.route(`**/api/work-items/${ID}/op-fields`, (route) =>
    route.fulfill({ json: { ok: true, writeback: true, canEdit: true, fields: [UNIT_TEST], slaContext: null } }),
  );
  await page.goto('/work/list');
  await page.locator('.e-grid .e-row').getByText(ID).first().click();
  await expect(page.locator('#ticket-detail-drawer')).toBeVisible();
}

test('ticket drawer: taking a choice off a field keeps the drawer and the edit', async ({ page }) => {
  await openTicket(page);
  const drawer = page.locator('#ticket-detail-drawer');
  await drawer.locator('.fix-info').getByRole('button', { name: 'แก้ไข' }).click();
  const field = drawer.locator('.opf__field').filter({ hasText: 'Unit Test' });
  await expect(field.locator('.e-chips')).toHaveCount(1);
  await field.locator('.e-chips .e-chips-close').click();

  // Long enough for the drawer to have slid out if the click counted as one outside it.
  await page.waitForTimeout(700);
  await expect(drawer).toHaveClass(/e-open/);
  await expect(field.locator('.e-chips')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(field).toHaveClass(/is-changed/);
});

test('ticket drawer: a click beside it still closes it', async ({ page }) => {
  await openTicket(page);
  await page.mouse.click(20, 450);
  await expect(page.locator('#ticket-detail-drawer')).toHaveClass(/e-close/);
});
