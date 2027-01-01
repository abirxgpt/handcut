import { readFileSync } from 'node:fs';
import { Core, TURN } from '../../src/audio/core';
import { Gestures } from '../../src/hands/gesture';
import { layOut, toPage } from '../../src/view/layout';
// @ts-expect-error plain JavaScript, shared with the page that draws the film
import * as story from '../player/story.js';

export const { HOLD, STILL, CUTS, FILM } = story as {
  HOLD: [number, number];
  STILL: [number, number];
  CUTS: [number, number][];
  FILM: { length: number; fps: number };
};
/** Where the hand really was, in seconds of record. */
export const truth = story.offset as (t: number) => number;

interface RecordedHand {
  points: number[];
  solid: number[];
}

export interface Sample {
  t: number;
  held: boolean;
  cut: boolean;
  /** Seconds of record, as heard at `t`. */
  pos: number;
  rate: number;
}

/**
 * Plays what the real tracker saw in the film through the gestures and the deck, with the delays of a real computer:
 * `late` seconds from light to tracked hand, `out` seconds from the deck to the ear.
 */
export function replay(grip: 'hand' | 'pinch', { late = 0.045, out = 0.02, tune = (_: Gestures) => {} } = {}) {
  const looks: RecordedHand[][] = JSON.parse(
    readFileSync(new URL(`../fixtures/looks-${grip}.json`, import.meta.url), 'utf8'),
  );
  const layout = layOut(1280, 720);
  const gestures = new Gestures({ x: layout.x, y: layout.y, radius: layout.outer, height: layout.height });
  tune(gestures);
  const core = new Core(48000);
  core.load([new Float32Array(TURN * 48000)], 48000, true);
  core.power = true;
  const block = [new Float32Array(128), new Float32Array(128)] as const;
  const samples: Sample[] = [];
  const changes: { t: number; what: 'hold' | 'let go' | 'cut' | 'open' }[] = [];
  let held = false;
  let cut = false;
  let next = 0;
  let frame = 0;
  const steer = (t: number) => {
    const g = gestures.grip(t + out);
    if (g.on !== held) {
      held = g.on;
      core.hold(held);
      changes.push({ t, what: held ? 'hold' : 'let go' });
    }
    if (held) core.move(g.offset, g.speed, g.bend);
    if (gestures.cut !== cut) {
      cut = gestures.cut;
      core.cut(!cut);
      changes.push({ t, what: cut ? 'cut' : 'open' });
    }
  };
  for (let n = 0; ; n++) {
    const t = (n * 128) / 48000;
    if (t > FILM.length) break;
    while (next < looks.length && next / FILM.fps + late <= t) {
      const seen = looks[next].map(({ points, solid }) => {
        const page = new Float32Array(42);
        for (let i = 0; i < 21; i++)
          page.set(toPage(layout, 4 / 3, points[i * 2] / 1e4, points[i * 2 + 1] / 1e4), i * 2);
        return { points: page, solid: Float32Array.from(solid, (v) => v / 1e4) };
      });
      gestures.update(seen, next / FILM.fps);
      next++;
      steer(t);
    }
    if (t >= frame / 60) {
      frame++;
      steer(t);
    }
    core.render(...block);
    samples.push({ t: t + out, held, cut, pos: core.pos, rate: core.rate });
  }
  return { samples, changes };
}

/** How closely the record followed the hand: its delay in seconds, and the error left in degrees once that is allowed for. */
export function follow(samples: Sample[], from: number, to: number) {
  const some = samples.filter((s) => s.t >= from && s.t <= to);
  let best = { delay: 0, error: Number.POSITIVE_INFINITY, gain: 1 };
  for (let delay = -0.05; delay <= 0.15; delay += 0.001) {
    // the middle of a hand turns a little less or more than its fingertips, so the scale is fitted too
    const x = some.map((s) => truth(s.t - delay));
    const mx = x.reduce((a, b) => a + b, 0) / x.length;
    const my = some.reduce((a, s) => a + s.pos, 0) / some.length;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    some.forEach((s, i) => {
      xx += (x[i] - mx) ** 2;
      xy += (x[i] - mx) * (s.pos - my);
      yy += (s.pos - my) ** 2;
    });
    const gain = xy / xx;
    const error = (Math.sqrt(Math.max(0, yy - gain * xy) / some.length) / TURN) * 360;
    if (error < best.error) best = { delay, error, gain };
  }
  return best;
}
