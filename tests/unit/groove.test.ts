import { describe, expect, it } from 'vitest';
import { TURN } from '../../src/audio/core';
import { pressGroove } from '../../src/audio/groove';

const SR = 48000;

describe('the groove', () => {
  it('holds one row per turn, and puts a sound where it really is', () => {
    const song = new Float32Array(SR * TURN * 3);
    const at = Math.round(SR * TURN * 1.25); // a quarter into the second turn
    for (let i = 0; i < SR * 0.05; i++) song[at + i] = Math.sin((2 * Math.PI * 60 * i) / SR);
    const g = pressGroove([song], SR, false);
    expect(g.rows).toBe(3);
    const wiggle = (row: number, x: number) => Math.abs(g.data[(row * g.width + Math.round(x * g.width)) * 2] - 127.5);
    const loudest = (row: number) => Math.max(...Array.from({ length: 100 }, (_, i) => wiggle(row, i / 100)));
    expect(loudest(0)).toBeLessThan(2);
    expect(loudest(2)).toBeLessThan(2);
    expect(Math.max(...Array.from({ length: 30 }, (_, i) => wiggle(1, 0.25 + i / g.width)))).toBeGreaterThan(80);
    expect(wiggle(1, 0.2)).toBeLessThan(2);
  });

  it('works the same for a 44.1 kHz file, and for stereo', () => {
    const hum = (rate: number) =>
      Float32Array.from({ length: rate * TURN }, (_, i) => Math.sin((2 * Math.PI * 50 * i) / rate));
    const a = pressGroove([hum(48000)], 48000, true).data;
    const b = pressGroove([hum(44100), hum(44100)], 44100, true).data;
    let worst = 0;
    for (let i = 400; i < a.length; i += 2) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    expect(worst).toBeLessThan(22);
  });

  it('copes with silence', () => {
    const g = pressGroove([new Float32Array(SR * TURN)], SR, true);
    expect(g.rows).toBe(1);
    expect(new Set(g.data)).toEqual(new Set([128, 0]));
  });
});
