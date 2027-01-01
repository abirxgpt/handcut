import { expect, test, until } from './app';

/** The webcam is a film of someone who opens a hand, closes it, pulls back and opens it again, over and over. */
test('a closed hand in front of the camera holds the record, pulls it back and lets it go', async ({ app }) => {
  test.setTimeout(120_000);
  await app.getByRole('button', { name: 'Use my hands' }).click();
  await expect(app.locator('body')).toHaveAttribute('data-mode', 'hands', { timeout: 60_000 });
  await expect(app.locator('#coach li[aria-current]')).toContainText('Close it', { timeout: 30_000 });

  const held = () => app.evaluate(() => window.handcut.gestures.held);
  await expect.poll(held, { timeout: 30_000, intervals: [30] }).toBe(true);
  // from now on, keep the furthest point of the pull
  const pulled = app.evaluate(
    () =>
      new Promise<number>((done) => {
        let least = 0;
        const look = () => {
          const { gestures } = window.handcut;
          least = Math.min(least, gestures.grip(performance.now() / 1000).offset);
          if (gestures.held) requestAnimationFrame(look);
          else done(least);
        };
        look();
      }),
  );
  await until(app, (d) => Math.abs(d.rate) < 0.1);
  const offset = await pulled; // 50 degrees are a quarter of a second of record
  expect(offset).toBeLessThan(-0.17);
  expect(offset).toBeGreaterThan(-0.33);
  await until(app, (d) => d.rate > 0.98);
});
