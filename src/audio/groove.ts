import { TURN } from './core';

/**
 * The sound as a picture of its groove: one row per turn. Each spot holds the slow part of the wave (128 = middle),
 * which pushes the line from side to side, and how busy the high notes are, which makes the line rougher.
 */
export interface Groove {
  data: Uint8Array;
  width: number;
  rows: number;
  loop: boolean;
}

const WIDTH = 1800; // one spot per millisecond

export function pressGroove(channels: Float32Array[], sampleRate: number, loop: boolean): Groove {
  const left = channels[0];
  const right = channels[1] ?? left;
  const perSpot = (TURN * sampleRate) / WIDTH;
  const rows = Math.min(2048, Math.max(1, Math.ceil(left.length / (TURN * sampleRate) - 1e-6)));
  const data = new Uint8Array(WIDTH * rows * 2);
  const low = new Float32Array(WIDTH * rows);
  const high = new Float32Array(WIDTH * rows);
  const k = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
  let a = 0;
  let b = 0;
  let loudest = 1e-4;
  let busiest = 1e-4;
  for (let spot = 0; spot < low.length; spot++) {
    const from = Math.round(spot * perSpot);
    const to = Math.min(left.length, Math.round((spot + 1) * perSpot));
    let sum = 0;
    let rough = 0;
    for (let i = from; i < to; i++) {
      const x = (left[i] + right[i]) * 0.5;
      a += (x - a) * k;
      b += (a - b) * k;
      sum += b;
      rough += Math.abs(x - b);
    }
    const n = Math.max(1, to - from);
    low[spot] = sum / n;
    high[spot] = rough / n;
    loudest = Math.max(loudest, Math.abs(low[spot]));
    busiest = Math.max(busiest, high[spot]);
  }
  for (let spot = 0; spot < low.length; spot++) {
    const v = low[spot] / loudest;
    // quiet passages still deserve a visible wiggle
    data[spot * 2] = Math.round(127.5 + 127.5 * Math.sign(v) * Math.abs(v) ** 0.7);
    data[spot * 2 + 1] = Math.round(255 * Math.min(1, high[spot] / busiest) ** 0.6);
  }
  return { data, width: WIDTH, rows, loop };
}
