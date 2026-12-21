import { expect, test } from '@playwright/test';

// Chrome's fake camera shows a test pattern (no person): enough to prove the camera
// screen, front copy and teach session wiring work (the session pauses without a body).
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});

test('camera: front copy panel, teach session starts and pauses without a body', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-game-ready', 'true');
  const box = (await page.locator('#game canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * ((360 + 110) / 720));
  await page.getByRole('button', { name: 'Start camera' }).click();
  const teach = page.getByRole('button', { name: /Teach your moves/ });
  await expect(teach).toBeVisible({ timeout: 90_000 });
  await teach.click();
  await page.getByRole('button', { name: 'Start' }).click();
  // The fake camera has no person: after the intro the session waits for you.
  await expect(page.locator('.mf-cue')).toContainText('Paused', { timeout: 10_000 });
  await page.locator('.mf-cue').getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.mf-cue')).toBeHidden();
  expect(errors).toEqual([]);
});
