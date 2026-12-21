import { expect, test } from '@playwright/test';

// Chrome's fake camera shows a test pattern (no person), which is enough to prove the
// camera → worker → MediaPipe pipeline loads and runs. Models download from Google's CDN.
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});

for (const mode of ['worker', 'main'] as const) {
  test(`tracking lab runs pose + hand tracking (${mode})`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('worker', (w) =>
      w.on('console', (m) => {
        if (m.type() === 'error') errors.push(`worker: ${m.text()}`);
      }),
    );

    await page.goto('/lab.html');
    await page.evaluate(
      (m) =>
        localStorage.setItem(
          'mf.lab.settings.v1',
          JSON.stringify({ mode: m, model: 'lite', hands: 'always' }),
        ),
      mode,
    );
    await page.reload();
    await page.getByRole('button', { name: 'Start camera' }).click();

    await expect(page.locator('.status')).toHaveText(/^Tracking: lite model/, {
      timeout: 90_000,
    });
    // Tracking results keep arriving.
    await expect(page.locator('.stats')).toContainText(/Tracking\s*[1-9]\d*\.\d fps/, {
      timeout: 15_000,
    });
    expect(errors).toEqual([]);
  });
}
