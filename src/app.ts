import { TURN } from './audio/core';
import { Engine } from './audio/engine';
import { Gestures, type Grip } from './hands/gesture';
import { CameraProblem, type Look, Tracker } from './hands/tracker';
import { type DemoMoment, demo } from './play/demo';
import { IdlePortrait } from './play/idle';
import { PointerHand } from './play/pointer';
import { battleDisc, CUTS, type CutId, type Disc, fetchSound } from './records';
import { Clip } from './ui/clip';
import { Coach } from './ui/coach';
import { Controls } from './ui/controls';
import { $ } from './ui/dom';
import { Meter } from './ui/meter';
import { drawLabel } from './view/label';
import { type Layout, layOut, needleAt, toPage } from './view/layout';
import { type DrawnHand, type Frame, Renderer } from './view/renderer';

const BEAT = 0.6; // seconds: 100 beats a minute
const PULL_BACK = 2; // seconds the portrait can be pulled back
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const now = () => performance.now() / 1000;

type Mode = 'idle' | 'mouse' | 'hands';

/** Ties the three parts together: hands move the record, the record makes the sound, and both are drawn. */
export class App {
  readonly engine = new Engine();
  readonly gestures = new Gestures();
  readonly pointer = new PointerHand();
  private readonly canvas = $<HTMLCanvasElement>('#record');
  private renderer!: Renderer;
  private tracker: Tracker | undefined;
  private layout: Layout = layOut(1, 1);
  private disc: Disc | undefined;
  private mode: Mode = 'idle';
  private readonly idle = new IdlePortrait();
  private readonly coach = new Coach();
  private readonly meter = new Meter();
  private readonly clip = new Clip(
    this.canvas,
    () => this.engine.stream,
    (text) => this.controls.say(text, true),
  );
  private readonly controls: Controls;

  private idleTurns = 0;
  private idleRate = 1;
  private idleHeld = 0;
  private waited = 0;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private last = 0;
  private reveal = 0;
  private revealing = false;
  private lag = 0;
  private wobble = 0;
  private glow = 0;
  private gripping = false;
  private aspect = 4 / 3;
  private keyCut = false;
  private nudge = 0;
  private nudged = 0;
  private motor = true;
  private cutSent = false;
  private cuts = 0;
  private filterSent = 0;
  private slow = 0;
  private fast = 0;
  private frame = 1 / 60;
  private touched = 0;
  /** No graphics card: the processor draws, and it also has to find hands and make the sound. */
  private plain = false;
  private odd = false;
  private cover = { left: 0, bottom: 0 };
  private covered = { left: 0, bottom: 0 };

  constructor() {
    this.controls = new Controls(this.engine, {
      cut: (id) => void this.choose(id),
      disc: (disc) => this.putOn(disc),
      clip: () => void this.clip.toggle(),
      problem: (text) => this.controls.say(text, true),
    });
  }

  async boot() {
    this.renderer = new Renderer(this.canvas);
    this.plain = this.renderer.software;
    this.renderer.ratio = this.sharpest;
    addEventListener('resize', () => this.centre(0, true));
    this.centre(0, true);
    this.listen();
    requestAnimationFrame((t) => this.tick(t / 1000));
    const [disc] = await Promise.all([battleDisc('handcut'), document.fonts.load('900 96px Archivo').catch(() => [])]);
    if (!this.disc) this.putOn(disc);
    this.revealing = true;
    document.documentElement.dataset.ready = '';
  }

  /* ---------- putting a record on ---------- */

  private async choose(id: CutId) {
    this.controls.mark(id);
    try {
      const disc = await battleDisc(id);
      if (this.controls.marked === id) this.putOn(disc);
    } catch {
      this.controls.say('That sound did not load. Check your connection.', true);
    }
  }

  private putOn(disc: Disc) {
    const swap = this.disc?.loop && disc.loop; // a sound of the same battle record: the needle stays where it is
    this.disc = disc;
    this.renderer.press(disc.groove);
    this.renderer.print(drawLabel({ title: disc.name, side: disc.side, note: disc.note }));
    this.engine.load(disc.sound, disc.loop);
    if (!swap) {
      this.resize();
      this.recut();
    }
    this.controls.show(disc);
  }

  /** Cuts the picture into the record again, from the edge to the label. */
  private recut() {
    this.reveal = 0;
    this.revealing = true;
  }

  /* ---------- starting to play ---------- */

  private async play(mode: Exclude<Mode, 'idle'>) {
    const button = $<HTMLButtonElement>(mode === 'hands' ? '#use-hands' : '#use-mouse');
    if (button.ariaBusy === 'true') return;
    button.ariaBusy = 'true';
    const note = $('#obi-note');
    note.classList.remove('bad');
    try {
      const started = this.engine.start(); // first, while the click still counts
      if (mode === 'hands') {
        note.textContent = 'Allow the camera when your browser asks. Your picture stays on this device.';
        await this.watch(button);
      }
      await started;
      fetchSound('beat').then(
        (sound) => this.engine.addBeat(sound),
        () => this.controls.say('The beat did not load. Check your connection.', true),
      );
      for (const { id } of CUTS) void fetchSound(id).catch(() => undefined);
      this.engine.power(this.motor);
      if (this.disc) this.engine.load(this.disc.sound, this.disc.loop, (this.idleTurns % 1) * TURN);
      this.mode = mode;
      document.body.dataset.mode = mode;
      this.recut();
      this.controls.beat(true);
      this.coach.start(mode);
      this.canvas.focus({ preventScroll: true });
      note.textContent = 'Your picture stays on this device. Nothing is uploaded, ever.';
      void this.stayAwake();
    } catch (error) {
      if (!(error instanceof CameraProblem)) console.error(error);
      note.textContent =
        error instanceof CameraProblem ? error.message : 'Could not start the sound. Reload the page to try again.';
      note.classList.add('bad');
    } finally {
      button.ariaBusy = null;
    }
  }

  /** Camera and hand tracker, with the button filling up while the tracker arrives. */
  private async watch(button: HTMLElement) {
    const tracker = this.eyes();
    const timer = setInterval(() => button.style.setProperty('--done', `${Math.round(tracker.progress * 100)}%`), 60);
    try {
      await tracker.open(!this.plain && !new URLSearchParams(location.search).has('cpu'));
    } finally {
      clearInterval(timer);
      button.style.removeProperty('--done');
    }
  }

  private eyes() {
    this.tracker ??= new Tracker(
      (look) => this.look(look),
      () => this.picture(),
      (mask) => this.renderer.mask(mask),
      () => {
        this.gestures.release();
        this.steer();
        this.controls.say('The camera stopped. Reload the page to use your hands again.', true);
      },
    );
    return this.tracker;
  }

  private picture() {
    const video = this.tracker?.video;
    if (!video?.videoWidth || this.mode === 'idle') return;
    this.aspect = video.videoWidth / video.videoHeight;
    this.renderer.picture(video, this.aspect, now(), (this.tracker?.interval ?? 33) / 1000);
  }

  private look({ taken, hands }: Look) {
    const seen = hands.map(({ points: raw, solid }) => {
      const points = new Float32Array(42);
      for (let i = 0; i < 21; i++) {
        const [x, y] = toPage(this.layout, this.aspect, raw[i * 2], raw[i * 2 + 1]);
        points[i * 2] = x;
        points[i * 2 + 1] = y;
      }
      return { points, solid };
    });
    this.gestures.update(seen, taken);
    this.steer();
    this.meter.look(now() - taken + this.engine.delay, this.tracker);
  }

  private async stayAwake() {
    try {
      await navigator.wakeLock?.request('screen');
    } catch {
      // only a nicety
    }
  }

  /* ---------- hands to record ---------- */

  /** Sends the hand's latest movement to the deck. Called for every camera picture and every frame on the screen. */
  private steer() {
    const t = now();
    let grip: Grip = this.pointer.grip(t);
    if (!grip.on && this.mode === 'hands') grip = this.gestures.grip(t + Math.min(0.03, this.engine.delay));
    if (!grip.on && this.nudge) {
      this.nudged += this.nudge * this.frame * 1.6;
      grip = { on: true, offset: this.nudged, speed: this.nudge * 1.6, bend: 0 };
    }
    if (grip.on !== this.gripping) {
      this.gripping = grip.on;
      this.engine.hold(grip.on);
      this.canvas.classList.toggle('held', grip.on);
    }
    if (grip.on) this.engine.move(grip.offset, grip.speed, grip.bend);
    const cut = this.gestures.cut || this.pointer.cut || this.keyCut;
    if (cut !== this.cutSent) {
      this.cutSent = cut;
      if (cut) this.cuts++;
      this.engine.cut(!cut);
    }
    if (this.gestures.filter !== this.filterSent) {
      this.filterSent = this.gestures.filter;
      this.engine.filter(this.filterSent);
    }
  }

  /* ---------- drawing ---------- */

  private resize() {
    const box = this.canvas.getBoundingClientRect();
    const turns = this.disc?.loop === false ? this.disc.turns : undefined;
    this.layout = layOut(Math.max(2, box.width), Math.max(2, box.height), turns, this.covered);
    const { x, y, outer, height } = this.layout;
    this.renderer.resize(this.layout);
    this.gestures.place({ x, y, radius: outer, height });
    this.pointer.place({ x, y, radius: outer });
  }

  /** Keeps the record in the middle of what the paper band leaves free, and glides to the middle when it goes. */
  private centre(dt: number, snap = false) {
    const { cover, covered } = this;
    if (this.mode === 'idle') {
      const band = $('#obi').getBoundingClientRect();
      const below = band.width > innerWidth * 0.95;
      cover.left = below ? 0 : band.right;
      cover.bottom = below ? band.height : 0;
    } else cover.left = cover.bottom = 0;
    const k = snap ? 1 : 1 - Math.exp(-dt / 0.22);
    const before = covered.left + covered.bottom;
    covered.left += (cover.left - covered.left) * k;
    covered.bottom += (cover.bottom - covered.bottom) * k;
    if (Math.abs(covered.left - cover.left) < 0.3) covered.left = cover.left;
    if (Math.abs(covered.bottom - cover.bottom) < 0.3) covered.bottom = cover.bottom;
    if (snap || before !== covered.left + covered.bottom) this.resize();
  }

  /** Before anyone plays: the record turns by itself, and now and then a hand shows what can be done with it. */
  private wait(dt: number): DemoMoment | undefined {
    if (this.calm.matches) {
      this.idleRate = 0;
      return undefined;
    }
    this.waited += dt;
    const moment = this.mode === 'idle' && this.reveal >= 1 ? demo(this.waited, this.layout) : undefined;
    if (moment?.held) {
      this.idleTurns += moment.turned - this.idleHeld;
      this.idleRate = dt > 0 ? ((moment.turned - this.idleHeld) * TURN) / dt : 0;
    } else {
      this.idleRate += (1 - this.idleRate) * (1 - Math.exp(-dt / 0.09));
      this.idleTurns += (this.idleRate * dt) / TURN;
    }
    this.idleHeld = moment?.turned ?? 0;
    return moment;
  }

  private tick(time: number) {
    requestAnimationFrame((t) => this.tick(t / 1000));
    const dt = clamp(time - this.last, 0, 0.1);
    this.last = time;
    this.frame += (dt - this.frame) * 0.1;
    if (document.hidden) return;
    this.pace(dt);
    this.centre(dt);
    this.steer();

    const playing = this.mode !== 'idle' && this.engine.running;
    const deck = this.engine.now();
    const shown = playing ? undefined : this.wait(dt);
    const turns = playing ? deck.turns : this.idleTurns;
    const rate = playing ? deck.rate : this.idleRate;

    if (this.mode !== 'hands') {
      const beat = playing ? deck.pos / BEAT : (this.idleTurns * TURN) / BEAT;
      if (this.idle.paint(beat, this.layout, shown?.picture))
        this.renderer.picture(this.idle.canvas, this.idle.aspect, now(), shown?.picture ? 0.01 : 0.08);
    }

    // holding the record holds time: the portrait falls behind, and catches up when it is let go
    if (playing && this.gripping && this.mode === 'hands') this.lag = clamp(this.lag + (1 - rate) * dt, 0, PULL_BACK);
    else this.lag *= Math.exp(-dt / 0.28);

    const loud = playing ? deck.gate : 1;
    const ease = 1 - Math.exp(-dt / 0.12);
    this.wobble += ((0.1 + 0.14 * loud) * Math.min(1, 0.35 + Math.abs(rate)) - this.wobble) * ease;
    this.glow += (Math.min(1, Math.abs(rate) * 0.9 + 0.1) * (0.25 + 0.75 * loud) - this.glow) * ease;
    if (this.revealing) {
      this.reveal = Math.min(1, this.reveal + dt / 2.1);
      if (this.reveal >= 1) this.revealing = false;
    }

    const hands: DrawnHand[] =
      this.mode === 'hands'
        ? this.gestures.hands.map((h) => ({
            points: h.points,
            size: h.pose.size,
            hot: h.role === 'record',
            strength: h.closed || h.pinched ? 1 : 0.5,
          }))
        : shown?.hand
          ? [shown.hand]
          : [];
    this.odd = !this.odd;
    const frame: Frame = {
      turns,
      needle: needleAt(this.layout, turns),
      glow: this.glow,
      wobble: this.wobble,
      reveal: this.reveal * this.reveal * (3 - 2 * this.reveal),
      lagMiddle: this.mode === 'hands' ? 0.2 : 0,
      lagAll: this.lag,
      hands,
      now: now(),
    };
    if (!this.plain || this.odd) this.renderer.draw(frame);

    if (playing)
      this.coach.watch(
        { held: this.gripping, rate, cut: this.cutSent, cuts: this.cuts, hands: this.gestures.hands.length },
        dt,
      );
    this.meter.frame(dt, this.renderer.ratio, this.engine, this.tracker);
    const busy =
      this.gripping || time - this.touched < 4 || this.coach.active || this.clip.open || this.mode === 'idle';
    document.body.toggleAttribute('data-quiet', !busy && this.mode === 'hands' && time > 10);
  }

  private get sharpest() {
    return this.plain ? 0.55 : Math.min(window.devicePixelRatio || 1, 2);
  }

  private get coarsest() {
    return this.plain ? 0.35 : 0.55;
  }

  /** Fewer pixels for a slow computer, more again when it has room. */
  private pace(dt: number) {
    if (this.reveal < 1 || dt === 0 || this.clip.recording) return; // a film cannot change its size half-way
    this.slow = dt > 0.0215 ? this.slow + dt : Math.max(0, this.slow - dt * 2);
    this.fast = dt < 0.0175 ? this.fast + dt : 0;
    const { renderer } = this;
    if (this.slow > 1.2 && renderer.ratio > this.coarsest) {
      renderer.ratio = Math.max(this.coarsest, renderer.ratio * 0.82);
      this.slow = this.fast = 0;
      this.resize();
    } else if (this.fast > 12 && renderer.ratio < this.sharpest) {
      renderer.ratio = Math.min(this.sharpest, renderer.ratio * 1.12);
      this.fast = 0;
      this.resize();
    }
  }

  /* ---------- mouse, touch and keys ---------- */

  private listen() {
    const hands = $('#use-hands');
    hands.addEventListener('click', () => void this.play('hands'));
    // whoever reaches for the button will need the tracker, so start fetching it
    for (const near of ['pointerenter', 'focus'] as const)
      hands.addEventListener(
        near,
        () =>
          void this.eyes()
            .prepare()
            .catch(() => undefined),
        { once: true },
      );
    $('#use-mouse').addEventListener('click', () => void this.play('mouse'));
    const { canvas, pointer } = this;
    const at = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top, e.timeStamp / 1000] as const;
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (this.mode === 'idle') {
        void this.play('mouse');
        return;
      }
      if (e.button) return;
      canvas.setPointerCapture(e.pointerId);
      pointer.down(e.pointerId, ...at(e));
      this.steer();
    });
    canvas.addEventListener('pointermove', (e) => {
      this.touched = this.last;
      if (!pointer.held) return;
      for (const each of e.getCoalescedEvents?.() ?? []) pointer.move(e.pointerId, ...at(each));
      pointer.move(e.pointerId, ...at(e));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      canvas.addEventListener(type, (e) => {
        pointer.up(e.pointerId);
        this.steer();
      });
    // whoever clicks a button goes on playing, so the keys go back to the record; whoever got there by key stays there
    for (const bar of ['#top', '#controls'])
      $(bar).addEventListener('click', (e) => {
        if (e.detail && !document.querySelector('dialog[open]')) canvas.focus({ preventScroll: true });
      });
    for (const panel of document.querySelectorAll('dialog'))
      panel.addEventListener('close', () => canvas.focus({ preventScroll: true }));
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => {
      this.keyCut = false;
      this.nudge = 0;
    });
    document.addEventListener('visibilitychange', () => {
      if (this.mode === 'idle') return;
      if (document.hidden) void this.engine.suspend();
      else {
        void this.engine.start();
        void this.stayAwake();
      }
    });
  }

  private key(e: KeyboardEvent, down: boolean) {
    if (this.mode === 'idle' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const onButton = (e.target as HTMLElement).closest('button, input, a');
    const { code } = e;
    if (code === 'Space') {
      if (onButton) return;
      e.preventDefault();
      this.keyCut = down;
      this.steer();
    } else if (code === 'ArrowLeft' || code === 'ArrowRight') {
      e.preventDefault();
      if (down && !this.nudge) this.nudged = 0;
      this.nudge = down ? (code === 'ArrowRight' ? 1 : -1) : 0;
      this.steer();
    } else if (down && !e.repeat) {
      this.touched = this.last;
      const n = Number(e.key);
      if (n >= 1 && n <= CUTS.length) void this.choose(CUTS[n - 1].id);
      else if (code === 'KeyB') this.controls.beat(!this.engine.beat);
      else if (code === 'KeyM') {
        this.motor = !this.motor;
        this.engine.power(this.motor);
      } else if (code === 'KeyC') void this.clip.toggle();
      else if (code === 'KeyP') this.meter.toggle();
      else if (code === 'KeyF') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.().catch(() => undefined);
      }
    }
  }
}
