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
