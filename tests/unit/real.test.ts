import { describe, expect, it } from 'vitest';
import { CUTS, follow, HOLD, replay, STILL } from './replay';

/**
 * The film in tests/player shows someone whose every movement is known, blurred and grainy like a cheap webcam. What the
 * real hand tracker saw in it is kept in tests/fixtures. Here it goes through the gestures and the deck, with the delays
 * of a real computer, and is compared with what the hand really did.
 */
describe('from a real camera picture to the record', () => {
  const { samples, changes } = replay('hand');
  const when = (what: string) => changes.filter((c) => c.what === what).map((c) => c.t);

  it('grabs once, lets go once, and never slips in between', () => {
    expect(when('hold')).toHaveLength(1);
    expect(when('let go')).toHaveLength(1);
    expect(when('hold')[0] - HOLD[0]).toBeLessThan(0.18); // the hand itself takes 0.16 s to close
    expect(when('let go')[0] - HOLD[1]).toBeLessThan(0.16);
  });

  it('hears every cut of the other hand, and no others', () => {
    expect(when('cut')).toHaveLength(CUTS.length);
    expect(when('open')).toHaveLength(CUTS.length);
    CUTS.forEach(([from, to], i) => {
      expect(Math.abs(when('cut')[i] - from)).toBeLessThan(0.1);
      expect(Math.abs(when('open')[i] - to)).toBeLessThan(0.1);
    });
  });

  it('follows a scratch closely: a few degrees, hardly late, and as far as the hand really went', () => {
    for (const [from, to] of [
      [2.6, 4.7],
      [5, 9.2],
    ]) {
      const { delay, error, gain } = follow(samples, from, to);
      expect(Math.abs(delay)).toBeLessThan(0.016);
      expect(error).toBeLessThan(3.5);
      expect(gain).toBeGreaterThan(0.88);
      expect(gain).toBeLessThan(1.06);
    }
  });

  it('keeps a held record quiet: no rumble from a trembling hand, no screech when it lands', () => {
    const fastest = (from: number, to: number) =>
      Math.max(...samples.filter((s) => s.t > from && s.t < to).map((s) => Math.abs(s.rate)));
    expect(fastest(STILL[0] + 0.1, STILL[1])).toBeLessThan(0.05);
    expect(fastest(when('hold')[0] + 0.05, STILL[0] + 0.1)).toBeLessThan(0.5);
  });
});

describe('two fingers instead of a hand', () => {
  it('do not grab the record: in a blurred picture the tracker takes a pinch for an open hand', () => {
    const early = replay('pinch').changes.filter((c) => c.t < CUTS[0][0]); // later the other hand closes, and may
    expect(early).toHaveLength(0);
  });
});
