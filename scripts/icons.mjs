// Draws the app icons from public/icon.svg: node scripts/icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { open } from '../tests/browser.mjs';

const out = (name) => new URL(`../public/${name}`, import.meta.url);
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
} finally {
  await browser.close();
}
