/**
 * The camera is always late: light has to be caught, sent and looked at, and then the sound still has to reach the
 * speakers. So the record must follow where the hand *will* be, about 80 ms after the newest picture.
 *
 * This is a small Gaussian process. It keeps the last ten pictures and asks ten kinds of movement how well they explain
 * them: swinging at five different speeds, drifting in four, and resting. The guesses are mixed by how much sense each
 * kind makes. A hand in the middle of a scratch is followed round the turn before the camera has seen it turn, and a
 * hand that only trembles is heard as what it is: still.
 */
interface Kind {
  /** How far such a movement goes, in the units of `x`. */
  size: number;
  /** Swings a second, or 0 for a movement without a rhythm. */
  hz: number;
  /** Seconds after which it has forgotten itself. */
  memory: number;
}

const KINDS: Kind[] = [
  ...[1, 1.5, 2.2, 3.2, 4.5].map((hz) => ({ size: 0.5, hz, memory: 0.6 })),
  ...[0.08, 0.12, 0.18, 0.3].map((memory) => ({ size: 0.5, hz: 0, memory })),
  { size: 0.02, hz: 0, memory: 0.3 },
];
const KEEP = 10; // pictures
const ANYWHERE = 100; // the middle of the movement can be anywhere, so its share of the variance is huge
const GAP = 0.25; // seconds without a picture after which everything starts again

export class Predictor {
  private readonly times: number[] = [];
  private readonly values: number[] = [];
  private readonly weights = KINDS.map(() => new Float64Array(KEEP));
  private readonly sense = new Float64Array(KINDS.length);
  private readonly l = new Float64Array(KEEP * KEEP);

  /** @param shake typical measuring error, in the units of `x` */
  constructor(private readonly shake: number) {}

  reset(x: number, time: number) {
    this.times.length = this.values.length = 0;
    this.add(x, time);
  }

  /** A new measurement, with the moment the picture was taken in seconds. */
  update(x: number, time: number) {
    const gap = this.since(time);
    if (gap <= 0) return;
    if (!(gap < GAP)) this.times.length = this.values.length = 0;
    this.add(x, time);
  }

  /** Seconds since the newest picture. */
  since(time: number) {
    return time - (this.times.at(-1) ?? Number.NaN);
  }

  /** Where the hand is at a moment after the newest picture, how fast it moves, and how that speed is changing. */
  at(time: number) {
    const { times, values, weights, sense } = this;
    const n = times.length;
    let x = values[n - 1] ?? 0;
    let v = 0;
    let a = 0;
    KINDS.forEach(({ size, hz, memory }, kind) => {
      if (sense[kind] < 1e-4) return;
      const turn = 2 * Math.PI * hz;
      const fade = 1 / (memory * memory);
      for (let i = 0; i < n; i++) {
        const d = time - times[i];
        const w = weights[kind][i] * sense[kind];
        const k = w * size * size * Math.exp(-0.5 * d * d * fade);
        const c = Math.cos(turn * d);
        const s = Math.sin(turn * d);
        x += k * c + w * ANYWHERE;
        v -= k * (turn * s + d * fade * c);
        a += k * ((d * d * fade * fade - fade - turn * turn) * c + 2 * turn * d * fade * s);
      }
    });
    return { x, v, a };
  }

  private add(x: number, time: number) {
    const { times, values, weights, sense, l } = this;
    if (times.length === KEEP) {
      times.shift();
      values.shift();
    }
    times.push(time);
    values.push(x);
    const n = times.length;
    let best = Number.NEGATIVE_INFINITY;
    KINDS.forEach(({ size, hz, memory }, kind) => {
      // solve (K + shake² I) w = values, and add up the evidence on the way (Cholesky)
      const w = weights[kind];
      let evidence = 0;
      for (let i = 0; i < n; i++) {
        let y = values[i] - x;
        for (let j = 0; j <= i; j++) {
          const d = times[i] - times[j];
          let sum = ANYWHERE + size * size * Math.cos(2 * Math.PI * hz * d) * Math.exp(-0.5 * (d / memory) ** 2);
          if (i === j) sum += this.shake ** 2;
          for (let k = 0; k < j; k++) sum -= l[i * KEEP + k] * l[j * KEEP + k];
          l[i * KEEP + j] = i === j ? Math.sqrt(Math.max(1e-12, sum)) : sum / l[j * KEEP + j];
          if (j < i) y -= l[i * KEEP + j] * w[j];
        }
        w[i] = y / l[i * KEEP + i];
        evidence -= Math.log(l[i * KEEP + i]) + 0.5 * w[i] ** 2;
      }
      for (let i = n - 1; i >= 0; i--) {
        for (let k = i + 1; k < n; k++) w[i] -= l[k * KEEP + i] * w[k];
        w[i] /= l[i * KEEP + i];
      }
      sense[kind] = evidence;
      best = Math.max(best, evidence);
    });
    let all = 0;
    for (let i = 0; i < sense.length; i++) {
      sense[i] = Math.exp(sense[i] - best);
      all += sense[i];
    }
    for (let i = 0; i < sense.length; i++) sense[i] /= all;
  }
}
