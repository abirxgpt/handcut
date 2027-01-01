/** Where everything sits on the page, in CSS pixels. Plain arithmetic, so it can be tested without a screen. */
export interface Layout {
  width: number;
  height: number;
  /** Middle of the record. It sits below the middle of the page, so a face has room above the label. */
  x: number;
  y: number;
  label: number;
  pitch: number;
  /** Where the needle starts and where the record ends, as distances from the middle. */
  outer: number;
  inner: number;
  /** Turns of groove from the far corner of the page to the label. */
  span: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * `turns` is the length of the record; a short one gets a wider groove, a long one a finer one. `cover` is the part of
 * the page hidden behind something, in pixels from the left and from the bottom, so the record can sit in the rest.
 */
export function layOut(
  width: number,
  height: number,
  turns = Number.POSITIVE_INFINITY,
  cover = { left: 0, bottom: 0 },
): Layout {
  const small = Math.min(width, height);
  const x = cover.left + (width - cover.left) / 2;
  const y = (height - cover.bottom) * (width > height ? 0.64 : 0.58);
  const label = clamp(small * 0.115, 44, 118);
  const inner = label * 1.42 + 14;
  const outer = Math.max(inner + 60, Math.min(width - x - 26, small * 1.05));
  const natural = clamp(small * 0.0078, 4.6, 8.2);
  const pitch = Number.isFinite(turns) ? clamp((outer - inner) / Math.max(1, turns), 4.4, natural) : natural;
  const corner = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  return { width, height, x, y, label, pitch, outer, inner, span: (corner - label) / pitch };
}

/** Distance of the needle from the middle after `turns`. A record longer than the page lets the needle hop back out. */
export function needleAt({ outer, inner, pitch }: Layout, turns: number) {
  const room = Math.max(1, Math.floor((outer - inner) / pitch));
  const at = ((turns % room) + room) % room;
  return outer - at * pitch;
}

/** Page (0 to 1 from the top left) to camera picture, mirrored, filling the page like a mirror does. */
export function fit({ width, height }: Layout, aspect: number) {
  const page = width / height;
  const sx = page > aspect ? 1 : page / aspect;
  const sy = page > aspect ? aspect / page : 1;
  return { scaleX: -sx, scaleY: sy, x: 0.5 + sx / 2, y: 0.5 - sy / 2 };
}

/** The other way round: a point in the camera picture to CSS pixels on the page. */
export function toPage(layout: Layout, aspect: number, u: number, v: number): [number, number] {
  const f = fit(layout, aspect);
  return [((u - f.x) / f.scaleX) * layout.width, ((v - f.y) / f.scaleY) * layout.height];
}
