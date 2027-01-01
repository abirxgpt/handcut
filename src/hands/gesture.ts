import { TURN } from '../audio/core';
import { Predictor } from './predict';

/** How far the tracker is off, in radians of record. Measured on a hand whose movement is known: tests/unit/real.test.ts. */
export const SHAKE = 0.006;

const CLOSE = 0.62; // how closed a hand is, 0 to 1
const OPEN = 0.42;
const PINCH = 0.36; // thumb to index finger, in hand sizes
const UNPINCH = 0.55;
const LOST = 0.16; // seconds a hand may vanish from the picture and keep its grip
const FROZEN = 0.5; // seconds without any picture after which the record is let go
const ODD = 0.22; // a hand that grows or shrinks by this much from one picture to the next was misread
const SETTLE = 0.12; // seconds: fingers that are still closing slide across the palm, and that is not a scratch
const STEADY = 0.3; // part of the record's radius inside which angles get wild, so movement counts for less

/** One hand as the camera sees it. */
export interface Seen {
  /** 21 points as x, y pairs, in pixels of the page and already mirrored. */
  points: Float32Array;
  /** The same points in metres, as x, y, z. */
  solid?: Float32Array;
}

export interface Pose {
  /** The middle of the palm. */
  x: number;
  y: number;
  /** Wrist to knuckles, in pixels. */
  size: number;
  /** Thumb to index finger, in hand sizes. */
  pinch: number;
  /** 0 for an open hand, 1 for a closed one. */
  curl: number;
}

/** The first hand to close has the record for as long as it stays in the picture. Any other hand is the fader. */
export type Role = 'record' | 'fader' | 'idle';

export interface Grip {
  on: boolean;
  /** Seconds of record moved since the hand took hold, its speed, and how the speed is changing. */
  offset: number;
  speed: number;
  bend: number;
}

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const PALM = [0, 5, 9, 13, 17];
/** All the fingers together: the steadiest point of a closed hand, right to a quarter of a degree in the recordings. */
const FINGERS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

const middle = (p: Float32Array, which: number[]) => {
  let x = 0;
  let y = 0;
  for (const i of which) {
    x += p[i * 2];
    y += p[i * 2 + 1];
  }
  return [x / which.length, y / which.length] as const;
};

/** Distances between two points of a hand, flat or solid. */
const ruler = (p: Float32Array, each: 2 | 3) => (a: number, b: number) =>
  Math.hypot(
    p[a * each] - p[b * each],
    p[a * each + 1] - p[b * each + 1],
    each === 3 ? p[a * 3 + 2] - p[b * 3 + 2] : 0,
  );

/** How far the three outer fingers reach past their knuckles, seen from the wrist: about 1.9 open, 0.6 to 1 closed. */
const reach = (gap: (a: number, b: number) => number) =>
  [9, 13, 17].reduce((sum, knuckle) => sum + gap(knuckle + 3, 0) / Math.max(1e-6, gap(knuckle, 0)), 0) / 3;

export function readPose({ points, solid }: Seen): Pose {
  const flat = ruler(points, 2);
  const [x, y] = middle(points, PALM);
  const size = Math.max(flat(0, 9), flat(5, 17) * 1.25, 1);
  let open = reach(flat);
  let pinch = flat(4, 8) / size;
  if (solid) {
    // fingers that point at the camera look short, so a hand only counts as closed if it is also closed in depth
    const deep = ruler(solid, 3);
    open = Math.max(open, reach(deep));
    pinch = (pinch + deep(4, 8) / Math.max(1e-6, deep(0, 9))) / 2;
  }
  return { x, y, size, pinch, curl: clamp((1.72 - open) / 0.62) };
}

/** A yes or no that needs a little convincing, so that one misread picture changes nothing. */
class Belief {
  on = false;
  private sure = 0;

  constructor(private readonly patience: number) {} // seconds

  /** `yes` is how much this picture looks like it, 0 to 1. */
  update(yes: number, dt: number) {
    this.sure += (yes - this.sure) * (1 - Math.exp(-dt / this.patience));
    this.on = this.on ? this.sure > 0.35 : this.sure > 0.6;
  }
}

class Tracked {
  role: Role = 'idle';
  points: Float32Array;
  pose: Pose;
  /** When it was last in a picture, and when that picture could be believed. */
  seen: number;
  read: number;
  /** Where the filter knob was picked up, or NaN. */
  knob = Number.NaN;
  /** Only a hand that has been seen open can close: a chin resting on a fist must not stop the music. */
  private ready = false;
  private readonly fist = new Belief(0.022);
  private readonly pinch = new Belief(0.05);
  private odd = 0;

  constructor(
    readonly id: number,
    hand: Seen,
    pose: Pose,
    taken: number,
  ) {
    this.points = hand.points;
    this.pose = pose;
    this.seen = this.read = taken;
    this.update(hand, pose, taken);
  }

  update({ points }: Seen, pose: Pose, taken: number) {
    this.seen = taken;
    if (Math.abs(Math.log(pose.size / this.pose.size)) > ODD && this.odd++ < 2) return;
    this.odd = 0;
    const dt = clamp(taken - this.read, 1 / 120, 0.1);
    this.points = points;
    this.pose = pose;
    this.read = taken;
    this.fist.update(clamp((pose.curl - OPEN) / (CLOSE - OPEN)), dt);
    // in a fist the thumb touches the index finger too, and that is not a pinch
    this.pinch.update(this.fist.on ? 0 : clamp((UNPINCH - pose.pinch) / (UNPINCH - PINCH)), dt);
    if (!this.fist.on && pose.curl < OPEN) this.ready = true;
  }

  get closed() {
    return this.ready && this.fist.on;
  }

  get pinched() {
    return this.ready && this.pinch.on;
  }
}

/** Turns what the camera sees into what a DJ does: one hand on the record, the other on the fader. */
export class Gestures {
  hands: Tracked[] = [];
  held = false;
  cut = false;
  /** -1 to 1, see `Core.filter`. */
  filter = 0;

  private next = 1;
  private angle = 0;
  private turned = 0;
  private last = 0;
  private since = 0;
  private readonly filterRange = 0.26; // part of the page height for a full turn of the knob
  private readonly predictor = new Predictor(SHAKE);

  constructor(private stage = { x: 0, y: 0, radius: 1, height: 1 }) {}

  /** The middle of the record and its radius on the page, which everything is measured from. */
  place(stage: { x: number; y: number; radius: number; height: number }) {
    this.stage = stage;
  }

  /** One camera picture, with the moment it was taken in seconds. */
  update(seen: Seen[], taken: number) {
    this.match(seen, taken);
    this.hands = this.hands.filter((h) => h.seen >= taken - LOST);
    let holder = this.hands.find((h) => h.role === 'record');
    if (!holder) {
      this.held = false;
      holder = this.hands.find((h) => h.closed);
      if (holder) holder.role = 'record';
    }
    if (holder?.read === taken) this.follow(holder, taken);
    this.fader(holder);
  }

  /** What the record should do at a moment shortly after the last picture. */
  grip(now: number): Grip {
    if (!this.held || now - this.last > FROZEN) return { on: false, offset: 0, speed: 0, bend: 0 };
    const { x, v, a } = this.predictor.at(Math.min(now, this.last + LOST));
    const k = TURN / (2 * Math.PI);
    return { on: true, offset: x * k, speed: v * k, bend: a * k };
  }

  /** Forgets every hand, for when the camera stops. */
  release() {
    this.hands = [];
    this.held = this.cut = false;
    this.filter = 0;
  }

  /** Hands have no names in the picture, so each one is the nearest hand of the picture before. */
  private match(seen: Seen[], taken: number) {
    const free = [...this.hands];
    for (const each of seen) {
      const pose = readPose(each);
      let best = -1;
      let nearest = pose.size * 2.2;
      free.forEach((h, i) => {
        const d = Math.hypot(h.pose.x - pose.x, h.pose.y - pose.y);
        if (d < nearest) {
          nearest = d;
          best = i;
        }
      });
      if (best >= 0) free.splice(best, 1)[0].update(each, pose, taken);
      else this.hands.push(new Tracked(this.next++, each, pose, taken));
    }
  }

  /** The hand that has the record: takes it, turns it, lets it go. */
  private follow(hand: Tracked, taken: number) {
    const [x, y] = middle(hand.points, FINGERS);
    const dx = x - this.stage.x;
    const dy = y - this.stage.y;
    const angle = Math.atan2(dy, dx);
    if (hand.closed && !this.held) {
      this.turned = 0;
      this.since = taken;
      this.predictor.reset(0, taken);
    } else if (hand.closed) {
      let step = angle - this.angle;
      step -= Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
      step *= clamp((taken - this.since) / SETTLE) ** 3;
      this.turned += step * clamp((Math.hypot(dx, dy) / (this.stage.radius * STEADY)) ** 2);
      this.predictor.update(this.turned, taken);
    }
    this.held = hand.closed;
    this.angle = angle;
    this.last = taken;
  }

  /** The other hand: closed it cuts the sound, a pinch turns the filter up or down. */
  private fader(holder: Tracked | undefined) {
    const other = holder && this.hands.find((h) => h !== holder);
    for (const h of this.hands) if (h !== holder) h.role = h === other ? 'fader' : 'idle';
    this.cut = !!other?.closed;
    this.filter = 0;
    if (!other) return;
    if (!other.pinched) other.knob = Number.NaN;
    else if (Number.isNaN(other.knob)) other.knob = other.pose.y;
    else this.filter = clamp((other.knob - other.pose.y) / (this.stage.height * this.filterRange), -1, 1);
  }
}
