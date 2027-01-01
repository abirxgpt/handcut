import { defineConfig } from '@playwright/test';
import { channel, flags } from './tests/browser.mjs';

const film = `${import.meta.dirname}/tests/player/film-slow.mjpeg`;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 2, // everything is drawn by the processor here
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: process.env.SITE ?? 'http://127.0.0.1:4173', // SITE=https://… tests the real site
    channel,
    viewport: { width: 900, height: 560 },
    trace: process.env.CI ? 'on-first-retry' : 'off', // filming a page that the processor draws is very slow
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'mouse', testIgnore: 'hands.spec.ts', use: { launchOptions: { args: flags() } } },
    { name: 'hands', testMatch: 'hands.spec.ts', use: { launchOptions: { args: flags(film) } } },
  ],
});
