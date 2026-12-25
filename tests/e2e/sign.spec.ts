import { expect, test } from '@playwright/test';

// Chrome's fake camera shows a test pattern (no person): enough to prove that the hand,
// face and body trackers load and run together in both worker layouts.
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});

for (const layout of ['parallel', 'shared'] as const) {
  test(`sign lab runs pose + hands + face (${layout})`, async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('worker', (w) =>
      w.on('console', (m) => {
        // MediaPipe logs routine INFO lines (e.g. "Created TensorFlow Lite XNNPACK delegate") as errors.
        if (m.type() === 'error' && !m.text().startsWith('INFO:'))
          errors.push(`worker: ${m.text()}`);
      }),
    );

    await page.goto('/sign.html');
    await page.evaluate(
      (l) => localStorage.setItem('mf.sign.settings.v2', JSON.stringify({ layout: l })),
      layout,
    );
    await page.reload();
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.locator('.status')).toHaveText(
      new RegExp(`^Tracking: pose \\+ hands \\+ face · ${layout}`),
      { timeout: 120_000 },
    );
    // Results arrive. CI has no GPU and tracks at well under 1 fps, so don't check speed.
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { mfSign: { latest(): unknown } }).mfSign.latest() !== null,
          ),
        {
          timeout: 60_000,
        },
      )
      .toBe(true);
    await expect(page.getByRole('button', { name: /Run the 5 tests/ })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

test('sign lab: the 5 tests run through to a results table (sped up)', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/sign.html');
  // Debug-only speed-up: every countdown and test lasts 5 % as long.
  await page.evaluate(() => {
    localStorage.setItem('mf.sign.timeScale', '0.05');
    localStorage.setItem('mf.sign.settings.v2', JSON.stringify({ record: true }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Start camera' }).click();
  const run = page.getByRole('button', { name: /Run the 5 tests/ });
  await expect(run).toBeEnabled({ timeout: 120_000 });
  await run.click();
  await expect(page.locator('.test-banner')).toContainText('Test 1 of 5');
  // The fake camera has no person, so no raised hands are seen and the gate can't pass.
  await expect(page.getByText('Gate 2 not passed yet')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.sign-table')).toContainText('Hands tracked: Natural signing');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^sign-spike-.*\.json$/);
  const { readFile } = await import('node:fs/promises');
  const report = JSON.parse(await readFile(await file.path(), 'utf8')) as {
    version: number;
    frames?: unknown[];
  };
  expect(report.version).toBe(2);
  // Saved points are included (how many depends on machine speed: CI has no GPU).
  expect(Array.isArray(report.frames)).toBe(true);
});

test('sign lab: the speed test tries every setup and offers the best (sped up)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/sign.html');
  // 0.2: each setup measures for 1.6 s (CI has no GPU and runs slowly).
  await page.evaluate(() => localStorage.setItem('mf.sign.timeScale', '0.2'));
  await page.reload();
  await page.getByRole('button', { name: 'Start camera' }).click();
  const speed = page.getByRole('button', { name: /Speed test/ });
  await expect(speed).toBeEnabled({ timeout: 120_000 });
  await speed.click();
  await expect(page.locator('.test-banner')).toContainText('Speed test 1 of 6');
  const table = page.locator('.panel', { hasText: 'Copy speed results' }).locator('.sign-table');
  await expect(table.getByRole('button', { name: 'Use' })).toHaveCount(6, { timeout: 200_000 });
  // On CI (no GPU) a setup may see no frames at all, so nothing can be starred.
  if (!process.env['CI']) await expect(table).toContainText('★');
  await expect(page.locator('.status')).toHaveText(/^Tracking: /, { timeout: 60_000 });
  expect(errors).toEqual([]);
});
