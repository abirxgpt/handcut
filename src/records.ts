import { TURN } from './audio/core';
import { decode, type Sound } from './audio/engine';
import { type Groove, pressGroove } from './audio/groove';

/** A record on the deck: a battle record with one sound per turn, or the player's own song. */
export interface Disc {
  id: string;
  name: string;
  side: string;
  note: string;
  sound: Sound;
  groove: Groove;
  loop: boolean;
  turns: number;
}

/** The battle record. Each sound lasts one turn and begins at the tape on the label. */
export const CUTS = [
  { id: 'aah', name: 'Aah' },
  { id: 'oye', name: 'Oye' },
  { id: 'fresh', name: 'Fresh' },
  { id: 'handcut', name: 'Handcut' },
  { id: 'stab', name: 'Stab' },
  { id: 'drums', name: 'Drums' },
  { id: 'strings', name: 'Strings' },
] as const;
export type CutId = (typeof CUTS)[number]['id'];

const MAX_MINUTES = 12;
const MAX_MEGABYTES = 80;

const cache = new Map<string, Promise<Sound>>();
export function fetchSound(id: string): Promise<Sound> {
  let sound = cache.get(id);
  if (!sound) {
    sound = fetch(new URL(`audio/${id}.flac`, document.baseURI)).then(async (r) => {
      if (!r.ok) throw new Error(`audio/${id}.flac: ${r.status}`);
      return decode(await r.arrayBuffer());
    });
    sound.catch(() => cache.delete(id)); // so that a second try can succeed
    cache.set(id, sound);
  }
  return sound;
}

export async function battleDisc(id: CutId): Promise<Disc> {
  const sound = await fetchSound(id);
  const index = CUTS.findIndex((c) => c.id === id);
  return {
    id,
    name: CUTS[index].name,
    side: `A${index + 1}`,
    note: '100 BPM, 3 BEATS A TURN',
    sound,
    groove: pressGroove(sound.channels, sound.sampleRate, true),
    loop: true,
    turns: Number.POSITIVE_INFINITY,
  };
}

/** Why a file cannot be played, in words for the player. */
export class BadSong extends Error {}

/** The player's own song. It is read here on the page and goes nowhere else. */
export async function ownDisc(file: File): Promise<Disc> {
  if (file.size > MAX_MEGABYTES * 1e6) throw new BadSong(`That file is over ${MAX_MEGABYTES} MB. Try an MP3 of it.`);
  let sound: Sound;
  try {
    sound = await decode(await file.arrayBuffer());
  } catch {
    throw new BadSong('That file could not be read as music. Try an MP3, WAV, FLAC or M4A.');
  }
  const seconds = sound.channels[0].length / sound.sampleRate;
  if (seconds < 1) throw new BadSong('That song is shorter than a second.');
  if (seconds > MAX_MINUTES * 60)
    throw new BadSong(`That one runs over ${MAX_MINUTES} minutes. A record side is shorter.`);
  const minutes = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  return {
    id: 'own',
    name: file.name.replace(/\.[a-z0-9]{2,5}$/i, '').replaceAll('_', ' '),
    side: 'B',
    note: `${minutes}, ${Math.round(seconds / TURN)} TURNS`,
    sound,
    groove: pressGroove(sound.channels, sound.sampleRate, false),
    loop: false,
    turns: seconds / TURN,
  };
}
