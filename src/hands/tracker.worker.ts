import { HandLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';

/** Page to tracker. Every picture is answered exactly once, so the page knows when the tracker is free. */
export type TrackerRequest =
  | { type: 'start'; files: TrackerFiles; gpu: boolean }
  | { type: 'picture'; picture: ImageBitmap | VideoFrame; taken: number; person: boolean };

export interface TrackerFiles {
  loader: string;
  wasm: Blob;
  hands: ArrayBuffer;
  person: ArrayBuffer;
  /** A picture with a hand in it, to try the tracker on. */
  check: Blob;
}

export type TrackerReply =
  | { type: 'ready'; gpu: boolean; took: number }
  | { type: 'failed'; reason: string }
  /**
   * Points are x, y from 0 to 1 in the camera's own picture, 42 numbers a hand. `solid` is the same hand in metres, 63
   * numbers.
   */
  | { type: 'hands'; taken: number; points: Float32Array; solid: Float32Array; took: number }
  | { type: 'person'; mask: Uint8Array; width: number; height: number };

interface Eyes {
  hands: HandLandmarker;
  person: ImageSegmenter | undefined;
  /** Milliseconds for one picture. */
  took: number;
}

const QUICK = 30; // milliseconds: nothing to gain from trying the other way
const HOPELESS = 2500;

const post = (reply: TrackerReply, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(reply, transfer);

let eyes: Eyes | undefined;
let clock = 0;

/** Starts the tracker on the graphics card or on the processor, and times it on a picture that has a hand in it. */
async function wake(files: TrackerFiles, wasm: string, gpu: boolean): Promise<Eyes> {
  const fileset = { wasmLoaderPath: files.loader, wasmBinaryPath: wasm };
  const model = (buffer: ArrayBuffer) => ({
    baseOptions: { modelAssetBuffer: new Uint8Array(buffer), delegate: gpu ? ('GPU' as const) : ('CPU' as const) },
    runningMode: 'VIDEO' as const,
  });
  const hands = await HandLandmarker.createFromOptions(fileset, {
    ...model(files.hands),
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.4,
  });
  const person = await ImageSegmenter.createFromOptions(fileset, {
    ...model(files.person),
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  }).catch(() => undefined); // only makes the portrait prettier, so the show goes on without it
  const picture = await createImageBitmap(files.check);
  let took = Number.POSITIVE_INFINITY;
  let found = 0;
  // the first look is slow, because everything is still being set up; the later ones are honest
  for (let i = 0; i < 4; i++) {
    const began = performance.now();
    found = hands.detectForVideo(picture, ++clock).landmarks.length;
    const ms = performance.now() - began;
    if (i || ms > HOPELESS) took = Math.min(took, ms);
    if (ms > HOPELESS) break;
  }
  person?.segmentForVideo(picture, ++clock, () => undefined);
  picture.close();
  if (!found) {
    hands.close();
    person?.close();
    throw new Error(`it cannot see on the ${gpu ? 'graphics card' : 'processor'}`);
  }
  return { hands, person, took };
}

/** The graphics card is usually faster, but not on every computer, and sometimes it does not work at all. */
async function start({ files, gpu }: Extract<TrackerRequest, { type: 'start' }>) {
  const wasm = URL.createObjectURL(files.wasm);
  try {
    const card = gpu ? await wake(files, wasm, true).catch((e) => void console.warn('hand tracker:', e)) : undefined;
    if (card && card.took < QUICK) {
      eyes = card;
      return true;
    }
    const plain = await wake(files, wasm, false).catch((e) => {
      if (!card) throw e;
    });
    const [best, other] = card && (!plain || card.took <= plain.took) ? [card, plain] : [plain, card];
    other?.hands.close();
    other?.person?.close();
    eyes = best as Eyes;
    return best === card;
  } finally {
    URL.revokeObjectURL(wasm);
  }
}

function look({ picture, taken, person }: Extract<TrackerRequest, { type: 'picture' }>) {
  const began = performance.now();
  clock = Math.max(clock + 1, Math.round(taken * 1000)); // the tracker insists on growing timestamps
  const points: number[] = [];
  const solid: number[] = [];
  try {
    const found = eyes?.hands.detectForVideo(picture, clock);
    for (const hand of found?.landmarks ?? []) for (const { x, y } of hand) points.push(x, y);
    for (const hand of found?.worldLandmarks ?? []) for (const { x, y, z } of hand) solid.push(x, y, z);
  } catch (error) {
    console.warn('hand tracking skipped a picture', error);
  }
  const reply = { points: new Float32Array(points), solid: new Float32Array(solid) };
  post({ type: 'hands', taken, ...reply, took: performance.now() - began }, [reply.points.buffer, reply.solid.buffer]);
  // the hands are already on their way to the speakers; the portrait can wait
  if (person && eyes?.person) {
    try {
      eyes.person.segmentForVideo(picture, clock, ({ confidenceMasks }) => {
        const found = confidenceMasks?.[0];
        if (!found) return;
        const mask = Uint8Array.from(found.getAsFloat32Array(), (v) => v * 255);
        post({ type: 'person', mask, width: found.width, height: found.height }, [mask.buffer]);
      });
    } catch (error) {
      console.warn('portrait mask skipped a picture', error);
      eyes.person = undefined;
    }
  }
  picture.close();
}

self.onmessage = ({ data }: MessageEvent<TrackerRequest>) => {
  if (data.type === 'picture') look(data);
  else
    start(data).then(
      (gpu) => post({ type: 'ready', gpu, took: eyes?.took ?? 0 }),
      (error) => post({ type: 'failed', reason: String(error) }),
    );
};
