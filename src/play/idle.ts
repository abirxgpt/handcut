import { fit, type Layout } from '../view/layout';
import type { HandPicture } from './demo';

const WIDTH = 448;
const HEIGHT = 336;

/** idle.webp: a toy of the maker, filmed for two bars and nodding to the beat. */
const TOY = { frames: 40, columns: 8, cell: 200, beats: 8 };
/** hand.webp: a hand closing, eight pictures side by side, each 3.4 hands wide with the palm a little below the middle. */
const HAND = { frames: 8, cell: 200, across: 3.4, middle: 0.56 };

const sheet = (file: string) => {
  const image = new Image();
  image.src = new URL(file, document.baseURI).href;
  const ready = { image, done: false };
  image.decode().then(
    () => {
      ready.done = true;
    },
    () => undefined, // without it the record is simply empty
  );
  return ready;
};

/** Who is on the record before a camera is. */
export class IdlePortrait {
  readonly canvas = document.createElement('canvas');
  readonly aspect = WIDTH / HEIGHT;
  private readonly toy = sheet('idle.webp');
  private readonly hand = sheet('hand.webp');
  private shown = '';

  constructor() {
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
  }

  /** Draws the picture for a moment of the beat, above the label. Returns false if nothing changed since the last time. */
  paint(beat: number, layout: Layout, hand?: HandPicture): boolean {
    if (!this.toy.done) return false;
    const { frames, columns, cell, beats } = TOY;
    const i = Math.floor((((beat % beats) + beats) % beats) * (frames / beats));
    const { x, y, width, height, label } = layout;
    const f = fit(layout, this.aspect);
    const shown = [
      i,
      x,
      y,
      width,
      height,
      hand && [hand.x, hand.y, hand.shut, hand.there].map((v) => v.toFixed(2)),
    ].join();
    if (shown === this.shown) return false;
    this.shown = shown;
    const c = this.canvas.getContext('2d');
    if (!c) return false;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#000';
    c.fillRect(0, 0, WIDTH, HEIGHT);

    // from now on in pixels of the page; the page mirrors every picture, so this one is mirrored beforehand
    const k = (Math.abs(f.scaleX) * WIDTH) / width;
    c.setTransform(-k, 0, 0, k, WIDTH * f.x, HEIGHT * f.y);
    const size = Math.min((y - label * 1.25) / 0.56, width / 0.92); // he fits between the label and the top, and the sides
    c.drawImage(
      this.toy.image,
      (i % columns) * cell,
      Math.floor(i / columns) * cell,
      cell,
      cell,
      x - size * 0.45,
      y - size * 0.8,
      size,
      size,
    );
    if (hand && this.hand.done) {
      const side = hand.size * HAND.across;
      c.globalAlpha = hand.there;
      c.translate(hand.x, hand.y);
      c.rotate(hand.tilt);
      // the black around the hand is dropped, so that it can pass in front of him
      c.globalCompositeOperation = 'lighten';
      c.drawImage(
        this.hand.image,
        Math.round(hand.shut * (HAND.frames - 1)) * HAND.cell,
        0,
        HAND.cell,
        HAND.cell,
        -side / 2,
        -side * HAND.middle,
        side,
        side,
      );
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    return true;
  }
}
