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
      (l) => localStorage.setItem('mf.sign.settings.v1', JSON.stringify({ layout: l })),
      layout,
    );
    await page.reload();
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.locator('.status')).toHaveText(
      new RegExp(`^Tracking: pose \\+ hands \\+ face · ${layout}`),
      { timeout: 120_000 },
    );
    // Results keep arriving (CI has no GPU, so only check "not zero").
    await expect(page.locator('.stats')).toContainText(/Tracking\s*(?!0\.0 )\d+\.\d fps/, {
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: /Run the 5 tests/ })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

test('sign lab: the 5 tests run through to a results table (sped up)', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/sign.html');
  // Debug-only speed-up: every countdown and test lasts 5 % as long.
  await page.evaluate(() => localStorage.setItem('mf.sign.timeScale', '0.05'));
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
  expect((await download).suggestedFilename()).toMatch(/^sign-spike-.*\.json$/);
});
