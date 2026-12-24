import { expect, test } from '@playwright/test';

const WEB = 'http://127.0.0.1:4310';

test('charts: the mouse wheel scrolls the page instead of zooming the chart', async ({ page }) => {
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'watchara' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  await page.goto('/people/itsara');
  await page.waitForLoadState('networkidle');

  // A chart that can be zoomed at all (by dragging over it).
  const zoomable = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('ejs-chart')].find(
          (el) => (el as any).ej2_instances?.[0]?.zoomSettings?.enableSelectionZooming,
        )?.id ?? '',
    );
  await expect.poll(zoomable).not.toBe('');
  const chart = page.locator(`[id="${await zoomable()}"]`);
  await expect(chart.locator('svg').first()).toBeVisible();
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before);
  const zoom = await chart.evaluate((el) => (el as any).ej2_instances[0].primaryXAxis.zoomFactor);
  expect(zoom).toBe(1);
});

test('charts: a donut survives new data that comes before its first drawing', async ({ page }) => {
  const res = await page.request.post('/api/auth/dev', { data: { personId: 'watchara' }, headers: { Origin: WEB } });
  expect(res.ok()).toBeTruthy();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 300)));
  // The first drawing starts in whichever short timer ends first: Syncfusion's own after the view is ready, or the
  // donut's centre label (40 ms) or resize (150 ms). Make them late, so the closed tickets always arrive before it.
  await page.addInitScript(() => {
    Error.stackTraceLimit = 40;
    const native = window.setTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      const draws = ms === 40 || ms === 150 || (!ms && new Error().stack?.includes('ngAfterViewInit'));
      return native(fn, draws ? 2000 : ms, ...args);
    }) as typeof window.setTimeout;
  });
  const donut = page.locator('ejs-accumulationchart').first();
  await page.route('**/api/cockpit/closed-tickets*', async (route) => {
    const response = await route.fetch();
    await donut.waitFor({ state: 'attached' });
    await route.fulfill({ response });
  });
  await page.goto('/team');
  await expect(donut.locator('path[id*="_Series_0_Point_"]').first()).toBeVisible();
  expect(errors.filter((e) => e.includes('TypeError'))).toEqual([]);
});
