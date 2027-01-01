import { $ } from './dom';

interface Moment {
  held: boolean;
  rate: number;
  cut: boolean;
  /** How often the sound has been cut since the start. Counted, because a quick tap can fall between two pictures. */
  cuts: number;
  hands: number;
}

interface Step {
  say: string;
  more?: string;
  done: (m: Moment, dt: number) => boolean;
}

/** Counts how far the record has been pushed and how often it changed direction. */
const scratching = (turns: number) => {
  let moved = 0;
  let way = 0;
  let changes = 0;
  return ({ held, rate }: Moment, dt: number) => {
    if (!held) return false;
    moved += Math.abs(rate) * dt;
    const sign = Math.abs(rate) > 0.25 ? Math.sign(rate) : way;
    if (sign !== way) {
      if (way) changes++;
      way = sign;
    }
    return changes >= turns && moved > 0.35;
  };
};

const cutting = (times: number) => {
  let before = -1;
  return ({ cut, cuts }: Moment) => {
    if (before < 0) before = cuts;
    return cuts >= before + times && !cut;
  };
};

const LESSONS: Record<'hands' | 'mouse', () => Step[]> = {
  hands: () => [
    {
      say: 'Show the camera an open hand',
      more: 'Sit back a little, so it fits in the picture.',
      done: ({ hands }) => hands > 0,
    },
    {
      say: 'Close it, and the record stops',
      more: 'You are holding it now. Open your hand to let it spin.',
      done: ({ held, rate }) => held && Math.abs(rate) < 0.4,
    },
    {
      say: 'Keep it closed and push back and forth',
      more: 'That’s a baby scratch. Everyone starts here.',
      done: scratching(4),
    },
    { say: 'Now close your other hand', more: 'It cuts the sound. Open it, close it, open it.', done: cutting(2) },
  ],
  mouse: () => [
    { say: 'Press on the record and hold it still', done: ({ held, rate }) => held && Math.abs(rate) < 0.25 },
    { say: 'Push it back and forth', more: 'That’s a baby scratch. Everyone starts here.', done: scratching(4) },
    {
      say: 'Tap the space bar while you move',
      more: 'It cuts the sound. On a phone, use a second finger.',
      done: cutting(2),
    },
  ],
};

/** The first half minute: one thing to try at a time, ticked off by doing it. */
export class Coach {
  private readonly box = $('#coach');
  private readonly list = $('#coach-steps');
  private steps: Step[] = [];
  private at = -1;
  private pause = 0;

  constructor() {
    $('#coach-skip').addEventListener('click', () => this.stop());
  }

  get active() {
    return this.at >= 0;
  }

  start(kind: 'hands' | 'mouse') {
    this.steps = LESSONS[kind]();
    this.list.replaceChildren(
      ...this.steps.map(({ say, more }) => {
        const li = document.createElement('li');
        li.textContent = say;
        if (more) li.append(Object.assign(document.createElement('small'), { textContent: more }));
        return li;
      }),
    );
    this.box.hidden = false;
    this.show(0);
  }

  watch(m: Moment, dt: number) {
    if (this.at < 0) return;
    if (this.pause > 0) {
      this.pause -= dt;
      if (this.pause <= 0) this.show(this.at + 1);
      return;
    }
    if (this.steps[this.at].done(m, dt)) {
      this.list.children[this.at].classList.add('done');
      this.pause = 0.7;
    }
  }

  stop() {
    this.at = -1;
    const here = this.box.contains(document.activeElement);
    this.box.hidden = true;
    if (here) $('#record').focus({ preventScroll: true }); // the keys go on with the record, not with a button that left
  }

  private show(i: number) {
    if (i >= this.steps.length) {
      this.stop();
      return;
    }
    this.at = i;
    [...this.list.children].forEach((li, j) => {
      if (i === j) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }
}
