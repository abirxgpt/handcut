// One place that knows how to start a browser for the tests: no graphics card, and a film instead of a webcam.
import { chromium } from '@playwright/test';

/** Edge is already on every Windows computer; elsewhere Playwright brings its own browser. */
export const channel = (process.env.CHANNEL ?? (process.platform === 'win32' ? 'msedge' : '')) || undefined;

export const flags = (film) => [
  `--use-angle=${process.env.ANGLE ?? (process.platform === 'win32' ? 'd3d11-warp' : 'swiftshader')}`,
  '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-audio-output', // a pretend sound card, so nobody has to listen to the tests
  ...(film
    ? [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-video-capture=${film}`,
      ]
    : []),
];

export const open = (film) => chromium.launch({ channel, args: flags(film) });
