import { beforeEach, describe, expect, it } from 'vitest';
import { TURN } from '../../src/audio/core';
import { Gestures, readPose } from '../../src/hands/gesture';
import { makeHand } from './hand';

const stage = { x: 600, y: 400, radius: 350, height: 800 };
/** A place on the record at a clock angle in degrees, 0 = three o'clock, growing clockwise. */
const on = (degrees: number, r = 220) => ({
  x: stage.x + r * Math.cos((degrees * Math.PI) / 180),
  y: stage.y + r * Math.sin((degrees * Math.PI) / 180),
});
const FPS = 30;
const closed = { curl: 1 };

describe('reading a hand', () => {
  it('tells an open hand, a closed one and a pinch apart, at any size and tilt', () => {
    for (const size of [50, 140])
      for (const tilt of [-0.8, 0, 0.8]) {
        const open = readPose(makeHand({ size, tilt }));
        const shut = readPose(makeHand({ size, tilt, curl: 1 }));
        const pinch = readPose(makeHand({ size, tilt, pinch: 1 }));
        expect(open.curl).toBeLessThan(0.3);
        expect(open.pinch).toBeGreaterThan(0.55);
        expect(shut.curl).toBeGreaterThan(0.7);
        expect(pinch.curl).toBeLessThan(0.3);
        expect(pinch.pinch).toBeLessThan(0.3);
      }
  });

  it('does not take fingers that point at the camera for a closed hand', () => {
    const { points } = makeHand({ curl: 1 }); // short in the picture …
    const solid = new Float32Array(63); // … but stretched out in depth
    for (const knuckle of [5, 9, 13, 17])
      for (let j = 0; j < 4; j++)
        solid.set([(knuckle - 9) * 0.005, -0.03 - 0.01 * j, -0.085 - 0.028 * j], (knuckle + j) * 3);
    expect(readPose({ points, solid }).curl).toBeLessThan(0.3);
  });
});

describe('playing', () => {
  let g: Gestures;
  let t: number;
  type Hand = Parameters<typeof makeHand>[0];
  const show = (...hands: Hand[]) => {
    t += 1 / FPS;
    g.update(hands.map(makeHand), t);
  };
  const often = (times: number, ...hands: Hand[]) => {
    for (let i = 0; i < times; i++) show(...hands);
  };
  /** Closes an open hand on the record and lets it settle. */
  const grab = (at: Hand) => {
    often(2, at);
    often(6, { ...at, ...closed });
  };
  beforeEach(() => {
    g = new Gestures(stage);
    t = 0;
  });

  it('takes hold when a hand closes and lets go when it opens, within two pictures', () => {
    often(3, on(20));
    expect(g.held).toBe(false);
    often(2, { ...on(20), ...closed });
    expect(g.held).toBe(true);
    often(2, on(20));
    expect(g.held).toBe(false);
  });

  it('does not take fingers that are still closing for a scratch', () => {
    often(2, on(0));
    for (const curl of [0.7, 0.8, 0.9, 1, 1, 1]) show({ ...on(0), curl }); // the middle of the fingers moves here …
    expect(g.held).toBe(true);
    expect(Math.abs(g.grip(t).offset)).toBeLessThan(0.01); // … and the record does not
  });

  it('ignores a hand that was closed all along, like one under a chin', () => {
    often(30, { ...on(20), ...closed });
    expect(g.held).toBe(false);
  });

  it('turns the record exactly as far as the hand, clockwise is forwards', () => {
    grab(on(0));
    for (let d = 0; d <= 90; d += 2) show({ ...on(d), ...closed, tilt: (d * Math.PI) / 180 });
    often(20, { ...on(90), ...closed, tilt: Math.PI / 2 });
    expect(g.grip(t).offset).toBeCloseTo(TURN / 4, 2);
    for (let d = 90; d >= -45; d -= 3) show({ ...on(d), ...closed, tilt: (d * Math.PI) / 180 });
    often(20, { ...on(-45), ...closed, tilt: -Math.PI / 4 });
    expect(g.grip(t).offset).toBeCloseTo(-TURN / 8, 2);
  });

  it('counts past the nine o’clock mark, where angles jump from +180 to -180', () => {
    const hand = (d: number) => ({ ...on(d), ...closed, tilt: (d * Math.PI) / 180 });
    grab({ ...hand(150), curl: 0 });
    for (let d = 150; d <= 570; d += 5) show(hand(d));
    often(20, hand(570));
    expect(g.grip(t).offset).toBeCloseTo((TURN * 420) / 360, 2);
  });

  it('keeps its grip when the camera loses the hand for a moment, and not for longer', () => {
    grab(on(0));
    often(3);
    show({ ...on(5), ...closed });
    expect(g.held).toBe(true);
    often(8);
    expect(g.held).toBe(false);
  });

  it('shrugs off a single misread picture: a hand that suddenly opens, or shrinks', () => {
    grab(on(0));
    for (const wrong of [{ size: 70 }, { size: 70, ...closed }]) {
      show({ ...on(8), ...wrong });
      expect(g.held).toBe(true);
      expect(Math.abs(g.grip(t).offset)).toBeLessThan(0.002);
      often(2, { ...on(0), ...closed });
    }
  });

  it('cuts the sound when the other hand closes, whether or not the record is held', () => {
    const other = { x: 200, y: 300 };
    grab(on(0));
    often(2, { ...on(0), ...closed }, other);
    often(2, { ...on(0), ...closed }, { ...other, ...closed });
    expect(g.held && g.cut).toBe(true);
    often(2, on(0), { ...other, ...closed });
    expect(g.held).toBe(false);
    expect(g.cut).toBe(true);
    often(2, on(0), other);
    expect(g.cut).toBe(false);
  });

  it('turns the filter with a pinch of the other hand, and springs back', () => {
    const hold = { ...on(0), ...closed };
    grab(on(0));
    often(3, hold, { x: 200, y: 400 });
    often(5, hold, { x: 200, y: 400, pinch: 1 });
    often(3, hold, { x: 200, y: 400 - 0.13 * stage.height, pinch: 1 });
    expect(g.filter).toBeCloseTo(0.5, 1);
    often(5, hold, { x: 200, y: 200 });
    expect(g.filter).toBe(0);
  });

  it('does not mix the hands up when they are listed in another order', () => {
    const other = { x: 200, y: 300 };
    grab(on(0));
    often(2, { ...on(0), ...closed }, other);
    often(2, { ...on(0), ...closed }, { ...other, ...closed });
    for (let i = 0; i < 10; i++) {
      if (i % 2) show({ ...other, ...closed }, { ...on(i), ...closed });
      else show({ ...on(i), ...closed }, { ...other, ...closed });
      expect(g.held && g.cut).toBe(true);
    }
  });

  it('gives the record to whichever hand closes first, until that hand leaves', () => {
    const left = { x: 300, y: 420 };
    often(2, left, on(0));
    often(2, { ...left, ...closed }, on(0));
    expect(g.hands.find((h) => h.role === 'record')?.pose.x).toBeLessThan(450);
    often(3, on(0)); // the left hand goes away …
    often(6, on(0));
    often(2, { ...on(0), ...closed }); // … and the right one takes over
    expect(g.held).toBe(true);
    expect(g.hands.find((h) => h.role === 'record')?.pose.x).toBeGreaterThan(700);
  });
});
