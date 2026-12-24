import { expect, Page, test } from '@playwright/test';

// Seed account: watchara = lead of Implement, so the timeline of the team can be edited.
const WEB = 'http://127.0.0.1:4310';

interface Dates {
  id: string;
  start: string | null;
  due: string;
  parentId?: string;
}

/** One ticket of each kind whose dates a Gantt chart likes to move. */
const TICKETS: Dates[] = [
  { id: 'TL-WEEK', start: '2026-12-21', due: '2026-12-28' },
  { id: 'TL-LONG', start: '2026-05-01', due: '2026-12-11' },
  { id: 'TL-SAT', start: '2026-12-22', due: '2026-12-26' },
  { id: 'TL-SUN-START', start: '2026-12-20', due: '2026-12-25' },
  { id: 'TL-DAY', start: '2026-12-23', due: '2026-12-23' },
  { id: 'TL-DUE-ONLY', start: null, due: '2026-12-30' },
  { id: 'TL-LATE-START', start: '2026-12-22', due: '2026-12-15' },
  { id: 'TL-PARENT', start: '2026-12-14', due: '2026-12-18' },
  { id: 'TL-CHILD', start: '2026-12-21', due: '2026-12-31', parentId: 'TL-PARENT' },
];

const shown = (iso: string) => iso.split('-').reverse().join('/');

async function openTimeline(page: Page): Promise<{ id: string; body: Record<string, unknown> }[]> {
  // The chart opens near today, and the weekends of these tickets matter: keep the day they were written for.
  await page.clock.setFixedTime(new Date('2026-12-24T03:00:00Z'));
  const saved: { id: string; body: Record<string, unknown> }[] = [];
  let tickets: Record<string, unknown>[] = [];
  await page.route(/\/api\/bootstrap(\/tickets)?(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const base = body.tickets.find((t: { id: string }) => t.id === 'IMP-OPEN');
    if (base) {
      tickets = TICKETS.map((t) => ({
        ...base,
        id: t.id,
        title: t.id,
        parentId: t.parentId ?? null,
        actualStartOn: t.start,
        firstDueOn: t.due,
        dueOn: t.due,
      }));
      body.tickets = tickets;
    }
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/work-items/*/dates', async (route) => {
    const id = decodeURIComponent(route.request().url().split('/').at(-2)!);
    const body = route.request().postDataJSON();
    saved.push({ id, body });
    const ticket = { ...tickets.find((t) => t['id'] === id)! };
    if (body.startDate !== undefined) ticket['actualStartOn'] = body.startDate;
    if (body.dueDate !== undefined) ticket['dueOn'] = body.dueDate;
    await route.fulfill({ json: { ok: true, ticket } });
  });
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'watchara' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  await page.goto('/work/timeline');
  await page.waitForLoadState('networkidle');
  await expect(row(page, 'TL-WEEK')).toBeVisible();
  return saved;
}

const row = (page: Page, id: string) =>
  page.locator('.e-gantt .e-treegrid .e-row').filter({ has: page.getByRole('gridcell', { name: id, exact: false }) }).first();

/** Text of one row by column heading. */
async function cells(page: Page, id: string): Promise<{ start: string; due: string }> {
  return page.evaluate((wanted) => {
    const heads = [...document.querySelectorAll('.e-gantt .e-treegrid .e-headercell')]
      .filter((h) => !h.classList.contains('e-hide'))
      .map((h) => h.textContent?.trim() ?? '');
    const found = [...document.querySelectorAll('.e-gantt .e-treegrid .e-row')].find((r) =>
      [...r.querySelectorAll('td')].some((td) => td.textContent?.trim() === wanted),
    )!;
    const tds = [...found.querySelectorAll('td')].filter((td) => !td.classList.contains('e-hide'));
    const read = (name: string) => tds[heads.findIndex((h) => h.startsWith(name))]?.textContent?.trim() ?? '';
    return { start: read('เริ่ม'), due: read('กำหนดส่ง') };
  }, id);
}

test('timeline: the due date and the start date are the ones of the ticket', async ({ page }) => {
  await openTimeline(page);
  for (const t of TICKETS) {
    const got = await cells(page, t.id);
    expect.soft(got.due, `${t.id} due`).toBe(shown(t.due));
    if (t.start && t.start <= t.due) expect.soft(got.start, `${t.id} start`).toBe(shown(t.start));
  }
});

/** First and last day of the drawn bar, read from the chart itself. */
async function bar(page: Page, id: string): Promise<{ start: string; end: string }> {
  return page.evaluate((wanted) => {
    const chart = (document.querySelector('.e-gantt') as unknown as { ej2_instances: any[] }).ej2_instances[0];
    const props = chart.flatData.find((r: any) => r.taskData.TaskID === wanted).ganttProperties;
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { start: iso(props.startDate), end: iso(props.endDate) };
  }, id);
}

test('timeline: the bars end on the due date', async ({ page }) => {
  await openTimeline(page);
  for (const t of TICKETS) {
    const got = await bar(page, t.id);
    expect.soft(got.end, `${t.id} bar end`).toBe(t.due);
    expect.soft(got.start, `${t.id} bar start`).toBe(t.start && t.start <= t.due ? t.start : t.due);
  }
});

const COLUMN = 48;

/** Drags one bar by its end, its beginning or its middle, a number of days to the right. */
async function drag(page: Page, id: string, part: 'start' | 'middle' | 'end', days: number): Promise<void> {
  const target = page.locator('.e-gantt .e-taskbar-main-container').filter({ hasText: id }).first();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const y = box.y + 8;
  const x = part === 'end' ? box.x + box.width - 4 : part === 'start' ? box.x + 4 : box.x + box.width / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.move(x, y, { steps: 4 });
  await page.mouse.down();
  await page.mouse.move(x + (days * COLUMN) / 2, y, { steps: 8 });
  // The chart snaps to whole days: the beginning of a bar to the day it is in, the end to the end of that day.
  await page.mouse.move(x + days * COLUMN + (part === 'end' ? -3 : 3), y, { steps: 8 });
  await page.mouse.up();
}

test('timeline: the chart is not drawn again after it opened, which would drop a drag', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { drawnAgain: number };
    w.drawnAgain = 0;
    let known: unknown = null;
    const look = (): void => {
      const chart = (document.querySelector('.e-gantt') as unknown as { ej2_instances?: any[] } | null)?.ej2_instances?.[0];
      if (chart && chart !== known && document.querySelector('.e-gantt .e-taskbar-main-container')) {
        known = chart;
        const refresh = chart.refresh.bind(chart);
        chart.refresh = () => {
          w.drawnAgain++;
          refresh();
        };
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await openTimeline(page);
  await page.waitForTimeout(700);
  const drawnAgain = () => page.evaluate(() => (window as unknown as { drawnAgain: number }).drawnAgain);
  expect(await drawnAgain()).toBe(0);
  // A new width does need a new drawing.
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(drawnAgain).toBe(1);
});

test('timeline: dragging the end of a bar saves the due date only', async ({ page }) => {
  const saved = await openTimeline(page);
  await drag(page, 'TL-WEEK', 'end', 2);
  await expect.poll(() => saved).toEqual([{ id: 'TL-WEEK', body: { dueDate: '2026-12-30' } }]);
  await expect.poll(async () => (await cells(page, 'TL-WEEK')).due).toBe('30/12/2026');
});

test('timeline: dragging the beginning of a bar saves the start date only', async ({ page }) => {
  const saved = await openTimeline(page);
  await drag(page, 'TL-WEEK', 'start', 1);
  await expect.poll(() => saved).toEqual([{ id: 'TL-WEEK', body: { startDate: '2026-12-22' } }]);
  await expect.poll(() => bar(page, 'TL-WEEK')).toEqual({ start: '2026-12-22', end: '2026-12-28' });
});

test('timeline: moving a bar keeps its length, also over a weekend', async ({ page }) => {
  const saved = await openTimeline(page);
  await drag(page, 'TL-SAT', 'middle', 1);
  await expect.poll(() => saved).toEqual([{ id: 'TL-SAT', body: { startDate: '2026-12-23', dueDate: '2026-12-27' } }]);
});

test('timeline: moving a ticket without a start date does not give it one', async ({ page }) => {
  const saved = await openTimeline(page);
  await drag(page, 'TL-DUE-ONLY', 'middle', -1);
  await expect.poll(() => saved).toEqual([{ id: 'TL-DUE-ONLY', body: { dueDate: '2026-12-29' } }]);
  await expect.poll(async () => (await cells(page, 'TL-DUE-ONLY')).start).toBe('');
});

test('timeline: a move the server refuses puts the bar back', async ({ page }) => {
  await openTimeline(page);
  await page.unroute('**/api/work-items/*/dates');
  await page.route('**/api/work-items/*/dates', (route) => route.fulfill({ json: { ok: false, message: 'บันทึกไม่ได้' } }));
  await drag(page, 'TL-WEEK', 'end', 2);
  await expect(page.getByText('บันทึกไม่ได้').first()).toBeVisible();
  await expect.poll(() => bar(page, 'TL-WEEK')).toEqual({ start: '2026-12-21', end: '2026-12-28' });
});

test('timeline: by person, the tickets keep their dates and a person has no bar of their own', async ({ page }) => {
  await openTimeline(page);
  await page.getByText('มุมมองตามคน').first().click();
  const rows = () =>
    page.evaluate(() => {
      // Changing the view replaces the chart, so for a moment there is none.
      const chart = (document.querySelector('.e-gantt') as unknown as { ej2_instances?: any[] } | null)?.ej2_instances?.[0];
      return chart?.viewType === 'ResourceView'
        ? chart.flatData.map((r: any) => ({ ticket: r.taskData.TaskID as string, start: r.ganttProperties.startDate, children: r.hasChildRecords }))
        : [];
    });
  await expect.poll(async () => (await rows()).length).toBeGreaterThan(TICKETS.length);
  const idle = (await rows()).filter((r: any) => !r.children && !TICKETS.some((t) => t.id === r.ticket));
  expect(idle.length).toBeGreaterThan(0);
  for (const person of idle) expect.soft(person.start ?? null).toBeNull();
  for (const t of TICKETS) expect.soft((await bar(page, t.id)).end, `${t.id} bar end`).toBe(t.due);
});
