import type { Engine } from '../audio/engine';
import type { Tracker } from '../hands/tracker';
import { $ } from './dom';

const ms = (seconds: number) => `${(seconds * 1000).toFixed(0)} ms`;

/** Press P: what every part costs, measured on this very computer. */
export class Meter {
  private readonly box = $<HTMLOutputElement>('#meter');
  private late = 0;
  private fps = 60;
  private next = 0;

  toggle() {
    this.box.hidden = !this.box.hidden;
  }

  /** `late` is the time from light on the camera to sound in the air, for the picture that just arrived. */
  look(late: number, _tracker: Tracker | undefined) {
    this.late += (late - this.late) * 0.1;
  }

  get handToSound() {
    return this.late;
  }

  frame(dt: number, ratio: number, engine: Engine, tracker: Tracker | undefined) {
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    this.next -= dt;
    if (this.box.hidden || this.next > 0) return;
    this.next = 0.25;
    const lines = [
      `screen     ${this.fps.toFixed(0)} pictures a second, ${Math.round(ratio * 100)}% sharp`,
      `speakers   ${ms(engine.delay)}`,
    ];
    if (tracker)
      lines.unshift(
        `hand to sound  ${ms(this.late)}`,
        `camera     ${(1000 / tracker.interval).toFixed(0)} pictures a second`,
        `tracker    ${tracker.took.toFixed(0)} ms on the ${tracker.gpu ? 'graphics card' : 'processor'}, ${tracker.skipped} skipped`,
      );
    this.box.textContent = lines.join('\n');
  }
}
