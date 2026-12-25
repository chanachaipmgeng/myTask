import { expect, Page, test } from '@playwright/test';

// Seed accounts: chanachai = admin in R&D, kanchawee = member of Implement, watchara = lead of Implement.
const WEB = 'http://127.0.0.1:4310';

async function loginAs(page: Page, personId: string): Promise<void> {
  const res = await page.request.post('/api/auth/dev', { data: { personId }, headers: { Origin: WEB } });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
}

/** Drags a board card to a column with the mouse, as a person does. */
async function dragCard(page: Page, id: string, column: string): Promise<void> {
  const card = page.locator(`.e-card[data-id="${id}"]`);
  await card.scrollIntoViewIfNeeded();
  const from = (await card.boundingBox())!;
  const to = (await page.locator(`.e-content-cells[data-key="${column}"]`).first().boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 45, from.y + 25, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 12 });
  await page.mouse.up();
}

interface Patch {
  ticket?: { id: string; patch: Record<string, unknown> };
  writeback?: boolean;
}

/** `ticket` changes one ticket as the server sends it, `writeback` the myProject switch. */
async function patchTickets(page: Page, options: Patch): Promise<void> {
  await page.route(/\/api\/bootstrap(\/tickets)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (options.writeback !== undefined) body.openprojectWriteback = options.writeback;
    if (options.ticket) {
      body.tickets = body.tickets.map((t: { id: string }) =>
        t.id === options.ticket!.id ? { ...t, ...options.ticket!.patch } : t,
      );
    }
    await route.fulfill({ response, json: body });
  });
}

async function openBoard(page: Page, options: Patch): Promise<void> {
  await patchTickets(page, options);
  await loginAs(page, 'watchara');
  await page.goto('/work/board');
  // The board is drawn again when the closed tickets arrive; dragging before that loses the card.
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.e-kanban .e-card').first()).toBeVisible();
}

const toast = (page: Page, text: string) => page.locator('.e-toast[role="alert"]').filter({ hasText: text });

const CARD = 'IMP-OPEN';
/** Everything the board asks for before Code Review. */
const READY = { firstDueOn: '2026-12-31', mrLink: 'https://git.example/mr/1' };
const MY_PROJECT = { ...READY, opId: 900100, source: 'openproject' };

test('admin: the index board shows the server score of every team, not only their own', async ({ page }) => {
  await loginAs(page, 'chanachai');
  // Outside the admin menus the server only returns the admin's own team.
  await page.route('**/api/scores/people', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const row of body.people) if (row.personId === 'kanchawee') row.score.developmentIndex = 12.3;
    await route.fulfill({ response, json: body });
  });
  const first = page.waitForResponse('**/api/scores/people');
  await page.goto('/me');
  expect(((await (await first).json()).people as { personId: string }[]).some((p) => p.personId === 'kanchawee')).toBe(false);

  await page.evaluate(() => {
    history.pushState(null, '', '/people');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByText('12.3').first()).toBeVisible();
});

/** One person of the people list as the server sends it, on another track. */
async function patchTrack(page: Page, personId: string, track: string): Promise<void> {
  await page.route(/\/api\/bootstrap(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.people = body.people.map((p: { id: string }) => (p.id === personId ? { ...p, track } : p));
    await route.fulfill({ response, json: body });
  });
}

test('person page: a Support person is labelled Support and sees the Support formula', async ({ page }) => {
  await patchTrack(page, 'kanchawee', 'SUP');
  await loginAs(page, 'chanachai');
  await page.goto('/workspace/people/kanchawee');
  await page.getByRole('tab', { name: 'วิเคราะห์', exact: true }).click();
  const formula = page.locator('[data-formula="SUP"]').first();
  await expect(formula).toContainText('สูตร Support: คะแนนถ่วง 45%');
  await expect(page.getByText('สูตร Implement')).toHaveCount(0);
});

for (const [name, mine, me, tab, team] of [
  ['Git & MR', '/mygit?scope=mine', '/me', 'git', '/mygit'],
  ['time log', '/me/time', '/me', 'schedule', '/team/time'],
] as const) {
  test(`${name}: my tab and the team page link to each other instead of a switch inside the page`, async ({ page }) => {
    await loginAs(page, 'watchara');
    await page.goto(mine);
    const toTeam = page.getByRole('link', { name: 'ดูของทีม' });
    await expect(toTeam).toBeVisible();
    await expect(page.getByRole('button', { name: 'ของทีม', exact: true })).toHaveCount(0);
    await toTeam.click();
    await expect(page).toHaveURL((url) => url.pathname === team && url.searchParams.get('scope') === null);
    await page.getByRole('link', { name: 'ดูของฉัน' }).click();
    await expect(page).toHaveURL((url) => url.pathname === me && url.searchParams.get('tab') === tab);
    await expect(toTeam).toBeVisible();
  });
}

test('a member is not offered the team pages', async ({ page }) => {
  await loginAs(page, 'kanchawee');
  for (const path of ['/mygit?scope=mine', '/me/time']) {
    await page.goto(path);
    await expect(page.locator('app-page-head')).toBeVisible();
    await expect(page.getByRole('link', { name: 'ดูของทีม' })).toHaveCount(0);
  }
});

test('board: with writeback off a myProject card says why it cannot move and nothing is sent', async ({ page }) => {
  const saves: string[] = [];
  page.on('request', (r) => r.method() === 'PATCH' && saves.push(r.url()));
  await openBoard(page, { ticket: { id: CARD, patch: MY_PROJECT } });
  await dragCard(page, CARD, 'Code Review');
  await expect(page.locator('.e-dialog.e-popup-open')).toContainText('ย้ายสถานะใน myProject');
  await expect(page.locator('.e-dialog.e-popup-open')).not.toContainText('จะเปลี่ยนตามด้วย');
  await page.locator('.e-dialog.e-popup-open').getByRole('button', { name: 'รับทราบ' }).click();
  expect(saves).toEqual([]);
});

test('board: with writeback on a myProject card still asks before it moves', async ({ page }) => {
  await openBoard(page, { ticket: { id: CARD, patch: MY_PROJECT }, writeback: true });
  await dragCard(page, CARD, 'Code Review');
  await expect(page.locator('.e-dialog.e-popup-open')).toContainText('จะเปลี่ยนตามด้วย');
});

test('board: a move the server refuses shows only the error', async ({ page }) => {
  await openBoard(page, { ticket: { id: CARD, patch: READY } });
  await page.route(`**/api/work-items/${CARD}`, (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ json: { ok: false, message: 'บันทึกไม่ได้ (ทดสอบ)' } })
      : route.continue(),
  );
  await dragCard(page, CARD, 'Code Review');
  await expect(toast(page, 'บันทึกไม่ได้ (ทดสอบ)')).toBeVisible();
  await expect(toast(page, `ย้าย ${CARD}`)).toHaveCount(0);
});

test('board: a saved move says so', async ({ page }) => {
  await openBoard(page, { ticket: { id: CARD, patch: READY } });
  await dragCard(page, CARD, 'Code Review');
  await expect(toast(page, `ย้าย ${CARD}`)).toBeVisible();
});

test('scores table: an update the server refuses keeps the form open and shows only the error', async ({ page }) => {
  await loginAs(page, 'watchara');
  await page.route('**/api/work-items/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ json: { ok: false, message: 'บันทึกไม่ได้ (ทดสอบ)' } })
      : route.continue(),
  );
  await page.goto('/quality/tickets');
  await page.locator('.e-grid .e-row button').filter({ hasText: 'อัปเดต' }).first().click();
  await page.getByRole('button', { name: 'บันทึกการอัปเดต' }).click();
  await expect(toast(page, 'บันทึกไม่ได้ (ทดสอบ)')).toBeVisible();
  await expect(toast(page, 'เรียบร้อยแล้ว')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'บันทึกการอัปเดต' })).toBeVisible();
});

test('scores table: the search filters while typing and keeps the text as it was typed', async ({ page }) => {
  await loginAs(page, 'watchara');
  await page.goto('/quality/tickets');
  const ids = page.locator('.e-grid .e-row button.e-link');
  await expect(ids.nth(1)).toBeVisible();
  const id = (await ids.first().innerText()).trim();
  expect(id).toMatch(/[A-Z]/);

  const box = page.locator('.ticket-search input');
  await box.pressSequentially(id, { delay: 30 });
  await expect(ids).toHaveText([id]);
  await expect(box).toHaveValue(id);

  await box.pressSequentially(' ');
  await box.press('Enter');
  await expect(box).toHaveValue(`${id} `);
  await expect(ids).toHaveText([id]);
});

test('scores table: the search finds tickets by the name of the person who holds them', async ({ page }) => {
  await loginAs(page, 'watchara');
  await page.goto('/quality/tickets');
  const rows = page.locator('.e-grid .e-row');
  const theirs = rows.filter({ hasText: 'กัณชวีร์' });
  await expect(theirs.first()).toBeVisible();
  const count = await theirs.count();
  expect(count).toBeLessThan(await rows.count());

  await page.locator('.ticket-search input').pressSequentially('กัณชวีร์', { delay: 30 });
  await expect(rows).toHaveCount(count);
  await expect(theirs).toHaveCount(count);
});

test('people list for the admin: the search filters while typing', async ({ page }) => {
  await loginAs(page, 'chanachai');
  await page.goto('/admin');
  const box = page.locator('app-sf-textbox[placeholder^="ค้นหาชื่อ / อีเมล"] input');
  await expect(page.locator('.e-grid .e-row').nth(1)).toBeVisible();
  await box.pressSequentially('kanchawee', { delay: 30 });
  await expect(page.locator('.e-grid .e-row')).toHaveCount(1);
});

test('people cards: the picture stays clear of the name, team and badges', async ({ page }) => {
  await loginAs(page, 'chanachai');
  await page.goto('/workspace/people');
  const cards = page.locator('app-profile-card');
  await expect(cards.nth(1)).toBeVisible();
  const overlaps = await cards.evaluateAll((all) =>
    all
      .map((card) => ({
        name: card.querySelector('.profile-card__title')!.textContent!.trim(),
        gap:
          card.querySelector('.profile-card__meta')!.getBoundingClientRect().left -
          card.querySelector('.person-av')!.getBoundingClientRect().right,
      }))
      .filter((card) => card.gap < 8),
  );
  expect(overlaps).toEqual([]);
  await expect(cards.locator('app-status-badge').filter({ hasText: /R&D \(FE \/ BE \/ AI\)|QA \/ Tester|Implement|Infra \/ DevOps/ })).toHaveCount(0);
});

test('QA page: with writeback off sending back a myProject ticket says why it cannot, without asking', async ({ page }) => {
  await patchTickets(page, { ticket: { id: CARD, patch: { ...MY_PROJECT, workflowStatus: 'Ready for QA' } } });
  await loginAs(page, 'watchara');
  await page.goto('/quality/audit');
  // The evidence tab is there once some ticket has an MR; the page opens on the reopen causes.
  await page.getByRole('tab', { name: /หลักฐานส่งมอบ/ }).click();
  await page.locator('.e-grid .e-row').filter({ hasText: CARD }).getByRole('button', { name: 'เลือกใบนี้' }).click();
  await page.getByRole('button', { name: 'ตีกลับ Dev' }).click();
  await expect(toast(page, 'ย้ายสถานะใน myProject')).toBeVisible();
  await expect(page.locator('.e-dialog.e-popup-open')).toHaveCount(0);
});

test('a team lead is not offered buttons to pages only the admin may open', async ({ page }) => {
  await loginAs(page, 'watchara');
  await page.goto('/reports');
  await expect(page.getByText(/ยังไม่มีรอบที่ล็อกคะแนน/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'ไปหน้าตรวจและล็อกคะแนน' })).toHaveCount(0);
  // The old address opens the tab that took this page over.
  await page.goto('/insights/report');
  await expect(page).toHaveURL(/\/quality\/time-audit\?.*tab=bottlenecks/);
  await expect(page.getByRole('button', { name: /คำนวณใหม่/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ตั้งค่าการซิงก์' })).toHaveCount(0);

  await loginAs(page, 'chanachai');
  await page.goto('/reports');
  await expect(page.getByRole('link', { name: 'ไปหน้าตรวจและล็อกคะแนน' })).toBeVisible();
});

/** IMP-OPEN as a myProject ticket in review; the names and the save are answered here. */
async function openHandOn(page: Page, who: string, writeback: boolean): Promise<{ id: string; sent: unknown[]; answer: { json: object } }> {
  const id = 'OP-900100';
  const sent: unknown[] = [];
  const answer = { json: { ok: true, assigneeName: 'ผู้ตรวจ' } as object };
  await page.route(`**/api/work-items/${id}/assignee`, async (route) => {
    if (route.request().method() === 'POST') {
      sent.push(route.request().postDataJSON());
      return route.fulfill(answer);
    }
    // As slow as myProject: the dialog is fully open, with its focus settled, when the names arrive.
    await new Promise((done) => setTimeout(done, 500));
    return route.fulfill({
      json: {
        ok: true, writeback: true, title: 'งานทดสอบ', status: 'In progress', currentId: 11, scoreFollows: true,
        people: [{ id: 11, name: 'ผู้ถือเดิม' }, { id: 12, name: 'ผู้ตรวจ Reviewer' }, { id: 13, name: 'คนอื่น' }],
      },
    });
  });
  const patch = { ...MY_PROJECT, id, workflowStatus: 'Code Review' };
  await patchTickets(page, { ticket: { id: CARD, patch }, writeback });
  // The tables read their rows page by page instead.
  await page.route(/\/api\/work-items\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const key of ['tickets', 'items', 'result']) {
      body[key] = body[key]?.map((t: { id: string }) => (t.id === CARD ? { ...t, ...patch } : t));
    }
    await route.fulfill({ response, json: body });
  });
  await loginAs(page, who);
  return { id, sent, answer };
}

test('hand a ticket on: a member does it from the list and the board, and a refusal keeps the dialog open', async ({ page }) => {
  const { id, sent, answer } = await openHandOn(page, 'itsara', true);
  const dialog = page.locator('#assignee-dialog');
  answer.json = { ok: false, message: 'myProject ไม่รับ (ทดสอบ)' };

  await page.goto('/work/list');
  await page.locator('.e-grid .e-row').filter({ hasText: id }).getByRole('button', { name: `เปลี่ยน Assignee ของ ${id}` }).click();
  await expect(dialog).toContainText('ตอนนี้อยู่ที่ ผู้ถือเดิม');
  await expect(dialog).toContainText('ยังไม่ได้ระบุ Programmer');
  const save = dialog.getByRole('button', { name: 'เปลี่ยนใน myProject' });
  await expect(save).toBeDisabled();
  await dialog.locator('.e-ddl').first().click();
  const search = page.locator('.e-ddl.e-popup-open .e-input-filter');
  await expect(search).toBeFocused();
  await search.pressSequentially('review');
  // The name alone: the row also holds the person's picture, and its initials count as text.
  const names = page.locator('.e-ddl.e-popup-open .e-list-item .sf-ddl-person__label');
  await expect(names).toHaveText(['ผู้ตรวจ Reviewer']);
  await names.click();
  await save.click();
  await expect(dialog).toContainText('myProject ไม่รับ (ทดสอบ)');
  answer.json = { ok: true, assigneeName: 'ผู้ตรวจ' };
  await save.click();
  await expect(toast(page, `${id} อยู่ที่ ผู้ตรวจ แล้ว`)).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(sent).toEqual([{ opUserId: 12 }, { opUserId: 12 }]);

  await page.goto('/work/board');
  await page.waitForLoadState('networkidle');
  await page.locator(`.e-card[data-id="${id}"]`).click();
  await page.locator('#board-edit-dialog').getByRole('button', { name: 'เปลี่ยน Assignee' }).click();
  await expect(dialog).toContainText(id);
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(dialog).toBeHidden();
});

test('hand a ticket on: a lead does it from the scores table and the handoff page', async ({ page }) => {
  const { id } = await openHandOn(page, 'watchara', true);
  for (const path of ['/quality/tickets?status=open', '/work/handoff']) {
    await page.goto(path);
    if (path === '/work/handoff') await page.getByRole('button', { name: /ใบงานกำลังทำ → ตรวจ/ }).click();
    await page.locator('.e-grid .e-row').filter({ hasText: id }).getByRole('button', { name: `เปลี่ยน Assignee ของ ${id}` }).click();
    await expect(page.locator('#assignee-dialog'), path).toContainText('ตอนนี้อยู่ที่ ผู้ถือเดิม');
  }
});

test('hand a ticket on: not offered while writeback is off', async ({ page }) => {
  const { id } = await openHandOn(page, 'itsara', false);
  await page.goto('/work/list');
  await expect(page.locator('.e-grid .e-row').filter({ hasText: id })).toBeVisible();
  await expect(page.getByRole('button', { name: /^เปลี่ยน Assignee/ })).toHaveCount(0);
});
