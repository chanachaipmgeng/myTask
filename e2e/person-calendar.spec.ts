import { expect, Locator, Page, test } from '@playwright/test';

// One calendar holds a person's hours, leave, company holidays and due tickets. The old address /me/time
// opens the calendar tab of /me, and the same calendar is the tab of their page. watchara leads kanchawee.
const WEB = 'http://127.0.0.1:4310';
const MONTH = { from: '2026-12-28', to: '2027-01-31' };

interface Hours {
  date: string;
  hours: number;
  ticketIds: string[];
}

interface Setup {
  hours?: Hours[] | 'error';
  /** The person has no account in myProject. */
  unlinked?: boolean;
  tickets?: Record<string, unknown>[];
  access?: 'executive';
  /** The person's track; the developers are the ones who must log every day. */
  track?: string;
}

/** Opens a page on Wednesday 13 January 2027 with known leave, holidays and hours; returns the hours asked for. */
async function open(page: Page, personId: string, path: string, setup: Setup = {}): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = [];
  await page.clock.setFixedTime(new Date('2027-01-13T03:00:00Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route(/\/api\/bootstrap(\/tickets)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const base = body.tickets.find((t: { assigneeId: string }) => t.assigneeId === 'kanchawee');
    body.tickets = [
      ...body.tickets.filter((t: { assigneeId: string }) => t.assigneeId !== 'kanchawee'),
      ...(setup.tickets ?? [
        { id: 'OP-9001', title: 'Late one', dueOn: '2027-01-12' },
        { id: 'OP-9002', title: 'Next one', dueOn: '2027-01-15' },
      ]).map((t) => ({ ...base, opId: 9001, closed: false, closedOn: null, workflowStatus: 'In Progress', ...t })),
    ];
    body.people = body.people?.map((p: { id: string }) => (p.id === 'kanchawee' ? { ...p, track: setup.track ?? 'RND' } : p));
    if (body.leaves) {
      body.leaves = [{ id: 'l1', userId: 'kanchawee', leaveDate: '2027-01-05', leaveType: 'SICK', deductMd: 1, source: 'hrplus' }];
      body.holidays = [{ date: '2027-01-07', name: 'วันรัฐธรรมนูญ' }];
    }
    if (setup.access && body.auth?.person) {
      body.auth.access = setup.access;
      body.auth.person.access = setup.access;
    }
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/cockpit/closed-tickets*', (route) =>
    route.fulfill({ json: { tickets: [], truncated: false, closedSince: '2027-01-01' } }),
  );
  await page.route('**/api/team-time*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    asked.push(params);
    if (setup.hours === 'error') return route.fulfill({ status: 500, json: { message: 'boom' } });
    const days: { date: string; hours: number; ticketIds: string[]; hasGitlabActivity: boolean }[] = [];
    for (let d = new Date(`${params.get('from')}T00:00:00Z`); d <= new Date(`${params.get('to')}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const date = d.toISOString().slice(0, 10);
      const known = (setup.hours as Hours[] | undefined)?.find((h) => h.date === date);
      days.push({ date, hours: known?.hours ?? 0, ticketIds: known?.ticketIds ?? [], hasGitlabActivity: false });
    }
    const row = {
      personId: params.get('personId') ?? 'kanchawee', nickname: 'กานต์ชวี', openprojectUserId: setup.unlinked ? null : 77, gitlabUsername: null,
      days, totalHours: days.reduce((sum, d) => sum + d.hours, 0),
    };
    return route.fulfill({
      json: {
        source: 'live', from: params.get('from'), to: params.get('to'), days: days.map((d) => d.date), hoursPerDayTarget: 6,
        writeback: true, rows: [row], errors: [],
      },
    });
  });
  const res = await page.request.post('/api/auth/dev', { data: { personId }, headers: { Origin: WEB } });
  expect(res.ok(), `dev login as ${personId}`).toBeTruthy();
  await page.goto(path);
  await expect(page.locator('app-person-calendar .e-schedule, app-team-time table.matrix')).toBeVisible();
  await page.waitForLoadState('networkidle');
  return asked;
}

const HOURS: Hours[] = [
  { date: '2027-01-11', hours: 6, ticketIds: ['OP-9001'] },
  { date: '2027-01-12', hours: 2, ticketIds: ['OP-9001'] },
];
const entry = (page: Page, date: string, kind: string): Locator =>
  page.locator(`app-person-calendar .e-schedule [data-date="${date}"][data-kind="${kind}"]`);
// Syncfusion's tick is a glyph in front of the name.
const layer = (page: Page, name: string): Locator => page.getByRole('checkbox', { name: new RegExp(`${name}$`) });
const drawer = (page: Page): Locator => page.locator('#day-drawer');
const kpi = (page: Page, title: string): Locator =>
  page.locator('app-person-calendar app-kpi-stat').filter({ hasText: title }).locator('.kpi-stat__value');

async function expectWholeMonth(page: Page): Promise<void> {
  await expect(entry(page, '2027-01-11', 'full')).toContainText('6/6 ชม.');
  await expect(entry(page, '2027-01-12', 'short')).toContainText('2/6 ชม.');
  await expect(entry(page, '2027-01-08', 'missing')).toContainText('ยังไม่ลง');
  await expect(entry(page, '2027-01-05', 'leave')).toContainText('ลาป่วย');
  await expect(entry(page, '2027-01-05', 'missing')).toHaveCount(0);
  await expect(entry(page, '2027-01-07', 'holiday')).toContainText('วันรัฐธรรมนูญ');
  await expect(entry(page, '2027-01-12', 'late')).toContainText('OP-9001');
  await expect(entry(page, '2027-01-15', 'open')).toContainText('OP-9002');
  await expect(kpi(page, 'ชั่วโมงที่ลง')).toHaveText('8 ชม.');
  await expect(kpi(page, 'วันลา')).toHaveText('1 วัน');
}

test('my calendar holds my hours, leave, company holidays and due tickets', async ({ page }) => {
  const asked = await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await expect(page).toHaveURL((url) => url.pathname === '/me' && url.searchParams.get('tab') === 'schedule');
  await expect(page.getByRole('heading', { name: 'ภาพรวมของฉัน' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'ปฏิทิน & เวลา' })).toHaveAttribute('aria-selected', 'true');
  await expectWholeMonth(page);
  expect(asked.map((q) => [q.get('personId'), q.get('from'), q.get('to')])[0]).toEqual(['kanchawee', MONTH.from, MONTH.to]);
});

// It is as tall as its content, and redrawing it on every change of height made it redraw itself without end.
test('the calendar stays still once it is drawn', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await expect(entry(page, '2027-01-11', 'full')).toBeVisible();
  const redraws = await page.locator('app-person-calendar .e-schedule').evaluate(async (el) => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    await wait(1500);
    let count = 0;
    const observer = new MutationObserver((list) => (count += list.filter((m) => m.addedNodes.length > 0).length));
    observer.observe(el, { childList: true, subtree: true });
    await wait(1500);
    observer.disconnect();
    return count;
  });
  expect(redraws).toBe(0);
});

test('a busy day keeps its entries inside its own week after every redraw', async ({ page }) => {
  const tickets = [1, 2, 3, 4, 5].map((n) => ({ id: `OP-910${n}`, title: `Ticket ${n}`, dueOn: '2027-01-19' }));
  await open(page, 'kanchawee', '/me/time', { hours: HOURS, tickets });
  const more = entry(page, '2027-01-19', 'more');
  const spill: number[] = [];
  for (let redraw = 0; redraw < 6; redraw++) {
    await expect(more).toBeVisible();
    await page.waitForTimeout(250);
    spill.push(await more.evaluate((el) => Math.round(el.getBoundingClientRect().bottom - el.closest('td')!.getBoundingClientRect().bottom)));
    await layer(page, 'วันลา').click();
  }
  expect(Math.max(...spill), `past the bottom of the day, per redraw: ${spill.join(', ')}`).toBeLessThanOrEqual(0);
});

test('each kind of entry can be switched off on its own', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await expect(entry(page, '2027-01-12', 'late')).toBeVisible();
  await layer(page, 'ใบงานครบกำหนด').click();
  await expect(entry(page, '2027-01-12', 'late')).toHaveCount(0);
  await expect(entry(page, '2027-01-12', 'short')).toBeVisible();
  await layer(page, 'ลงเวลา').click();
  await expect(entry(page, '2027-01-12', 'short')).toHaveCount(0);
  await expect(entry(page, '2027-01-08', 'missing')).toHaveCount(0);
  await expect(entry(page, '2027-01-05', 'leave')).toBeVisible();
  await layer(page, 'ใบงานครบกำหนด').click();
  await expect(entry(page, '2027-01-12', 'late')).toBeVisible();
});

test('a day opens with its hours, its tickets and a form to log my own time', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await entry(page, '2027-01-12', 'short').click();
  await expect(drawer(page)).toContainText('/ 6 ชม.');
  await expect(drawer(page)).toContainText('ใบงานที่ลงเวลาในวันนี้ (1)');
  await expect(drawer(page)).toContainText('ใบงานที่ครบกำหนดวันนี้ (1)');
  await expect(drawer(page)).toContainText('ลงเวลาเพิ่มลง myProject');
  await drawer(page).getByRole('button', { name: 'OP-9001' }).first().click();
  await expect(page.locator('app-ticket-detail-dialog')).toContainText('Late one');
});

test('a day off says why', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await entry(page, '2027-01-05', 'leave').click();
  await expect(drawer(page)).toContainText('ลาป่วย');
});

test('a lead sees the same calendar on the page of a person, to read only', async ({ page }) => {
  const asked = await open(page, 'watchara', '/workspace/people/kanchawee?tab=schedule', { hours: HOURS });
  await expectWholeMonth(page);
  expect(new Set(asked.map((q) => q.get('personId')))).toEqual(new Set(['kanchawee']));
  await expect(page.locator('app-person-calendar')).not.toContainText(/ของฉัน|ของคุณ/);
  await entry(page, '2027-01-12', 'short').click();
  await expect(drawer(page)).toContainText('ใบงานที่ลงเวลาในวันนี้ (1)');
  await expect(drawer(page)).not.toContainText('ลงเวลาเพิ่ม');
});

test('the next month asks for its own hours', async ({ page }) => {
  const asked = await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await page.locator('app-person-calendar .e-schedule .e-next button').click();
  await expect.poll(() => asked.at(-1)?.get('from')).toBe('2027-02-01');
  await expect(kpi(page, 'ชั่วโมงที่ลง')).toHaveText('0 ชม.');
});

test('hours that did not load are never shown as missing', async ({ page }) => {
  await open(page, 'watchara', '/workspace/people/kanchawee?tab=schedule', { hours: 'error' });
  await expect(page.locator('app-person-calendar')).toContainText('โหลดชั่วโมงที่ลงไม่สำเร็จ');
  await expect(entry(page, '2027-01-05', 'leave')).toBeVisible();
  await expect(entry(page, '2027-01-08', 'missing')).toHaveCount(0);
  await expect(kpi(page, 'ชั่วโมงที่ลง')).toHaveText('—');
});

test('a person without a myProject account is not said to have missed their hours', async ({ page }) => {
  await open(page, 'watchara', '/workspace/people/kanchawee?tab=schedule', { hours: [], unlinked: true });
  await expect(page.locator('app-person-calendar')).toContainText('ยังไม่ผูกกับบัญชี myProject');
  await expect(entry(page, '2027-01-08', 'missing')).toHaveCount(0);
});

test('someone outside the developers may log time and is not told that days are missing', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS, track: 'IMP' });
  await expect(entry(page, '2027-01-12', 'full')).toHaveText('2 ชม.');
  await expect(entry(page, '2027-01-08', 'missing')).toHaveCount(0);
  await expect(page.locator('app-person-calendar')).not.toContainText(/ยังไม่ลง|ยังลงไม่ครบ|ยังไม่ครบ/);
  await expect(page.locator('app-person-calendar')).toContainText('สายงานนี้ไม่ต้องลงเวลารายวัน');
  await expect(kpi(page, 'ชั่วโมงที่ลง')).toHaveText('8 ชม.');
  await entry(page, '2027-01-12', 'full').click();
  await expect(drawer(page)).not.toContainText(/ขาด|\/ 0/);
  await expect(drawer(page)).toContainText('ลงเวลาเพิ่มลง myProject');
});

for (const [who, track, short, empty] of [
  ['a developer', 'RND', /cell--warn/, /cell--empty/],
  ['someone outside the developers', 'IMP', /cell--ok/, /cell--off/],
] as const) {
  test(`the team table judges the days of ${who} as their own calendar does`, async ({ page }) => {
    await open(page, 'watchara', '/team/time', { hours: HOURS, track });
    const days = page.locator('app-team-time table.matrix tbody tr').first().locator('button.cell');
    await expect(days.nth(0)).toHaveClass(/cell--ok/);
    await expect(days.nth(1)).toHaveClass(short);
    await expect(days.nth(2)).toHaveClass(empty);
  });
}

test('a developer is reminded from the day daily logging starts, not before', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', { hours: HOURS });
  await expect(entry(page, '2027-01-04', 'missing')).toBeVisible();
  await expect(entry(page, '2026-12-30', 'missing')).toHaveCount(0);
  await page.locator('app-person-calendar .e-schedule .e-prev button').click();
  await expect(page.locator('app-person-calendar')).toContainText('เริ่มลงเวลารายวัน 01/01/2027');
  await expect(entry(page, '2026-12-15', 'missing')).toHaveCount(0);
});

test('an executive sees leave, holidays and due tickets, and no hours', async ({ page }) => {
  const asked = await open(page, 'watchara', '/workspace/people/kanchawee?tab=schedule', { hours: HOURS, access: 'executive' });
  await expect(entry(page, '2027-01-05', 'leave')).toBeVisible();
  await expect(entry(page, '2027-01-12', 'late')).toBeVisible();
  await expect(layer(page, 'ลงเวลา')).toHaveCount(0);
  await expect(page.locator('app-person-calendar')).not.toContainText('ชม.');
  expect(asked).toEqual([]);
});

test('an executive still sees the hours on their own calendar', async ({ page }) => {
  const asked = await open(page, 'watchara', '/me/time', { hours: HOURS, access: 'executive' });
  await expect(layer(page, 'ลงเวลา')).toBeChecked();
  expect(asked[0]!.get('personId')).toBe('watchara');
});

test('a day with many due tickets shows three and says how many more', async ({ page }) => {
  await open(page, 'kanchawee', '/me/time', {
    hours: HOURS,
    tickets: [1, 2, 3, 4, 5].map((n) => ({ id: `OP-910${n}`, title: `T${n}`, dueOn: '2027-01-15' })),
  });
  await expect(entry(page, '2027-01-15', 'open')).toHaveCount(3);
  await entry(page, '2027-01-15', 'more').filter({ hasText: 'อีก 2 ใบ' }).click();
  await expect(drawer(page)).toContainText('ใบงานที่ครบกำหนดวันนี้ (5)');
});

test('the old calendar address opens the calendar of today', async ({ page }) => {
  await open(page, 'watchara', '/schedule');
  await expect(page).toHaveURL((url) => url.pathname === '/me' && url.searchParams.get('tab') === 'schedule');
  await page.goto('/schedule?scope=team&teamId=implement');
  await expect(page).toHaveURL((url) => url.pathname === '/team/schedule' && url.searchParams.get('teamId') === 'implement' && !url.searchParams.has('scope'));
  await expect(page.getByRole('heading', { name: 'ปฏิทินทีม & วันลา' })).toBeVisible();
});

test('a member who opens the team calendar lands on their own', async ({ page }) => {
  await open(page, 'kanchawee', '/team/schedule');
  await expect(page).toHaveURL((url) => url.pathname === '/me' && url.searchParams.get('tab') === 'schedule');
});
