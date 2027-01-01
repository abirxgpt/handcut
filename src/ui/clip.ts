import { $ } from './dom';

const LONGEST = 20; // seconds
const KINDS = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];

/** Records the screen and the sound into a file the player can post. It is made, kept and deleted on this device. */
export class Clip {
  private readonly button = $<HTMLButtonElement>('#clip');
  private readonly panel = $<HTMLDialogElement>('#clip-panel');
  private readonly video = $<HTMLVideoElement>('#clip-video');
  private recorder: MediaRecorder | undefined;
  private timer = 0;
  private url = '';
  private file: File | undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sound: () => MediaStream | undefined,
  ) {
    this.button.addEventListener('click', () => void this.toggle());
    $('#clip-share').addEventListener('click', () => void this.share());
    this.panel.addEventListener('close', () => this.forget());
    if (!('MediaRecorder' in window) || !canvas.captureStream) this.button.hidden = true;
  }

  get open() {
    return !!this.recorder || this.panel.open;
  }

  async toggle() {
    if (this.button.hidden) return;
    if (this.recorder) {
      this.recorder.stop();
      return;
    }
    const sound = this.sound();
    if (!sound) return;
    const mimeType = KINDS.find((k) => MediaRecorder.isTypeSupported(k));
    const stream = new MediaStream([...this.canvas.captureStream(60).getVideoTracks(), ...sound.getAudioTracks()]);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12e6, audioBitsPerSecond: 192e3 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    recorder.onstop = () => {
      clearInterval(this.timer);
      for (const track of stream.getVideoTracks()) track.stop();
      this.recorder = undefined;
      this.button.setAttribute('aria-pressed', 'false');
      this.label('Record a clip', 'Clip');
      if (parts.length) this.show(new Blob(parts, { type: recorder.mimeType }));
    };
    recorder.start(1000);
    this.recorder = recorder;
    this.button.setAttribute('aria-pressed', 'true');
    let left = LONGEST;
    const say = () => {
      this.label(`Stop, ${left} s left`, `Stop ${left}`);
      if (left-- <= 0) this.recorder?.stop();
    };
    say();
    this.timer = window.setInterval(say, 1000);
  }

  private label(long: string, short: string) {
    $('#clip span').textContent = long;
    this.button.dataset.short = short;
  }

  private show(blob: Blob) {
    const kind = blob.type.includes('mp4') ? 'mp4' : 'webm';
    this.file = new File([blob], `handcut.${kind}`, { type: blob.type.split(';')[0] });
    this.url = URL.createObjectURL(blob);
    this.video.src = this.url;
    const save = $<HTMLAnchorElement>('#clip-save');
    save.href = this.url;
    save.download = this.file.name;
    $('#clip-share').hidden = !navigator.canShare?.({ files: [this.file] });
    this.panel.showModal();
    void this.video.play().catch(() => undefined);
  }

  private async share() {
    if (!this.file) return;
    try {
      await navigator.share({ files: [this.file], title: 'Handcut', text: 'I played a record in the air.' });
    } catch {
      // closing the share sheet is not a problem
    }
  }

  private forget() {
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
    this.file = undefined;
  }
}
