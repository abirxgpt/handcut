// Films the test player: node tests/player/make.mjs [hand|pinch|slow|check|closing]
// He holds the record with a closed hand or with two fingers. A browser can be told to use the film as its webcam.
// 'slow' is a short film for computers without a graphics card: open, close, pull back, open.
// 'check' takes the one sharp picture that the app tries its hand tracker on: public/models/check.webp.
// 'closing' takes the pictures of the hand that plays on the first page: public/hand.webp and src/play/hand.json.
import { writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { open } from '../browser.mjs';
import { FILM } from './story.js';

const grip = process.argv[2] ?? 'hand';
const pages = 2; // drawn side by side, one stretch of the film each
const server = await createServer({ server: { port: 5199, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await open();
const newPlayer = async () => {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:5199/tests/player/index.html');
  await page.waitForFunction(() => document.documentElement.dataset.ready !== undefined, undefined, { timeout: 30000 });
  return page;
};
try {
  if (grip === 'check') {
    const page = await newPlayer();
    const picture = await page.evaluate(() => {
      const small = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
      small.getContext('2d').drawImage(window.show(5.2, { steps: 1, noise: false }), 0, 0, 320, 240);
      return small.toDataURL('image/webp', 0.8).split(',')[1];
    });
    writeFileSync(new URL('../../public/models/check.webp', import.meta.url), Buffer.from(picture, 'base64'));
  } else if (grip === 'closing') {
    const page = await newPlayer();
    const { picture, poses } = await page.evaluate(() => window.closing());
    writeFileSync(new URL('../../public/hand.webp', import.meta.url), Buffer.from(picture, 'base64'));
    writeFileSync(
      new URL('../../src/play/hand.json', import.meta.url),
      `[\n  ${poses.map((p) => JSON.stringify(p)).join(',\n  ')}\n]\n`,
    );
  } else if (grip === 'slow') await slow();
  else await film();
} finally {
  await browser.close();
  await server.close();
}

async function slow() {
  const stay = (time, n) => Array(n).fill(time);
  const go = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
  const times = [
    ...stay(1.05, 45),
    ...go(1.18, 1.4, 16),
    ...stay(2, 45),
    ...go(9.5, 10.2, 45),
    ...stay(10.25, 30),
    ...go(10.33, 10.56, 16),
    ...stay(10.6, 30),
  ];
  const page = await newPlayer();
  const pictures = await page.evaluate((all) => {
    const kept = new Map(); // the same moment is only drawn once
    return all.map((time) => {
      if (!kept.has(time)) {
        window.show(time, { steps: 1, noise: false });
        kept.set(time, document.querySelector('canvas').toDataURL('image/jpeg', 0.85).split(',')[1]);
      }
      return kept.get(time);
    });
  }, times);
  writeFileSync(
    new URL('film-slow.mjpeg', import.meta.url),
    Buffer.concat(pictures.map((p) => Buffer.from(p, 'base64'))),
  );
  console.log(`${pictures.length} pictures`);
}

async function film() {
  const count = FILM.length * FILM.fps;
  const pictures = await Promise.all(
    Array.from({ length: pages }, async (_, k) => {
      const page = await newPlayer();
      const [from, to] = [Math.floor((count * k) / pages), Math.floor((count * (k + 1)) / pages)];
      const some = [];
      for (let i = from; i < to; i += 20)
        some.push(
          ...(await page.evaluate(
            ([a, b, fps, grip]) => Array.from({ length: b - a }, (_, j) => window.picture((a + j) / fps, a + j, grip)),
            [i, Math.min(to, i + 20), FILM.fps, grip],
          )),
        );
      return some;
    }),
  );
  const film = Buffer.concat(pictures.flat().map((p) => Buffer.from(p, 'base64')));
  writeFileSync(new URL(`film-${grip}.mjpeg`, import.meta.url), film);
  console.log(`${pictures.flat().length} pictures, ${(film.length / 1e6).toFixed(1)} MB`);
}
