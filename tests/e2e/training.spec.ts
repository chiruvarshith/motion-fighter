import { expect, test, type Page } from '@playwright/test';

interface DebugWindow {
  mfDebug?: {
    training: () => { fighter: { x: number; action: unknown }; dummy: { x: number; hp: number } };
  };
}

const training = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as DebugWindow).mfDebug?.training();
    return s ? { fx: s.fighter.x, dx: s.dummy.x, hp: s.dummy.hp } : null;
  });

test('keyboard: walk to the dummy, punch and kick it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-game-ready', 'true');
  await page
    .getByText('Start training')
    .waitFor({ state: 'hidden' })
    .catch(() => undefined);

  // Click "Start training" on the canvas (Phaser text, so click by position).
  const box = (await page.locator('#game canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * ((360 + 110) / 720));
  await page.getByRole('button', { name: 'Use keyboard only' }).click();

  const start = await training(page);
  expect(start).not.toBeNull();

  // Wait for outcomes, not fixed times: CI has no GPU, so frames (and the sim) run slower.
  await page.keyboard.down('KeyD');
  await expect
    .poll(async () => (await training(page))!.fx, { timeout: 30_000 })
    .toBeGreaterThan(start!.fx + 1);
  await page.keyboard.up('KeyD');

  for (const key of ['KeyK', 'KeyJ', 'KeyU']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(450);
  }
  await expect.poll(async () => (await training(page))!.hp, { timeout: 30_000 }).toBeLessThan(100);
  expect(errors).toEqual([]);
});
