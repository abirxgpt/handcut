import { TURN } from '../audio/core';
import type { Grip } from '../hands/gesture';

const STEADY = 0.22; // part of the radius inside which angles get wild, so movement counts for less
const LOOK_BACK = 0.018; // seconds over which the speed is measured
const STILL = 0.05; // a mouse that stops sends no news, so a silent pointer is a still one

/** The same record under a mouse, a pen or a finger. A second finger cuts the sound. */
export class PointerHand {
  held = false;
  cut = false;
  private id = -1;
  private second = -1;
  private angle = 0;
  private turned = 0;
  private stage = { x: 0, y: 0, radius: 1 };
  private trail: { turned: number; time: number }[] = [];

  place(stage: { x: number; y: number; radius: number }) {
    this.stage = stage;
  }

  /** `x` and `y` are on the record's own picture, `time` in seconds. */
  down(id: number, x: number, y: number, time: number) {
    if (this.held) {
      if (this.second < 0) {
        this.second = id;
        this.cut = true;
      }
      return;
    }
    this.held = true;
    this.id = id;
    this.angle = Math.atan2(y - this.stage.y, x - this.stage.x);
    this.turned = 0;
    this.trail = [{ turned: 0, time }];
  }

  move(id: number, x: number, y: number, time: number) {
    if (!this.held || id !== this.id) return;
    const dx = x - this.stage.x;
    const dy = y - this.stage.y;
    const angle = Math.atan2(dy, dx);
    let step = angle - this.angle;
    step -= Math.round(step / (2 * Math.PI)) * 2 * Math.PI;
    this.angle = angle;
    this.turned += step * Math.min(1, (Math.hypot(dx, dy) / (this.stage.radius * STEADY)) ** 2);
    this.trail.push({ turned: this.turned, time });
    while (this.trail.length > 2 && this.trail[1].time <= time - LOOK_BACK) this.trail.shift();
  }

  up(id: number) {
    if (id === this.second) {
      this.second = -1;
      this.cut = false;
    }
    if (id !== this.id) return;
    this.held = this.cut = false;
    this.id = this.second = -1;
  }

  grip(now: number): Grip {
    if (!this.held) return { on: false, offset: 0, speed: 0, bend: 0 };
    const k = TURN / (2 * Math.PI);
    const first = this.trail[0];
    const last = this.trail[this.trail.length - 1];
    const fresh = now - last.time < STILL && last.time > first.time;
    const speed = fresh ? (last.turned - first.turned) / (last.time - first.time) : 0;
    return { on: true, offset: (this.turned + speed * Math.max(0, now - last.time)) * k, speed: speed * k, bend: 0 };
  }
}
