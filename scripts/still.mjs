// Takes the picture at the top of the README: the test player at the record, seen by the real hand tracker.
// node scripts/still.mjs [seconds into the film]      Needs `npm run build` first. Writes docs/hands.jpg.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, preview } from 'vite';
import { open } from '../tests/browser.mjs';

const time = Number(process.argv[2] ?? 5.45);
const looks = JSON.parse(readFileSync(new URL('../tests/fixtures/looks-hand.json', import.meta.url), 'utf8'));
const here = (port) => ({ port, host: '127.0.0.1' });
const site = await fetch('http://127.0.0.1:4173/').then(
  () => undefined,
  () => preview({ preview: here(4173), logLevel: 'error' }),
);
const studio = await createServer({ server: here(5199), logLevel: 'error' });
await studio.listen();
const browser = await open();
try {
  const player = await browser.newPage();
  await player.goto('http://127.0.0.1:5199/tests/player/index.html?size=2');
  await player.waitForFunction(() => document.documentElement.dataset.ready !== undefined, undefined, {
    timeout: 30000,
  });
  const picture = await player.evaluate(
    (t) => window.show(t, { steps: 1, noise: false }).toDataURL('image/png').split(',')[1],
    time,
  );
  await player.close();

  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto('http://127.0.0.1:4173/');
  await page.waitForFunction(() => document.documentElement.dataset.ready !== undefined);
  await page.evaluate(
    async ([png, seen]) => {
      const app = window.handcut;
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const camera = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      app.plain = false;
      app.renderer.ratio = 1;
      app.pace = () => undefined;
      app.mode = document.body.dataset.mode = 'hands';
      app.centre(0, true);
      app.reveal = 1;
      app.revealing = false;
      // everything the tracker saw up to this moment, so that the hands have the roles they would have
      const now = performance.now() / 1000;
      for (const [i, hands] of seen.entries())
        app.look({
          taken: now + (i - seen.length) / 30,
          hands: hands.map((h) => ({
            points: Float32Array.from(h.points, (v) => v / 1e4),
            solid: Float32Array.from(h.solid, (v) => v / 1e4),
          })),
        });
      // the middle of the record shows slightly older pictures, so all the remembered ones have to be this one
      for (let i = 0; i < 64; i++) app.renderer.picture(camera, 4 / 3, performance.now() / 1000, 0.01);
      for (const id of ['top', 'controls']) document.getElementById(id).hidden = true;
    },
    [picture, looks.slice(0, Math.round(time * 30))],
  );
  await page.waitForTimeout(900);
  mkdirSync(new URL('../docs/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../docs/hands.jpg', import.meta.url), await page.screenshot({ type: 'jpeg', quality: 86 }));
} finally {
  await browser.close();
  await studio.close();
  await site?.close();
}
