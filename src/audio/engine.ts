import { TURN } from './core';
import type { DeckMessage, DeckState } from './deck.worklet';
import deckUrl from './deck.worklet.ts?worker&url';

export const RATE = 48000; // every sound is made at this rate, so loops are never resampled and never gap

export interface Sound {
  channels: Float32Array[];
  sampleRate: number;
}

/** Decodes without needing a click first, so the sounds are ready before the player is. */
export async function decode(data: ArrayBuffer): Promise<Sound> {
  const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  return { channels, sampleRate: buffer.sampleRate };
}

/** The sound side of the page: a deck on the audio thread, a beat next to it, and one volume for both. */
export class Engine {
  private ctx: AudioContext | undefined;
  private deck: AudioWorkletNode | undefined;
  private master: GainNode | undefined;
  private beatGain: GainNode | undefined;
  private tap: MediaStreamAudioDestinationNode | undefined;
  private beatOn = false;
  private state: DeckState = { time: 0, pos: 0, rate: 0, platter: 0, gate: 1, peak: 0 };
  private heard = 0;
  private waiting: DeckMessage[] = [];
  private level = 0.9;

  get running() {
    return this.ctx?.state === 'running';
  }

  /** Must be called from a click or a key press: browsers do not let pages make noise uninvited. */
  async start() {
    if (this.ctx) {
      await this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
    this.ctx = ctx;
    const resumed = ctx.resume();
    await ctx.audioWorklet.addModule(deckUrl);
    const deck = new AudioWorkletNode(ctx, 'deck', { numberOfInputs: 0, outputChannelCount: [2] });
    deck.port.onmessage = ({ data }: MessageEvent<DeckState>) => {
      this.state = data;
      this.heard = performance.now();
    };
    deck.onprocessorerror = () => console.error('the deck stopped unexpectedly');
    const master = new GainNode(ctx, { gain: this.level });
    const beat = new GainNode(ctx, { gain: 0 });
    const safety = new WaveShaperNode(ctx, { curve: roundedCurve() });
    deck.connect(master);
    beat.connect(master);
    master.connect(safety).connect(ctx.destination);
    this.tap = ctx.createMediaStreamDestination();
    safety.connect(this.tap);
    this.deck = deck;
    this.master = master;
    this.beatGain = beat;
    for (const message of this.waiting.splice(0)) this.send(message);
    await resumed;
  }

  async suspend() {
    await this.ctx?.suspend();
  }

  private send(message: DeckMessage) {
    if (this.deck) this.deck.port.postMessage(message);
    else if (message.type === 'load' || message.type === 'power') {
      this.waiting = this.waiting.filter((m) => m.type !== message.type);
      this.waiting.push(message);
    }
  }

  load({ channels, sampleRate }: Sound, loop: boolean, at = 0) {
    this.send({ type: 'load', channels, sampleRate, loop, at });
  }

  power(on: boolean) {
    this.send({ type: 'power', on });
  }

  hold(on: boolean) {
    this.send({ type: 'hold', on });
  }

  move(offset: number, speed: number, bend: number) {
    this.send({ type: 'move', offset, speed, bend });
  }

  cut(open: boolean) {
    this.send({ type: 'cut', open });
  }

  filter(x: number) {
    this.send({ type: 'filter', x });
  }

  seek(pos: number) {
    this.send({ type: 'seek', pos });
  }

  set volume(v: number) {
    this.level = v;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Loads the beat and lets it run silently, so switching it on never waits. */
  addBeat({ channels, sampleRate }: Sound) {
    const { ctx, beatGain } = this;
    if (!ctx || !beatGain) return;
    const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate });
    for (const [i, c] of channels.entries()) buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i);
    const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    source.connect(beatGain);
    source.start();
    this.beat = this.beatOn;
  }

  get beat() {
    return this.beatOn;
  }

  set beat(on: boolean) {
    this.beatOn = on;
    if (this.ctx && this.beatGain) this.beatGain.gain.setTargetAtTime(on ? 0.62 : 0, this.ctx.currentTime, 0.04);
  }

  /** The deck right now: its last report, carried on to this moment. */
  now() {
    const { state } = this;
    const age = Math.min(0.06, (performance.now() - this.heard) / 1000);
    return { ...state, pos: state.pos + state.rate * age, turns: (state.pos + state.rate * age) / TURN };
  }

  /** Seconds between telling the deck something and hearing it. */
  get delay() {
    const { ctx } = this;
    return ctx ? (ctx.baseLatency || 0.005) + (ctx.outputLatency || 0.01) : 0;
  }

  /** What is being heard, for recording a clip. */
  get stream() {
    return this.tap?.stream;
  }
}

/** Straight up to 0.8, then bending towards 1: loud moments get warmer instead of breaking. */
function roundedCurve() {
  const n = 2049;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = a < 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
  }
  return curve;
}
