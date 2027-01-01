import { describe, expect, it } from 'vitest';
import { fit, layOut, needleAt, toPage } from '../../src/view/layout';

const SCREENS = [
  [1920, 1080],
  [1366, 768],
  [2560, 1080],
  [390, 844],
  [844, 390],
  [820, 1180],
  [320, 568],
];

describe('layout', () => {
  it.each(SCREENS)('keeps the label and the needle on a %i x %i screen', (w, h) => {
    const l = layOut(w, h);
    expect(l.x - l.label).toBeGreaterThan(0);
    expect(l.y + l.label).toBeLessThan(h);
    expect(l.x + l.outer).toBeLessThan(w);
    expect(l.outer).toBeGreaterThan(l.inner);
    expect(l.pitch).toBeGreaterThan(4);
  });

  it('moves the needle one groove inwards per turn, and never off the record', () => {
    const l = layOut(1920, 1080, 90);
    expect(needleAt(l, 1) - needleAt(l, 2)).toBeCloseTo(l.pitch, 6);
    for (let t = 0; t < 400; t += 0.37) {
      expect(needleAt(l, t)).toBeLessThanOrEqual(l.outer);
      expect(needleAt(l, t)).toBeGreaterThan(l.inner - l.pitch);
    }
  });

  it.each(SCREENS)('mirrors the camera and fills a %i x %i screen without stretching', (w, h) => {
    const l = layOut(w, h);
    for (const aspect of [4 / 3, 16 / 9, 3 / 4]) {
      const f = fit(l, aspect);
      for (const [px, py] of [
        [0, 0],
        [1, 1],
        [0.3, 0.8],
      ]) {
        const u = px * f.scaleX + f.x;
        const v = py * f.scaleY + f.y;
        expect(Math.min(u, v)).toBeGreaterThanOrEqual(-1e-9);
        expect(Math.max(u, v)).toBeLessThanOrEqual(1 + 1e-9);
        const [x, y] = toPage(l, aspect, u, v);
        expect(x).toBeCloseTo(px * w, 6);
        expect(y).toBeCloseTo(py * h, 6);
      }
      // a square in the camera picture stays a square on the page
      const [x0, y0] = toPage(l, aspect, 0.5, 0.5);
      const [x1, y1] = toPage(l, aspect, 0.5 - 0.1 / aspect, 0.6);
      expect(x1 - x0).toBeCloseTo(y1 - y0, 6);
      expect(x1).toBeGreaterThan(x0); // your right hand is on the right, like in a mirror
    }
  });
});
