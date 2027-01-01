/** A simple model of a hand, for tests: palm, five fingers, and how far it is pinched or closed. */
export function makeHand({ x = 0, y = 0, size = 100, pinch = 0, curl = 0, tilt = 0 }) {
  const p = new Float32Array(42);
  const put = (i: number, px: number, py: number) => {
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    p[i * 2] = px * c - py * s;
    p[i * 2 + 1] = px * s + py * c;
  };
  put(0, 0, 0);
  const knuckles = [-0.28, -0.05, 0.16, 0.34];
  const lengths = [0.82, 0.92, 0.85, 0.66];
  knuckles.forEach((kx, f) => {
    const base = 5 + f * 4;
    const ky = -1 + Math.abs(kx) * 0.15;
    const bent = f === 0 ? Math.max(curl, pinch * 0.22) : curl;
    let up = 0;
    for (let j = 0; j < 4; j++) {
      // a curled finger folds at each joint, back towards the palm
      if (j) up += (lengths[f] / 3) * Math.cos(bent * [1.2, 2.8, 3.8][j - 1]);
      put(base + j, kx * size + (f === 0 ? -pinch * 0.12 * size * (j / 3) : 0), (ky - up) * size);
    }
  });
  const thumb = [
    [-0.25, -0.25],
    [-0.45, -0.5],
    [-0.6, -0.75],
    [-0.72, -0.95],
  ];
  const tip = [p[16], p[17]];
  thumb.forEach(([tx, ty], j) => {
    const k = (Math.max(pinch, curl) * (j + 1)) / 4;
    const flatX = tx * size;
    const flatY = ty * size;
    p[(j + 1) * 2] = (flatX * Math.cos(tilt) - flatY * Math.sin(tilt)) * (1 - k) + tip[0] * k;
    p[(j + 1) * 2 + 1] = (flatX * Math.sin(tilt) + flatY * Math.cos(tilt)) * (1 - k) + tip[1] * k;
  });
  // place the hand so that the middle of its fingers sits at x, y: the point the record follows
  let cx = 0;
  let cy = 0;
  for (let i = 5; i < 21; i++) {
    cx += p[i * 2] / 16;
    cy += p[i * 2 + 1] / 16;
  }
  for (let i = 0; i < 21; i++) {
    p[i * 2] += x - cx;
    p[i * 2 + 1] += y - cy;
  }
  return { points: p };
}
