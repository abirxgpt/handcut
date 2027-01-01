import { Core } from './core';

/** What the page tells the deck. */
export type DeckMessage =
  | { type: 'load'; channels: Float32Array[]; sampleRate: number; loop: boolean; at?: number }
  | { type: 'hold'; on: boolean }
  | { type: 'move'; offset: number; speed: number; bend: number }
  | { type: 'power'; on: boolean }
  | { type: 'cut'; open: boolean }
  | { type: 'filter'; x: number }
  | { type: 'seek'; pos: number };

/** What the deck tells the page, about 90 times a second. */
export interface DeckState {
  time: number;
  pos: number;
  rate: number;
  platter: number;
  gate: number;
  peak: number;
}

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const EVERY = 4; // blocks between two reports

registerProcessor(
  'deck',
  class extends AudioWorkletProcessor {
    private readonly core = new Core(sampleRate);
    private count = 0;
    private loudest = 0;

    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<DeckMessage>) => {
        const { core } = this;
        if (data.type === 'load') core.load(data.channels, data.sampleRate, data.loop, data.at);
        else if (data.type === 'hold') core.hold(data.on);
        else if (data.type === 'move') core.move(data.offset, data.speed, data.bend);
        else if (data.type === 'power') core.power = data.on;
        else if (data.type === 'cut') core.cut(data.open);
        else if (data.type === 'filter') core.filter(data.x);
        else core.seek(data.pos);
      };
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
      const [left, right] = outputs[0];
      if (!left) return true;
      const { core } = this;
      core.render(left, right ?? new Float32Array(left.length));
      this.loudest = Math.max(this.loudest, core.peak);
      if (++this.count % EVERY === 0) {
        const { pos, rate, platter, gate } = core;
        this.port.postMessage({ time: currentTime, pos, rate, platter, gate, peak: this.loudest } satisfies DeckState);
        this.loudest = 0;
      }
      return true;
    }
  },
);
