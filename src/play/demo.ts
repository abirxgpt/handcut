import type { Layout } from '../view/layout';
import type { DrawnHand } from '../view/renderer';
/** A closing hand in eight steps: 21 joints each, from the middle of the palm, in hundredths of a hand. */
import poses from './hand.json';

const CYCLE = 11.4; // seconds: nineteen beats
const COME = 2.4;
const CLOSE = 3.3;
const LET_GO = 7.5;
const LEAVE = 8;

const smooth = (from: number, to: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
};
/** Three short scratches, then one long pull back, in turns of the record. */
const turnedAt = (t: number) => {
  const short = Math.sin(((t - 3.9) / 0.6) * 2 * Math.PI) * 0.055 * smooth(3.9, 4.05, t) * (1 - smooth(5.55, 5.7, t));
  return short - 0.2 * smooth(6, 6.9, t) + 0.05 * smooth(7, LET_GO + 0.1, t);
};

/** Where to paint the picture of the hand, in pixels of the page. */
export interface HandPicture {
  x: number;
  y: number;
  size: number;
  tilt: number;
  /** 0 open, 1 closed. */
  shut: number;
  /** 0 to 1: how much of it is there. */
  there: number;
}

export interface DemoMoment {
  picture: HandPicture | undefined;
  /** The same hand as the tracker would see it, for the glow. */
  hand: DrawnHand | undefined;
  held: boolean;
  /** Turns of the record since the hand took hold. */
  turned: number;
}

/** What the first page shows while it waits: a hand plays the record, which explains it without a word. */
export function demo(seconds: number, { x, y, outer, width, height }: Layout): DemoMoment {
  const t = seconds % CYCLE;
  const held = t > CLOSE + 0.1 && t < LET_GO;
  const turned = turnedAt(t);
  const there = smooth(COME, COME + 0.8, t) * (1 - smooth(LEAVE, LEAVE + 0.7, t));
  if (there <= 0) return { picture: undefined, hand: undefined, held, turned };
  const shut = smooth(CLOSE, CLOSE + 0.2, t) * (1 - smooth(LET_GO, LET_GO + 0.2, t));
  const size = Math.min(width, height) * 0.125;
  const clock = turnedAt(Math.min(Math.max(t, CLOSE), LET_GO)) * 2 * Math.PI - 0.12;
  const away = (1 - there) * size * 2.4;
  const reach = Math.min(outer * 0.66, width - x - size * 1.2);
  const px = x + Math.cos(clock) * reach + away;
  const py = y + Math.sin(clock) * reach + away * 0.8;
  const tilt = clock * 0.55 + 0.08;
  const pose = poses[Math.round(shut * (poses.length - 1))];
  const c = Math.cos(tilt) * size * 0.01;
  const s = Math.sin(tilt) * size * 0.01;
  const points = new Float32Array(42);
  for (let i = 0; i < 42; i += 2) {
    points[i] = px + pose[i] * c - pose[i + 1] * s;
    points[i + 1] = py + pose[i] * s + pose[i + 1] * c;
  }
  const hand = { points, size, hot: true, strength: there * (0.6 + 0.4 * shut) };
  return { picture: { x: px, y: py, size, tilt, shut, there }, hand, held, turned };
}
