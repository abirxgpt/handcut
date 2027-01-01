import { describe, expect, it } from 'vitest';
import { Core, TURN } from '../../src/audio/core';

const SR = 48000;
const tone = (hz: number, seconds: number, rate = SR) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

/** Runs the deck for a while; `each` is called before every block with the time in seconds. */
function play(core: Core, seconds: number, each?: (t: number) => void) {
  const blocks = Math.ceil((seconds * SR) / 128);
  const out = new Float32Array(blocks * 128);
  const other = new Float32Array(128);
  const pos = new Float64Array(blocks);
  for (let i = 0; i < blocks; i++) {
    each?.((i * 128) / SR);
    core.render(out.subarray(i * 128, i * 128 + 128), other);
    pos[i] = core.pos;
  }
  return { out, pos };
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const db = (x: number) => 20 * Math.log10(Math.max(1e-9, x));
/** Level of one frequency, in the same units as the tone's peak. */
const level = (x: Float32Array, hz: number) => {
  let c = 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
    c += x[i] * w * Math.cos((2 * Math.PI * hz * i) / SR);
    s += x[i] * w * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (4 * Math.hypot(c, s)) / x.length;
};
const deck = (record: Float32Array, loop = false, rate = SR) => {
  const core = new Core(SR);
  core.load([record], rate, loop);
  core.power = true;
  return core;
};

describe('the deck', () => {
  it('plays at the right pitch and level, also from a 44.1 kHz file', () => {
    for (const rate of [48000, 44100]) {
      const core = deck(tone(1000, 4, rate), false, rate);
      play(core, 1.2);
      const { out } = play(core, 0.5);
      expect(level(out, 1000)).toBeCloseTo(0.5, 2);
      expect(core.rate).toBeCloseTo(1, 2);
    }
  });

  it('stops dead under a hand, and stays where it was put', () => {
    const core = deck(tone(300, 6));
    play(core, 1);
    core.hold(true);
    const from = core.pos;
    play(core, 0.03);
    expect(Math.abs(core.rate)).toBeLessThan(0.05);
    play(core, 1);
    expect(Math.abs(core.pos - from)).toBeLessThan(0.006);
    expect(rms(play(core, 0.1).out)).toBeLessThan(0.002);
  });

  it.each([
    [60, 0.006],
    [30, 0.012],
  ])('follows a scratching hand, from camera news at %i a second', (fps, limit) => {
    const core = deck(tone(300, 8));
    play(core, 1.5);
    core.hold(true);
    const from = core.pos;
    const hand = (t: number) => 0.14 * Math.sin(2 * Math.PI * 2.5 * t);
    let news = -1;
    let worst = 0;
    play(core, 2, (t) => {
      if (t - news >= 1 / fps) {
        news = t;
        const h = 0.001;
        core.move(hand(t), (hand(t + h) - hand(t - h)) / (2 * h), (hand(t + h) - 2 * hand(t) + hand(t - h)) / h ** 2);
      }
      if (t > 0.3) worst = Math.max(worst, Math.abs(core.pos - from - hand(t)));
    });
    expect(worst).toBeLessThan(limit);
  });

  it('comes back to speed quickly when let go', () => {
    const core = deck(tone(300, 6));
    play(core, 1);
    core.hold(true);
    play(core, 0.3);
    core.hold(false);
    play(core, 0.3);
    expect(core.rate).toBeGreaterThan(0.95);
  });

  it('plays backwards when pulled back', () => {
    const rising = Float32Array.from(
      { length: SR * 4 },
      (_, i) => 0.5 * Math.sin(2 * Math.PI * (200 + (100 * i) / SR) * (i / SR)),
    );
    const core = deck(rising);
    play(core, 2);
    core.hold(true);
    play(core, 0.1);
    const before = core.pos;
    let t0 = 0;
    play(core, 0.4, (t) => {
      t0 = t;
      core.move(-t, -1);
    });
    expect(core.pos).toBeLessThan(before - t0 + 0.03);
    expect(core.rate).toBeCloseTo(-1, 1);
  });

  it('does not screech: a note too high for the speed is removed, not folded back', () => {
    const core = deck(tone(9000, 40));
    play(core, 1);
    core.hold(true);
    let t0 = 0;
    play(core, 0.3, (t) => {
      t0 = t;
      core.move(4 * t, 4);
    });
    const { out } = play(core, 0.4, (t) => core.move(4 * (t0 + t), 4));
    // 9 kHz at 4x would be 36 kHz; plain interpolation would return it as a loud 12 kHz
    expect(db(level(out, 12000))).toBeLessThan(-60);
  });

  it('keeps the fader free of clicks', () => {
    const core = deck(tone(60, 6));
    play(core, 1);
    let on = true;
    let last = 0;
    const { out } = play(core, 1, (t) => {
      if (t - last > 0.06) {
        last = t;
        on = !on;
        core.cut(on);
      }
    });
    let jump = 0;
    for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
    expect(jump).toBeLessThan(0.03);
  });

  it('loops a battle record without a seam', () => {
    const turn = tone(1000, TURN); // a whole number of waves per turn
    const core = deck(turn, true);
    play(core, 1);
    const { out } = play(core, TURN * 2.2);
    expect(level(out, 1000)).toBeCloseTo(0.5, 1);
    let jump = 0;
    for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
    expect(jump).toBeLessThan(0.11);
  });

  it('survives rough treatment: never too loud, never broken', () => {
    const noise = Float32Array.from({ length: SR * 3 }, (_, i) => Math.sin(i * i * 0.37) * 1.4);
    const core = deck(noise, true);
    let seed = 1;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const { out } = play(core, 4, () => {
      const r = random();
      if (r < 0.05) core.hold(true);
      else if (r < 0.08) core.hold(false);
      else if (r < 0.5) core.move(random() * 2 - 1, random() * 40 - 20);
      if (r > 0.9) core.cut(random() > 0.4);
      if (r > 0.8 && r < 0.85) core.filter(random() * 2 - 1);
      if (r > 0.99) core.load([noise], SR, true);
    });
    expect(out.every(Number.isFinite)).toBe(true);
    expect(Math.max(...out.map(Math.abs).filter((_, i) => i % 7 === 0))).toBeLessThanOrEqual(0.98);
  });
});
