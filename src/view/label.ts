import { COLOURS } from './renderer';

const SIZE = 1024;
const MIDDLE = SIZE / 2;
/** The label is this part of the picture; the rest is the smooth ring around it. */
const DISC = MIDDLE / 1.42;

export interface LabelText {
  title: string;
  side: string;
  note: string;
}

/** Cuts a long song name so that it fits the label. */
function shorten(c: CanvasRenderingContext2D, text: string, width: number) {
  if (c.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 3 && c.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1).trimEnd();
  return `${cut}…`;
}

/** Writes along a circle, letter by letter. */
function around(c: CanvasRenderingContext2D, text: string, radius: number, start: number, spacing: number) {
  let a = start;
  for (const letter of text) {
    const w = (c.measureText(letter).width + spacing) / radius;
    c.save();
    c.rotate(a + w / 2);
    c.fillText(letter, 0, -radius);
    c.restore();
    a += w;
  }
}

/** The paper in the middle of the record, and what is scratched into the smooth ring around it. */
export function drawLabel({ title, side, note }: LabelText): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  if (!c) return canvas;
  const font = (px: number, weight = 800, width = 112) => {
    c.font = `${weight} ${px}px Archivo, sans-serif`;
    // not every browser knows this one yet; without it the letters are a little narrower
    (c as CanvasRenderingContext2D & { fontStretch?: string }).fontStretch = width > 110 ? 'expanded' : 'normal';
  };
  c.translate(MIDDLE, MIDDLE);

  // hand-scratched messages in the run-out ring, as on real records
  c.fillStyle = 'rgba(242, 239, 230, 0.34)';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  font(21, 500, 100);
  around(c, 'HC-001-A    CUT BY HAND, IN THE AIR', DISC * 1.19, -2.4, 5);
  around(c, 'ONE LINE, ONE SONG, ONE OF YOU', DISC * 1.19, 0.72, 5);

  c.beginPath();
  c.arc(0, 0, DISC, 0, Math.PI * 2);
  c.fillStyle = COLOURS.hot;
  c.fill();
  c.strokeStyle = 'rgba(11, 11, 13, 0.55)';
  c.lineWidth = 3;
  for (const r of [0.93, 0.9]) {
    c.beginPath();
    c.arc(0, 0, DISC * r, 0, Math.PI * 2);
    c.stroke();
  }

  c.fillStyle = COLOURS.black;
  font(74, 900);
  c.fillText('HANDCUT', 0, -DISC * 0.44);
  font(34, 700);
  c.fillText(shorten(c, title.toUpperCase(), DISC * 1.25), 0, DISC * 0.42);
  font(27, 600, 100);
  c.fillText(note, 0, DISC * 0.57);
  c.textAlign = 'left';
  font(54, 900);
  c.fillText(side, -DISC * 0.8, 0);
  c.textAlign = 'center';
  font(27, 600, 100);
  c.fillText('33⅓', DISC * 0.34, -DISC * 0.1);

  // the strip of tape DJs use to see where a sound begins
  c.fillStyle = COLOURS.bone;
  c.fillRect(DISC * 0.3, -11, DISC * 0.7, 22);

  c.beginPath();
  c.arc(0, 0, DISC * 0.085, 0, Math.PI * 2);
  c.fillStyle = COLOURS.black;
  c.fill();
  c.beginPath();
  c.arc(0, 0, DISC * 0.05, 0, Math.PI * 2);
  c.fillStyle = '#8d8a83';
  c.fill();
  return canvas;
}
