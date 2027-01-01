import { read } from './sinc';

/** One turn of a 33⅓ rpm record, in seconds. */
export const TURN = 1.8;

const FASTEST = 12;
const HAND = 0.004; // seconds: how firmly a hand holds the record
const PULL = 42; // per second: how quickly the record closes a gap to the hand
const SLIP = 0.075; // seconds: the slipmat bringing the record back to speed
const MOTOR_ON = 0.16;
const MOTOR_OFF = 0.5;
const STALE = 0.09; // seconds a hand movement is carried on without news from the camera
const BEND = 0.045; // and for how long its change of speed is trusted
const LOCK = 0.002; // like a quartz-locked motor: close enough becomes exact, so the pitch is true
const FADER = 0.0015; // seconds: fast enough to chop, slow enough not to click

const ease = (sampleRate: number, seconds: number) => 1 - Math.exp(-1 / (sampleRate * seconds));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Leaves normal levels alone and rounds off anything louder. */
const soften = (x: number) => {
  const a = Math.abs(x);
  return a < 0.7 ? x : Math.sign(x) * (0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28));
};
/** The same dust for the same spot on the record, every time it comes round. */
const dust = (cell: number) => {
  const s = Math.sin(cell * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * A turntable as plain arithmetic, so it runs on the audio thread and in tests alike. Positions are seconds on the
 * record, `rate` is its speed (1 = playing normally, 0 = held still, negative = pulled back).
 */
export class Core {
  pos = 0;
  rate = 0;
  platter = 0;
  gate = 1;
  peak = 0;
  held = false;
  power = false;

  private record: Float32Array[] = [];
  private old: Float32Array[] = [];
  private swap = 1;
  private sourceRate = 48000;
  private length = 0;
  private loop = false;

  private anchor = 0;
  private hand = 0;
  private handSpeed = 0;
  private handBend = 0;
  private handAge = 0;

  private gateWant = 1;
  private tone = 0;
  private toneWant = 0;
  private readonly low = [0, 0];
  private readonly band = [0, 0];

  private cell = 0;
  private tick = 0;
  private tickA = 0;
  private tickB = 0;

  private readonly quick: number;
  private readonly slip: number;
  private readonly motorOn: number;
  private readonly motorOff: number;
  private readonly fader: number;
  private readonly smooth: number;

  constructor(private readonly sampleRate: number) {
    this.quick = ease(sampleRate, HAND);
    this.slip = ease(sampleRate, SLIP);
    this.motorOn = ease(sampleRate, MOTOR_ON);
    this.motorOff = ease(sampleRate, MOTOR_OFF);
    this.fader = 1 / (sampleRate * FADER);
    this.smooth = ease(sampleRate, 0.012);
  }

  /** Puts a record on. `loop` is for battle records, where every turn holds the same sound. */
  load(channels: Float32Array[], sourceRate: number, loop: boolean, at = 0) {
    this.old = loop && this.loop && this.sourceRate === sourceRate ? this.record : [];
    this.swap = this.old.length ? 0 : 1;
    this.record = channels;
    this.sourceRate = sourceRate;
    this.length = channels[0].length / sourceRate;
    this.loop = loop;
    if (!this.old.length) this.pos = at;
    this.anchor = this.pos;
  }

  get duration() {
    return this.length;
  }

  hold(on: boolean) {
    if (on && !this.held) {
      this.anchor = this.pos + this.rate * HAND; // where it comes to rest, so it is not tugged back
      this.hand = this.handSpeed = this.handBend = this.handAge = 0;
    }
    this.held = on;
  }

  /** Where the hand is now, in seconds of record since it took hold, its speed, and how the speed is changing. */
  move(offset: number, speed: number, bend = 0) {
    this.hand = offset;
    this.handSpeed = clamp(speed, -FASTEST, FASTEST);
    this.handBend = clamp(bend, -200, 200);
    this.handAge = 0;
  }

  cut(open: boolean) {
    this.gateWant = open ? 1 : 0;
  }

  /** -1 keeps only the lows, 0 leaves the sound alone, 1 keeps only the highs. */
  filter(x: number) {
    this.toneWant = clamp(x, -1, 1);
  }

  seek(pos: number) {
    this.pos = pos;
    this.anchor = pos;
    this.hand = 0;
  }

  render(left: Float32Array, right: Float32Array) {
    const n = left.length;
    const { record, sampleRate, sourceRate, length, loop } = this;
    if (!record.length) {
      left.fill(0);
      right.fill(0);
      return;
    }
    const a = record[0];
    const b = record[1] ?? a;
    const dt = 1 / sampleRate;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      /* the motor turns the platter, and the platter drags the record round unless a hand is on it */
      const want = this.power ? 1 : 0;
      this.platter += (want - this.platter) * (this.power ? this.motorOn : this.motorOff);
      if (Math.abs(want - this.platter) < LOCK) this.platter = want;
      if (this.held) {
        this.handAge += dt;
        const t = Math.min(this.handAge, STALE);
        const u = Math.min(t, BEND);
        const speed = this.handAge < STALE ? this.handSpeed + this.handBend * (u + HAND) : 0; // + HAND: aim ahead of our own lag
        const at = this.anchor + this.hand + this.handSpeed * t + this.handBend * u * (t - u / 2);
        this.rate += (clamp(speed + (at - this.pos) * PULL, -FASTEST, FASTEST) - this.rate) * this.quick;
      } else {
        this.rate += (this.platter - this.rate) * this.slip;
        if (Math.abs(this.platter - this.rate) < LOCK) this.rate = this.platter;
      }
      this.pos += this.rate * dt;
      if (!loop && (this.pos < 0 || this.pos > length)) {
        this.pos = clamp(this.pos, 0, length);
        if (!this.held) this.rate = 0;
      }

      /* the needle */
      const speed = Math.abs(this.rate);
      const step = (this.rate * sourceRate) / sampleRate;
      const x = (loop ? this.pos - Math.floor(this.pos / length) * length : this.pos) * sourceRate;
      let l = 0;
      let r = 0;
      if (speed > 1e-4) {
        l = read(a, x, step, loop);
        r = b === a ? l : read(b, x, step, loop);
        if (this.swap < 1) {
          this.swap = Math.min(1, this.swap + dt / 0.008);
          const o = this.old[0];
          const p = this.old[1] ?? o;
          const k = this.swap;
          l = l * k + read(o, x, step, loop) * (1 - k);
          r = r * k + read(p, x, step, loop) * (1 - k);
          if (k === 1) this.old = [];
        }
      }
      // a cartridge feels movement, so a slow record is a quiet one
      const drive = Math.min(1.15, (speed * 1.09) / (speed + 0.09));
      l *= drive;
      r *= drive;

      /* dust */
      const cell = Math.floor(this.pos * 220);
      if (cell !== this.cell) {
        this.cell = cell;
        const d = dust(cell);
        if (d > 0.985) this.tick = (d - 0.9925) * 9 * Math.min(1, speed);
      }
      const spark = this.tick - 1.62 * -this.tickA - 0.78 * this.tickB;
      this.tickB = this.tickA;
      this.tickA = clamp(spark, -1, 1);
      this.tick = 0;
      l += this.tickA * 0.05;
      r += this.tickA * 0.05;

      /* the filter: a state-variable filter that stays stable while its knob is thrown around */
      this.tone += (this.toneWant - this.tone) * this.smooth;
      const t = Math.abs(this.tone);
      if (t > 0.01) {
        const hz = this.tone < 0 ? 18000 * (110 / 18000) ** t : 20 * (5200 / 20) ** t;
        const g = Math.tan((Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate);
        const k = 0.95;
        const h = 1 / (1 + g * (g + k));
        const wet = Math.min(1, (t - 0.01) * 12);
        for (let c = 0; c < 2; c++) {
          const v0 = c ? r : l;
          const v3 = v0 - this.low[c];
          const v1 = h * (this.band[c] + g * v3);
          const v2 = this.low[c] + g * v1;
          this.band[c] = 2 * v1 - this.band[c];
          this.low[c] = 2 * v2 - this.low[c];
          const out = v0 + ((this.tone < 0 ? v2 : v0 - k * v1 - v2) - v0) * wet;
          if (c) r = out;
          else l = out;
        }
      } else this.low[0] = this.low[1] = this.band[0] = this.band[1] = 0;

      /* the fader */
      this.gate += clamp(this.gateWant - this.gate, -this.fader, this.fader);
      left[i] = soften(l * this.gate);
      right[i] = soften(r * this.gate);
      const level = Math.abs(left[i]);
      if (level > peak) peak = level;
    }
    this.peak = peak;
  }
}
