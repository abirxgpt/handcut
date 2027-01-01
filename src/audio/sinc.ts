/**
 * Band-limited resampling. A scratch plays the record at any speed from 0 to 12x, forwards or backwards.
 * Simple interpolation folds the high notes back as a metallic screech when the record moves fast, so the filter
 * widens with the speed and removes what the output could not carry.
 */
const HALF = 8; // zero crossings on each side
const PHASES = 512; // table steps between two zero crossings
const BETA = 8.6; // Kaiser window, about 90 dB of rejection
const WIDEST = 8; // above 8x the filter stops growing, which keeps the worst case cheap

const bessel = (x: number) => {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 32; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
};

const TABLE = (() => {
  const t = new Float32Array(HALF * PHASES + 2);
  const norm = bessel(BETA);
  for (let i = 0; i <= HALF * PHASES; i++) {
    const u = i / PHASES;
    const sinc = u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u);
    t[i] = sinc * (bessel(BETA * Math.sqrt(Math.max(0, 1 - (u / HALF) ** 2))) / norm);
  }
  return t;
})();

/** Reads `src` at the fractional index `x`. `step` is how many source samples pass per output sample. */
export function read(src: Float32Array, x: number, step: number, loop: boolean): number {
  const scale = Math.min(WIDEST, Math.max(1, Math.abs(step)));
  const reach = HALF * scale;
  const n = src.length;
  const first = Math.ceil(x - reach);
  const last = Math.floor(x + reach);
  const inside = first >= 0 && last < n;
  const k = PHASES / scale;
  let sum = 0;
  for (let i = first; i <= last; i++) {
    const at = Math.abs(x - i) * k;
    const j = at | 0;
    const w = TABLE[j] + (TABLE[j + 1] - TABLE[j]) * (at - j);
    if (inside) sum += src[i] * w;
    else if (loop) sum += src[((i % n) + n) % n] * w;
    else if (i >= 0 && i < n) sum += src[i] * w;
  }
  return sum / scale;
}
