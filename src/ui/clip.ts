import { $ } from './dom';

const LONGEST = 20; // seconds
// MP4 first, because phones and social apps want it. The exact H.264 profile is left to the browser: naming one that is too
// small for the picture gives a clip with sound and no picture, and not a word of complaint.
const KINDS = [
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1.64002A,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm',
  'video/mp4',
];

/** Records the screen and the sound into a file the player can post. It is made, kept and deleted on this device. */
export class Clip {
  private readonly button = $<HTMLButtonElement>('#clip');
  private readonly panel = $<HTMLDialogElement>('#clip-panel');
  private readonly video = $<HTMLVideoElement>('#clip-video');
  private recorder: MediaRecorder | undefined;
  private awake = false;
  private waking = false;
  private timer = 0;
  private url = '';
  private file: File | undefined;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sound: () => MediaStream | undefined,
    private readonly say: (text: string) => void,
  ) {
    this.button.addEventListener('click', () => void this.toggle());
    $('#clip-share').addEventListener('click', () => void this.share());
    this.panel.addEventListener('close', () => this.forget());
    this.video.addEventListener('loadeddata', () => {
      if (this.video.videoWidth) return;
      this.panel.close(); // some computers need a second or two before the first picture is in
      this.say('That clip was too short to catch a picture. Record a little longer.');
    });
    if (!('MediaRecorder' in window) || !canvas.captureStream) this.button.hidden = true;
  }

  get recording() {
    return !!this.recorder;
  }

  get open() {
    return this.recording || this.panel.open;
  }

  async toggle() {
    if (this.button.hidden || this.waking) return;
    if (this.recorder) {
      this.recorder.stop();
      return;
    }
    const sound = this.sound();
    if (!sound) return;
    const mimeType = KINDS.find((k) => MediaRecorder.isTypeSupported(k));
    await this.wake(mimeType);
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

  /**
   * The video encoder takes a moment to start the first time, longer on a slow computer. If the sound is there first, the
   * browser leaves the picture out of the whole clip. So it is woken with a silent recording that is thrown away.
   */
  private async wake(mimeType: string | undefined) {
    if (this.awake) return;
    this.waking = true;
    this.label('Getting ready', 'Wait');
    const stream = new MediaStream(this.canvas.captureStream(60).getVideoTracks());
    const recorder = new MediaRecorder(stream, { mimeType });
    await new Promise<void>((done) => {
      recorder.ondataavailable = ({ data }) => {
        if (data.size) done();
      };
      recorder.onerror = () => done();
      recorder.start(100);
      setTimeout(done, 9000);
    });
    if (recorder.state !== 'inactive') recorder.stop();
    for (const track of stream.getTracks()) track.stop();
    this.awake = true;
    this.waking = false;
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
