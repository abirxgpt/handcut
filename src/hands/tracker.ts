import type { TrackerFiles, TrackerReply, TrackerRequest } from './tracker.worker';

export interface Look {
  /** Seconds on the page's clock when the picture was taken. */
  taken: number;
  /** Every hand as 21 points: x, y from 0 to 1 as the camera sees it, and x, y, z in metres. */
  hands: { points: Float32Array; solid: Float32Array }[];
}

export interface PersonMask {
  mask: Uint8Array;
  width: number;
  height: number;
}

interface FrameInfo {
  captureTime?: number;
  expectedDisplayTime: number;
}

/** Why the camera could not start, in words a player can act on. */
export class CameraProblem extends Error {}

const explain = (error: unknown) => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'The camera is blocked. Allow it in the address bar, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera found on this device.';
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it, then try again.';
  return 'The camera did not start. You can still play with the mouse or a finger.';
};

/** Everything the tracker needs, unpacked: about this many bytes. Only used for showing progress. */
const WEIGHT = 21_900_000;

const at = (path: string) => new URL(path, document.baseURI).href;

/** Fetches the tracker's files and says how far along it is, from 0 to 1. */
async function download(progress: (done: number) => void): Promise<TrackerFiles> {
  let got = 0;
  const get = async (path: string) => {
    const response = await fetch(at(path));
    if (!response.ok || !response.body) throw new Error(`${path}: ${response.status}`);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(parts, { type: response.headers.get('content-type') ?? '' });
      parts.push(value);
      got += value.length;
      progress(Math.min(1, got / WEIGHT));
    }
  };
  const [wasm, hands, person, check] = await Promise.all([
    get('mediapipe/vision_wasm_module_internal.wasm'),
    get('models/hand_landmarker.task'),
    get('models/selfie_segmenter.tflite'),
    get('models/check.webp'),
  ]);
  return {
    loader: at('mediapipe/vision_wasm_module_internal.js'),
    wasm: new Blob([wasm], { type: 'application/wasm' }),
    hands: await hands.arrayBuffer(),
    person: await person.arrayBuffer(),
    check,
  };
}

/**
 * Camera and hand tracker. The tracker runs in its own thread so the record never stutters, and it always gets the
 * newest picture: if it is still busy, a picture is skipped rather than queued, because late is worse than never.
 */
export class Tracker {
  readonly video = document.createElement('video');
  /** Smoothed milliseconds: how long the tracker looks at a picture, and the time between two camera pictures. */
  took = 0;
  interval = 1000 / 30;
  skipped = 0;
  /** Whether it runs on the graphics card or on the processor: whichever turned out faster here. */
  gpu = false;
  /** How much of the tracker has arrived, 0 to 1. */
  progress = 0;

  private stream: MediaStream | undefined;
  private worker: Worker | undefined;
  private files: Promise<TrackerFiles> | undefined;
  private ready: Promise<void> | undefined;
  private busy = false;
  private count = 0;
  private lastTaken = 0;
  private running = false;

  constructor(
    private readonly onLook: (look: Look) => void,
    private readonly onPicture: () => void,
    private readonly onPerson: (mask: PersonMask) => void,
    private readonly onLost: () => void,
  ) {
    this.video.muted = true;
    this.video.playsInline = true;
  }

  /** Starts fetching the tracker. Safe to call early and often. */
  prepare() {
    this.files ??= download((done) => {
      this.progress = done;
    });
    this.files.catch(() => {
      this.files = undefined; // so that a second try can succeed
    });
    return this.files;
  }

  /** Starts the camera and the tracker side by side. Resolves when the first picture can be looked at. */
  async open(gpu: boolean) {
    const ready = this.wake(gpu);
    ready.catch(() => undefined); // a camera that says no is the better news to report
    await this.look();
    await ready;
    if (this.running) return;
    this.running = true;
    this.listen();
  }

  private wake(gpu: boolean) {
    this.ready ??= this.start(gpu);
    this.ready.catch(() => {
      this.ready = undefined;
    });
    return this.ready;
  }

  private async start(gpu: boolean) {
    let files: TrackerFiles;
    try {
      files = await this.prepare();
    } catch (error) {
      console.error('hand tracker', error);
      throw new CameraProblem('The hand tracker did not load. Check your connection and try again.');
    }
    const worker = new Worker(new URL('./tracker.worker.ts', import.meta.url), { type: 'module' });
    this.worker?.terminate();
    this.worker = worker;
    await new Promise<void>((resolve, reject) => {
      const fail = (reason: unknown) => {
        console.error('hand tracker', reason);
        reject(new CameraProblem('The hand tracker does not run in this browser. You can still play with the mouse.'));
      };
      worker.onerror = (e) => fail(e.message);
      worker.onmessage = ({ data }: MessageEvent<TrackerReply>) => {
        if (data.type === 'ready') {
          this.gpu = data.gpu;
          this.took = data.took;
          resolve();
        } else if (data.type === 'failed') fail(data.reason);
        else if (data.type === 'person') this.onPerson(data);
        else {
          this.busy = false;
          this.took += (data.took - this.took) * 0.1;
          const { points, solid } = data;
          const hands = Array.from({ length: points.length / 42 }, (_, i) => ({
            points: points.subarray(i * 42, (i + 1) * 42),
            solid: solid.subarray(i * 63, (i + 1) * 63),
          }));
          this.onLook({ taken: data.taken, hands });
        }
      };
      this.send({ type: 'start', files, gpu });
    });
  }

  private async look() {
    if (this.stream?.active) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 60 }, // also keeps the exposure short, and a hand that is not smeared is easier to follow
        },
      });
      this.stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.close();
        this.onLost();
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (error) {
      this.close();
      throw new CameraProblem(explain(error));
    }
  }

  close() {
    this.running = false;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = undefined;
    this.video.srcObject = null;
  }

  private send(request: TrackerRequest, transfer: Transferable[] = []) {
    this.worker?.postMessage(request, transfer);
  }

  private listen() {
    if (!this.running) return;
    const next = (_now: number, info: FrameInfo) => {
      if (!this.running) return;
      this.listen();
      // captureTime is when the light fell on the sensor; browsers without it get a typical delay
      const taken = (info.captureTime ?? performance.now() - 28) / 1000;
      if (this.lastTaken) this.interval += (Math.min(200, (taken - this.lastTaken) * 1000) - this.interval) * 0.05;
      this.lastTaken = taken;
      this.onPicture();
      if (this.busy) {
        this.skipped++;
        return;
      }
      this.busy = true;
      const person = this.count++ % 3 === 0;
      const give = (picture: ImageBitmap | VideoFrame) =>
        this.send({ type: 'picture', picture, taken, person }, [picture]);
      if ('VideoFrame' in window) {
        try {
          give(new VideoFrame(this.video));
          return;
        } catch {
          // some browsers cannot wrap a camera in a VideoFrame; fall through
        }
      }
      createImageBitmap(this.video).then(give, () => {
        this.busy = false;
      });
    };
    if ('requestVideoFrameCallback' in this.video)
      this.video.requestVideoFrameCallback(next as VideoFrameRequestCallback);
    else {
      const video = this.video as HTMLVideoElement;
      let shown = -1;
      const poll = () => {
        if (!this.running) return;
        if (video.currentTime !== shown) {
          shown = video.currentTime;
          next(performance.now(), { expectedDisplayTime: performance.now() });
        } else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    }
  }
}
