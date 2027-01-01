// Copies the hand tracker's engine out of node_modules, so the site never calls another server.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';

const from = 'node_modules/@mediapipe/tasks-vision/wasm';
const to = 'public/mediapipe';
mkdirSync(to, { recursive: true });
for (const file of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) {
  const same = existsSync(`${to}/${file}`) && statSync(`${to}/${file}`).size === statSync(`${from}/${file}`).size;
  if (!same) copyFileSync(`${from}/${file}`, `${to}/${file}`);
}
for (const file of ['hand_landmarker.task', 'selfie_segmenter.tflite'])
  if (!existsSync(`public/models/${file}`)) throw new Error(`public/models/${file} is missing`);
