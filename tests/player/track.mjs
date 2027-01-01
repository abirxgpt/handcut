// Shows the film to the real hand tracker, picture by picture, and keeps what it saw: node tests/player/track.mjs [hand|pinch]
// Writes tests/fixtures/looks-hand.json. The unit tests replay it, so they judge real tracking without needing a browser.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { open } from '../browser.mjs';
import { FILM } from './story.js';

const grip = process.argv[2] ?? 'hand';
const server = await createServer({ server: { port: 5198, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await open();
const film = readFileSync(new URL(`film-${grip}.mjpeg`, import.meta.url));
const pictures = [];
for (let from = 0; from >= 0 && from < film.length; ) {
  const next = film.indexOf(Buffer.from([0xff, 0xd8, 0xff]), from + 3);
  pictures.push(film.subarray(from, next < 0 ? undefined : next).toString('base64'));
  from = next;
}
const count = pictures.length;
const parts = 2; // trackers side by side, one stretch of the film each
const lead = 12; // pictures shown before a stretch begins, so that the tracker is already following the hand
try {
  const began = Date.now();
  const looks = await Promise.all(
    Array.from({ length: parts }, async (_, k) => {
      const page = await browser.newPage();
      page.on('pageerror', (e) => console.error(e.message));
      await page.goto('http://127.0.0.1:5198/package.json'); // any page of ours will do
      await page.evaluate(prepare);
      const [from, to] = [(count * k) / parts, (count * (k + 1)) / parts];
      const some = [];
      for (let i = Math.max(0, from - lead); i < to; i++) {
        const look = await page.evaluate(([time, jpeg]) => window.look(time, jpeg), [i / FILM.fps, pictures[i]]);
        if (i >= from) some.push(look);
      }
      return some;
    }),
  ).then((all) => all.flat());
  mkdirSync(new URL('../fixtures/', import.meta.url), { recursive: true });
  writeFileSync(
    new URL(`../fixtures/looks-${grip}.json`, import.meta.url),
    `[\n${looks.map((l) => JSON.stringify(l)).join(',\n')}\n]\n`,
  );
  const seen = (n) => looks.filter((l) => l.length >= n).length;
  console.log(
    `${looks.length} pictures, a hand in ${seen(1)}, two in ${seen(2)}, ${((Date.now() - began) / 1000).toFixed(0)} s`,
  );
} finally {
  await browser.close();
  await server.close();
}

/** Runs in the page: starts the app's own tracker and adds `look`, which answers with every hand in a picture. */
async function prepare() {
  const worker = new Worker('/src/hands/tracker.worker.ts', { type: 'module' });
  const answer = (type) =>
    new Promise((resolve, reject) => {
      const listen = ({ data }) => {
        if (data.type === 'failed') reject(new Error(data.reason));
        if (data.type !== type) return;
        worker.removeEventListener('message', listen);
        resolve(data);
      };
      worker.addEventListener('message', listen);
    });
  const get = async (path) => (await fetch(path)).blob();
  const [wasm, hands, person, check] = await Promise.all(
    [
      '/mediapipe/vision_wasm_module_internal.wasm',
      '/models/hand_landmarker.task',
      '/models/selfie_segmenter.tflite',
      '/models/check.webp',
    ].map(get),
  );
  const files = {
    loader: new URL('/mediapipe/vision_wasm_module_internal.js', location.origin).href,
    wasm: new Blob([wasm], { type: 'application/wasm' }),
    hands: await hands.arrayBuffer(),
    person: await person.arrayBuffer(),
    check,
  };
  worker.postMessage({ type: 'start', files, gpu: false });
  await answer('ready');
  window.look = async (time, jpeg) => {
    const bytes = Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const reply = answer('hands');
    worker.postMessage({ type: 'picture', picture, taken: time + 1, person: false }, [picture]);
    const { points, solid } = await reply;
    const whole = (list) => Array.from(list, (v) => Math.round(v * 10000)); // tenths of a millimetre, or of a thousandth
    return Array.from({ length: points.length / 42 }, (_, h) => ({
      points: whole(points.subarray(h * 42, h * 42 + 42)),
      solid: whole(solid.subarray(h * 63, h * 63 + 63)),
    }));
  };
}
