// What the test player does, second by second. The film is drawn from this, and the tests are judged against it.

/** Seconds, pictures a second, and the size of the picture. */
export const FILM = { length: 12, fps: 30, width: 480, height: 360 };
/** Where a 16:9 page puts the middle of the record, in the camera's picture (0 to 1 from the top left). */
export const MIDDLE = { x: 0.5, y: 0.605 };
/** From the middle of the record to the hand on it, in heights of the picture. */
export const REACH = 0.36;

const TAU = Math.PI * 2;
const TURN = 1.8;
const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, t) => {
  const x = clamp((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
/** One inside a stretch of time, zero outside, with soft ends. */
const during = (a, b, soft, t) => smooth(a, a + soft, t) * (1 - smooth(b - soft, b, t));

/** From when to when he holds the record, and when he keeps it still. */
export const HOLD = [1.2, 10.35];
export const STILL = [1.5, 2.4];
/** The other hand closes four times, once a beat. */
export const CUTS = [6.0, 6.6, 7.2, 7.8].map((t) => [t, t + 0.3]);

/** How far the hand has turned the record since it took hold, in degrees, as the player sees it (forward is positive). */
export function turned(t) {
  const baby = 20 * Math.sin((TAU * (t - 2.4)) / 0.6) * during(2.4, 4.9, 0.3, t);
  const slow = 32 * Math.sin((TAU * (t - 4.8)) / 1.2) * during(4.8, 9.4, 0.3, t);
  const pull = -50 * smooth(9.5, 10.2, t);
  return baby + slow + pull;
}

/** The same in seconds of record. */
export const offset = (t) => (turned(t) / 360) * TURN;

/**
 * Both hands at a moment, as the camera sees them: not mirrored, so the right hand is on the left.
 * `grip` is how he holds the record: with a closed 'hand', or a 'pinch' of two fingers.
 */
export function moment(t, grip = 'hand') {
  const arrive = smooth(0.3, 1.0, t) * (1 - smooth(10.7, 11.4, t));
  const angle = Math.PI + ((8 - turned(t)) * Math.PI) / 180;
  const hold = smooth(HOLD[0], HOLD[0] + 0.16, t) * (1 - smooth(HOLD[1], HOLD[1] + 0.16, t));
  const right = arrive > 0.01 && {
    by: grip,
    x: MIDDLE.x + (Math.cos(angle) * REACH * FILM.height) / FILM.width - (1 - arrive) * 0.16,
    y: MIDDLE.y + Math.sin(angle) * REACH + (1 - arrive) * 0.75,
    pinch: grip === 'pinch' ? hold : 0,
    curl: grip === 'pinch' ? 0.06 : 0.06 + 0.94 * hold,
    tilt: (-turned(t) * Math.PI) / 180 / 2.2 - 0.1,
    yaw: 0.35,
  };
  const come = smooth(4.3, 5.1, t) * (1 - smooth(9.0, 9.7, t));
  const shut = Math.max(0, ...CUTS.map(([a, b]) => during(a - 0.05, b + 0.05, 0.1, t)));
  const left = come > 0.01 && {
    x: 0.83 + (1 - come) * 0.12,
    y: 0.44 + (1 - come) * 0.8,
    pinch: 0,
    curl: 0.05 + 0.95 * shut,
    tilt: 0.12,
    yaw: -0.15,
  };
  return { right: right || undefined, left: left || undefined, nod: Math.max(0, 1 - ((t / 0.6) % 1) * 1.6) ** 1.7 };
}
