import { describe, expect, it } from 'vitest';
import { SHAKE } from '../../src/hands/gesture';
import { Predictor } from '../../src/hands/predict';

/** Repeatable noise with a normal distribution. */
const noise = (seed: number) => {
  let s = seed;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  return () => Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r());
};

/** How far a still hand seems to move, in radians of record: measured in tests/fixtures/looks-hand.json. */
const CAMERA = 0.005;

/** Scratches as the angle of the record in radians, and how much closer we must get than the newest picture. */
const SCRATCHES: Record<string, { move: (t: number) => number; better: number }> = {
  'slow baby scratch': { move: (t) => 0.55 * Math.sin(2 * Math.PI * 1.6 * t), better: 5 },
  'fast baby scratch': { move: (t) => 0.3 * Math.sin(2 * Math.PI * 3.3 * t), better: 3 },
  'push and snap back': {
    move: (t) => {
      const p = (t * 1.6667) % 1;
      return p < 0.62
        ? 0.7 * (0.5 - 0.5 * Math.cos((Math.PI * p) / 0.62))
        : 0.7 * (0.5 + 0.5 * Math.cos((Math.PI * (p - 0.62)) / 0.38));
    },
    better: 2.2,
  },
};

/** Average error between the hand and what we believe, 65 ms after a picture and until the next one. */
function errors(move: (t: number) => number, fps: number) {
  const shaky = noise(7);
  const predictor = new Predictor(SHAKE);
  let ours = 0;
  let plain = 0;
  let n = 0;
  for (let i = 0; i < fps * 8; i++) {
    const taken = i / fps;
    const seen = move(taken) + CAMERA * shaky();
    predictor.update(seen, taken);
    if (taken < 0.6) continue;
    for (let j = 0; j < 4; j++) {
      const now = taken + 0.065 + j / fps / 4;
      ours += (predictor.at(now).x - move(now)) ** 2;
      plain += (seen - move(now)) ** 2;
      n++;
    }
  }
  return { ours: Math.sqrt(ours / n), plain: Math.sqrt(plain / n) };
}

describe('the hand predictor', () => {
  it('hears a trembling hand as a still one', () => {
    const shaky = noise(3);
    const predictor = new Predictor(SHAKE);
    let worst = 0;
    let speed = 0;
    for (let i = 0; i < 300; i++) {
      predictor.update(1 + CAMERA * shaky(), i / 30);
      if (i < 30) continue;
      const { x, v } = predictor.at(i / 30 + 0.08);
      worst = Math.max(worst, Math.abs(x - 1));
      speed = Math.max(speed, Math.abs(v));
    }
    expect(worst).toBeLessThan(CAMERA * 3);
    expect((speed * 1.8) / (2 * Math.PI)).toBeLessThan(0.05); // as a speed of the record: too slow to hear
  });

  it.each(Object.entries(SCRATCHES))('is well ahead of the camera in a %s', (_, { move, better }) => {
    for (const fps of [30, 60]) {
      const { ours, plain } = errors(move, fps);
      expect(plain / ours).toBeGreaterThan(better);
    }
  });

  it('gives the speed and its change that belong to its guess', () => {
    const predictor = new Predictor(SHAKE);
    for (let i = 0; i < 12; i++) predictor.update(0.4 * Math.sin(i / 3), i / 30);
    const t = 11 / 30 + 0.05;
    const h = 1e-4;
    const { v, a } = predictor.at(t);
    expect(v).toBeCloseTo((predictor.at(t + h).x - predictor.at(t - h).x) / (2 * h), 3);
    expect(a).toBeCloseTo((predictor.at(t + h).v - predictor.at(t - h).v) / (2 * h), 2);
  });

  it('starts again after a long gap instead of guessing across it', () => {
    const predictor = new Predictor(SHAKE);
    predictor.update(0, 0);
    predictor.update(0.5, 0.03);
    predictor.update(3, 1.5);
    expect(predictor.at(1.55).x).toBeCloseTo(3, 5);
    expect(predictor.at(1.55).v).toBe(0);
  });
});
