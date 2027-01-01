// Draws the app icons and the picture shown when someone shares the link: node scripts/pictures.mjs
// Needs the built site, so run `npm run build` first. Writes into public/.
import { readFileSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { open } from '../tests/browser.mjs';

const out = (name) => new URL(`../public/${name}`, import.meta.url);
const site = process.env.SITE ?? 'http://127.0.0.1:4173/';
const running = await fetch(site).then(
  (r) => r.ok,
  () => false,
);
const server = running ? undefined : await preview({ preview: { port: 4173, host: '127.0.0.1' }, logLevel: 'error' });
const browser = await open();
try {
  // phones cut their own shape out of an icon, so these go to the edge, with the record well inside
  const svg = readFileSync(out('icon.svg'), 'utf8').replace('rx="15"', '');
  for (const [name, size] of [
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['apple-touch-icon.png', 180],
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>body{margin:0;background:#0b0b0d;display:grid;place-items:center;height:100vh}svg{width:88%}</style>${svg}`,
    );
    writeFileSync(out(name), await page.screenshot());
    await page.close();
  }

  // the first page, with the hand on the record
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
  await page.goto(site);
  await page.waitForFunction(() => document.documentElement.dataset.ready !== undefined);
  await page
    .addStyleTag({
      content: `#obi .obi-actions, #obi .obi-note { display: none } #obi { width: 420px; padding: 44px 40px }
      h1 { font-size: 112px; margin-top: 58px } .obi-lead { font-size: 30px } .tracks { display: none }`,
    })
    .catch(() => undefined); // the site's own rules may refuse it; then the page simply looks as it does
  await page.evaluate(() => {
    const app = window.handcut;
    app.plain = false;
    app.renderer.ratio = 2;
    app.pace = () => undefined;
    app.reveal = 1;
    app.revealing = false;
    app.centre(0, true);
    // just before the hand on the first page closes
    app.waited = 2.45;
    app.idleTurns = 21.13;
  });
  await page.waitForTimeout(700);
  writeFileSync(out('og.jpg'), await page.screenshot({ type: 'jpeg', quality: 84, scale: 'css' }));
} finally {
  await browser.close();
  await server?.close();
}
