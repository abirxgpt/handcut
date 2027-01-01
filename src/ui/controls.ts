import type { Engine } from '../audio/engine';
import { BadSong, CUTS, type CutId, type Disc, ownDisc } from '../records';
import { $ } from './dom';

interface Actions {
  cut: (id: CutId) => void;
  disc: (disc: Disc) => void;
  clip: () => void;
  problem: (text: string) => void;
}

/** The row of buttons, dropping a song on the page, and the help. */
export class Controls {
  marked: CutId | 'own' = 'handcut';
  private readonly status = $('#status');
  private readonly buttons = new Map<CutId, HTMLButtonElement>();
  private readonly beatButton = $<HTMLButtonElement>('#beat');
  private readonly song = $('#song');
  private timer = 0;

  constructor(
    private readonly engine: Engine,
    private readonly actions: Actions,
  ) {
    for (const { id, name } of CUTS) {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
      button.addEventListener('click', () => actions.cut(id));
      this.buttons.set(id, button);
      $('#cuts').append(button);
    }
    this.mark('handcut');
    this.beatButton.addEventListener('click', () => this.beat(!engine.beat));
    const help = $<HTMLDialogElement>('#help-panel');
    $('#help').addEventListener('click', () => help.showModal());
    help.addEventListener('click', (e) => {
      if (e.target === help) help.close(); // a click beside the paper
    });
    const input = $<HTMLInputElement>('#song-file');
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.read(file);
    });
    this.listenForDrops();
  }

  mark(id: CutId | 'own') {
    this.marked = id;
    for (const [each, button] of this.buttons) button.setAttribute('aria-pressed', String(each === id));
    this.song.classList.toggle('on', id === 'own');
  }

  beat(on: boolean) {
    this.engine.beat = on;
    this.beatButton.setAttribute('aria-pressed', String(on));
  }

  show(disc: Disc) {
    this.mark(disc.id as CutId | 'own');
    if (disc.id === 'own') this.beat(false); // the song brings its own
  }

  say(text: string, stay = false) {
    clearTimeout(this.timer);
    this.status.textContent = text;
    this.timer = window.setTimeout(
      () => {
        this.status.textContent = '';
      },
      stay ? 6000 : 2500,
    );
  }

  private async read(file: File) {
    this.say('Cutting your record…', true);
    try {
      const disc = await ownDisc(file);
      this.actions.disc(disc);
      this.say(disc.name);
    } catch (error) {
      if (!(error instanceof BadSong)) console.error(error);
      this.actions.problem(error instanceof BadSong ? error.message : 'That file could not be read.');
    }
  }

  private listenForDrops() {
    const sign = $('#drop');
    const wanted = (e: DragEvent) => document.body.dataset.mode !== 'idle' && !!e.dataTransfer?.types.includes('Files');
    addEventListener('dragover', (e) => {
      e.preventDefault();
      sign.hidden = !wanted(e);
    });
    addEventListener('dragleave', (e) => {
      if (!e.relatedTarget) sign.hidden = true;
    });
    addEventListener('drop', (e) => {
      e.preventDefault();
      sign.hidden = true;
      const file = e.dataTransfer?.files[0];
      if (wanted(e) && file) void this.read(file);
    });
  }
}
