import { test as base, expect, type Page } from '@playwright/test';
import type { App } from '../../src/app';

declare global {
  interface Window {
    handcut: App;
  }
}

/** A page with Handcut on it. The test fails if the page reports any error along the way. */
export const test = base.extend<{ app: Page }>({
  app: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => {
      // the tracker announces its processor mode as an error, which it is not
      if (m.type() === 'error' && !m.text().startsWith('INFO:')) problems.push(m.text());
    });
    if (process.env.SLOW) {
      // SLOW=6 plays a computer that is six times slower than this one
      const devtools = await page.context().newCDPSession(page);
      await devtools.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) });
    }
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-ready', '');
    await use(page);
    expect(problems).toEqual([]);
  },
});
export { expect };

export const deck = (page: Page) => page.evaluate(() => window.handcut.engine.now());

/** Waits until the deck does what the test expects of it. */
export const until = (page: Page, what: (d: Awaited<ReturnType<typeof deck>>) => boolean) =>
  expect.poll(async () => what(await deck(page)), { intervals: [50] }).toBe(true);

/** Starts with the mouse and waits for the record to be at speed. */
export async function start(page: Page) {
  await page.getByRole('button', { name: 'Use the mouse' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'mouse');
  await until(page, (d) => d.rate > 0.98);
  await page.getByRole('button', { name: 'Skip' }).click();
}

/** The middle of the record on the page. */
export const centre = (page: Page) =>
  page.evaluate(() => {
    const { x, y, outer } = (window.handcut as unknown as { layout: { x: number; y: number; outer: number } }).layout;
    return { x, y, outer };
  });
