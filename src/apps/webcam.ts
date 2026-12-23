import type { AppCtx, AppInstance, Command } from '../core/apps';
import { adjustPanel } from '../core/adjust';
import { Chain, Fx, SOUND_LOOKS } from '../core/audio';
import { clone, defaults, Develop, Engine, isNeutral, solveWb } from '../core/engine';
import { art } from '../core/icons';
import { encodeCanvas, loadPicture, thumb } from '../core/images';
import { desktop, Encoder, ffmpeg, FileRef, keepPath, load, pickFiles, refFromBlob, refFromPath, saveAs, store, writePath } from '../core/platform';
import { dragRefs, sendMenu, sendTo, shelf } from '../core/shelf';
import { btn, clamp, dialog, fail, fill, h, icon, resizer, section, segmented, select, slider, time, toast, toggle } from '../core/ui';
import { Keyer } from './film-render';

type Scene = 'cam' | 'screen' | 'pip' | 'side' | 'two';
interface Options {
  scene: Scene;
  size: string;
  fps: number;
  mirror: boolean;
  corner: number;
  pip: number;
  round: 'circle' | 'soft' | 'square';
  count: number;
  quality: 'good' | 'high' | 'max';
  format: 'mp4' | 'prores';
  key: { on: boolean; color: string; tol: number; soft: number; spill: number };
  look: string;
  mic: string;
  cam: string;
  cam2: string;
  gain: number;
  hear: boolean;
  title: string;
  sub: string;
  showTitle: boolean;
  back: string;
}
const START: Options = {
  scene: 'cam',
  size: '1920x1080',
  fps: 30,
  mirror: true,
  corner: 3,
  pip: 26,
  round: 'circle',
  count: 3,
  quality: 'high',
  format: 'mp4',
  key: { on: false, color: '#1fae3a', tol: 40, soft: 20, spill: 70 },
  look: 'clean',
  mic: '',
  cam: '',
  cam2: '',
  gain: 100,
  hear: false,
  title: '',
  sub: '',
  showTitle: false,
  back: '#11151a',
};
const canScreen = !!desktop || !!navigator.mediaDevices?.getDisplayMedia;
const SCENES: [Scene, string, string][] = (
  [
    ['cam', 'Camera', 'user-round'],
    ['screen', 'Screen', 'monitor'],
    ['pip', 'Screen and camera', 'picture-in-picture-2'],
    ['side', 'Side by side', 'columns-2'],
    ['two', 'Two cameras', 'users-round'],
  ] as [Scene, string, string][]
).filter(([id]) => canScreen || id === 'cam');
const SIZES = [
  ['1280x720', '720p'],
  ['1920x1080', 'Full HD'],
  ['2560x1440', '1440p'],
  ['3840x2160', '4K'],
  ['1080x1920', 'Phone, upright'],
  ['1080x1080', 'Square'],
];
const BITS = { good: 0.08, high: 0.16, max: 0.4 };

export default function mount(ctx: AppCtx): AppInstance {
  return new Webcam(ctx);
}

/** One live picture source with the video element that plays it. */
class Feed {
  video = h('video', { muted: true, playsInline: true, autoplay: true });
  stream: MediaStream | null = null;
  async use(s: MediaStream, ended: () => void) {
    this.stop();
    this.stream = s;
    this.video.srcObject = s;
    s.getVideoTracks()[0]?.addEventListener('ended', ended);
    await this.video.play().catch(() => {});
  }
  get on() {
    return !!this.stream && this.video.videoWidth > 0;
  }
  get w() {
    return this.video.videoWidth;
  }
  get h() {
    return this.video.videoHeight;
  }
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}

class Webcam implements AppInstance {
  o: Options = { ...START, ...load<Partial<Options>>('webcam', {}) };
  dev: Develop = { ...defaults(), ...load<Partial<Develop>>('webcam.dev', {}) };
  cam = new Feed();
  cam2 = new Feed();
  screen = new Feed();
  canvas = h('canvas', { class: 'wc-canvas' });
  private x = this.canvas.getContext('2d', { alpha: false })!;
  private engine: Engine | null = null;
  private keyer: Keyer | null = null;
  private backPic: ImageBitmap | null = null;
  private audio: AudioContext | null = null;
  private mic: { stream: MediaStream; src: MediaStreamAudioSourceNode } | null = null;
  private sys: MediaStreamAudioSourceNode | null = null;
  private inGain!: GainNode;
  private chain!: Chain;
  private mix!: GainNode;
  private hear!: GainNode;
  private out!: MediaStreamAudioDestinationNode;
  private an!: AnalyserNode;
  private meter = h('i');
  private raf = 0;
  private lastDraw = 0;
  private rec: { mr: MediaRecorder; t0: number; lost: number; pausedAt: number; stop: () => Promise<FileRef | null> } | null = null;
  private busy_ = false;
  private taken: FileRef[] = [];
  private devices: MediaDeviceInfo[] = [];
  private stage = h('div', { class: 'wc-stage' });
  private hello: HTMLElement;
  private count = h('div', { class: 'wc-count num', hidden: true });
  private clock = h('span', { class: 'num wc-clock' }, '0:00');
  private recB: HTMLButtonElement;
  private pauseB: HTMLButtonElement;
  private shotB: HTMLButtonElement;
  private scenes = h('div', { class: 'wc-scenes', role: 'radiogroup', 'aria-label': 'Scene' });
  private tray = h('div', { class: 'wc-tray' });
  private panel = h('div');
  private prompter = h('div', { class: 'wc-prompt', hidden: true });
  private adj: ReturnType<typeof adjustPanel>;
  private picking = false;
  private lastSize = '';

  constructor(public ctx: AppCtx) {
    this.hello = h(
      'div',
      { class: 'wc-hello' },
      art('webcam-studio'),
      h('h2', null, 'Ready to record'),
      h('p', null, 'Your camera and microphone stay off until you turn them on.'),
      h(
        'div',
        { class: 'row' },
        btn('Turn on camera', () => void this.turnOn(), { kind: 'solid', cls: 'big' }),
        canScreen && btn('Record the screen', () => void this.pickScreen('screen'), { cls: 'big' }),
      ),
    );
    this.adj = adjustPanel({
      get: () => this.dev,
      set: (d, done) => {
        this.dev = clone(d);
        if (done) {
          store('webcam.dev', this.dev);
          this.adj.sync();
        }
      },
      engine: () => this.eng(),
      pickWb: () => this.pick('wb'),
      parts: ['looks', 'light', 'color', 'detail', 'curve', 'grade', 'effects'],
    });
    this.recB = h(
      'button',
      { type: 'button', class: 'recb wc-rec', 'aria-label': 'Record', 'data-tip': 'Record  R', onclick: () => void this.toggleRec() },
      h('i'),
    ) as HTMLButtonElement;
    this.pauseB = btn('Pause', () => this.pause(), { icon: 'pause', iconOnly: true, cls: 'wc-side' });
    this.shotB = btn('Take a photo', () => void this.photo(), { icon: 'camera', iconOnly: true, key: 'P', cls: 'wc-side' });
    const side = h('aside', { class: 'side' });
    side.append(resizer(side, 'right', 260, 460), h('div', { class: 'side-in' }, this.panel, this.adj.el));
    this.stage.append(this.canvas, this.prompter, this.count, this.hello);
    this.stage.addEventListener('click', (e) => this.picked(e));
    ctx.root.append(
      h(
        'div',
        { class: 'wc' },
        h(
          'div',
          { class: 'wc-main' },
          this.stage,
          h(
            'div',
            { class: 'wc-bar' },
            this.scenes,
            h('div', { class: 'wc-ctl' }, this.shotB, this.recB, this.pauseB, this.clock),
            h('div', { class: 'wc-level', 'data-tip': 'Sound level' }, icon('mic'), h('span', null, this.meter)),
          ),
        ),
        side,
      ),
    );
    this.stage.append(this.tray);
    ctx.bar.append(
      h('span', { class: 'grow' }),
      btn('Teleprompter', () => this.promptDialog(), { icon: 'scroll-text', iconOnly: true }),
      btn('Turn everything off', () => this.off(), { icon: 'power', iconOnly: true }),
    );
    this.setPro(ctx.pro);
    this.drawScenes();
    this.drawPanel();
    this.sync();
    navigator.mediaDevices?.addEventListener('devicechange', this.scan);
    const tick = (t: number) => {
      this.raf = requestAnimationFrame(tick);
      this.tick(t);
    };
    this.raf = requestAnimationFrame(tick);
  }

  // ---------- Sources ----------
  private eng() {
    return (this.engine ??= new Engine(new OffscreenCanvas(16, 16)));
  }
  private save() {
    store('webcam', this.o);
  }
  private scan = async () => {
    this.devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    this.drawPanel();
  };
  get size(): [number, number] {
    const [w, ht] = this.o.size.split('x').map(Number);
    return [w, ht];
  }

  async turnOn() {
    try {
      await this.openCam(this.cam, this.o.cam);
    } catch (e) {
      this.why('camera', e);
    }
    try {
      await this.openMic();
    } catch (e) {
      this.why('microphone', e);
    }
    if (this.o.scene === 'two') await this.openCam(this.cam2, this.o.cam2, true).catch((e) => this.why('second camera', e));
    if (this.o.scene === 'screen' && this.cam.on) this.setScene('cam');
    await this.scan();
    this.sync();
  }
  private why(what: string, e: unknown) {
    const n = (e as Error)?.name;
    const text =
      n === 'NotFoundError' || n === 'OverconstrainedError'
        ? `No ${what} was found. Plug one in and try again.`
        : n === 'NotAllowedError'
          ? `ProPixel Studio is not allowed to use the ${what}. Allow it in your system's privacy settings.`
          : n === 'NotReadableError'
            ? `Another app is using the ${what}. Close it and try again.`
            : `The ${what} could not start. ${(e as Error)?.message ?? ''}`;
    console.info(what, e);
    toast(text, { kind: 'bad', ms: 9000 });
  }
  private async openCam(f: Feed, id: string, other = false) {
    const [w, ht] = this.size,
      up = ht > w;
    if (other && !id) {
      const used = this.cam.stream?.getVideoTracks()[0]?.getSettings().deviceId;
      id = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput' && d.deviceId !== used)?.deviceId ?? '';
      if (!id) throw new DOMException('', 'NotFoundError');
    }
    const v: MediaTrackConstraints = {
      width: { ideal: up ? ht : w },
      height: { ideal: up ? w : ht },
      frameRate: { ideal: this.o.fps },
      ...(id ? { deviceId: { ideal: id } } : {}),
    };
    await f.use(await navigator.mediaDevices.getUserMedia({ video: v }), () => {
      f.stop();
      toast('The camera was disconnected.', { kind: 'bad' });
      this.sync();
    });
  }
  private graph() {
    if (this.audio) return this.audio;
    const c = (this.audio = new AudioContext({ latencyHint: 'interactive' }));
    this.inGain = c.createGain();
    this.chain = new Chain(c, this.fx());
    this.mix = c.createGain();
    this.hear = c.createGain();
    this.hear.gain.value = this.o.hear ? 1 : 0;
    this.out = c.createMediaStreamDestination();
    this.an = c.createAnalyser();
    this.an.fftSize = 1024;
    this.inGain.gain.value = this.o.gain / 100;
    this.inGain.connect(this.chain.in);
    this.chain.out.connect(this.mix);
    this.chain.out.connect(this.hear);
    this.hear.connect(c.destination);
    this.mix.connect(this.out);
    this.mix.connect(this.an);
    return c;
  }
  private fx(): Fx[] {
    return SOUND_LOOKS.find((l) => l.id === this.o.look)?.fx() ?? [];
  }
  private async openMic() {
    const c = this.graph(),
      raw = this.ctx.pro;
    this.closeMic();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(this.o.mic ? { deviceId: { ideal: this.o.mic } } : {}), echoCancellation: !raw, noiseSuppression: !raw, autoGainControl: !raw },
    });
    await c.resume();
    const src = c.createMediaStreamSource(stream);
    src.connect(this.inGain);
    this.mic = { stream, src };
  }
  private closeMic() {
    this.mic?.src.disconnect();
    this.mic?.stream.getTracks().forEach((t) => t.stop());
    this.mic = null;
  }

  async pickScreen(then: Scene) {
    try {
      let stream: MediaStream;
      if (desktop) {
        const list: { id: string; name: string; thumb: string }[] = await desktop.call('screens');
        if (!list.length)
          throw new Error(
            desktop.platform === 'darwin' ? 'Allow screen recording for ProPixel Studio in System Settings, under Privacy.' : 'No screen was found.',
          );
        const chosen = await new Promise<{ id: string; sound: boolean } | null>((ok) => {
          let sound = desktop!.platform === 'win32';
          let pick: { id: string; sound: boolean } | null = null;
          const d = dialog(
            'Choose what to record',
            [
              h(
                'div',
                { class: 'wc-screens' },
                list.map((s) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'choice',
                      onclick: () => {
                        pick = { id: s.id, sound };
                        d.close();
                      },
                    },
                    h('img', { src: s.thumb, alt: '' }),
                    h('span', null, s.name),
                  ),
                ),
              ),
              desktop!.platform === 'win32'
                ? toggle(
                    'Record the sound of the computer too',
                    () => sound,
                    (v) => (sound = v),
                  )
                : null,
            ],
            { wide: true, onClose: () => ok(pick) },
          );
        });
        if (!chosen) return;
        const m = (extra = {}) => ({ mandatory: { chromeMediaSource: 'desktop', ...extra } }),
          video = m({ chromeMediaSourceId: chosen.id, maxFrameRate: this.o.fps, maxWidth: 7680, maxHeight: 4320 });
        const ask = (audio: unknown) => navigator.mediaDevices.getUserMedia({ video, audio } as unknown as MediaStreamConstraints);
        stream = chosen.sound ? await ask(m()).catch(() => ask(false)) : await ask(false);
      } else stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: this.o.fps }, audio: true });
      await this.screen.use(stream, () => {
        this.screen.stop();
        this.sync();
      });
      this.sys?.disconnect();
      this.sys = null;
      if (stream.getAudioTracks().length) {
        const c = this.graph();
        await c.resume();
        this.sys = c.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
        this.sys.connect(this.mix);
      }
      this.setScene(then);
    } catch (e) {
      if ((e as Error)?.name !== 'NotAllowedError' || desktop) this.why('screen', e);
    }
  }
  off() {
    if (this.rec) {
      toast('Stop the recording first.');
      return;
    }
    [this.cam, this.cam2, this.screen].forEach((f) => f.stop());
    this.closeMic();
    this.sys?.disconnect();
    this.sys = null;
    this.sync();
  }

  // ---------- Picture ----------
  setScene(s: Scene) {
    this.o.scene = s;
    this.save();
    this.drawScenes();
    this.drawPanel();
    this.sync();
    if (s !== 'cam' && s !== 'two' && !this.screen.on && (this.cam.on || s === 'screen') && !this.screen.stream) void this.pickScreen(s);
    if (s === 'two' && this.cam.on && !this.cam2.on)
      void this.openCam(this.cam2, this.o.cam2, true)
        .then(() => this.sync())
        .catch((e) => this.why('second camera', e));
  }
  /** The camera picture after colour, green screen and mirroring. */
  private camPic(): { src: CanvasImageSource; w: number; h: number } | null {
    const f = this.cam;
    if (!f.on) return null;
    let src: CanvasImageSource = f.video,
      w = f.w,
      ht = f.h;
    if (!isNeutral(this.dev)) {
      const e = this.eng(),
        cv = e.canvas as OffscreenCanvas;
      if (cv.width !== w || cv.height !== ht) {
        cv.width = w;
        cv.height = ht;
      }
      e.setSource(f.video, w, ht, { video: true });
      e.render(this.dev, { w, h: ht, scale: 1, x: 0, y: 0 }, { time: performance.now() / 1000 });
      src = cv;
    }
    if (this.o.key.on) src = (this.keyer ??= new Keyer()).run(src as TexImageSource, w, ht, this.o.key);
    return { src, w, h: ht };
  }
  private cover(p: { src: CanvasImageSource; w: number; h: number }, x: number, y: number, w: number, ht: number, mirror = false, fit = false) {
    const g = this.x,
      k = fit ? Math.min(w / p.w, ht / p.h) : Math.max(w / p.w, ht / p.h),
      dw = p.w * k,
      dh = p.h * k;
    g.save();
    if (!fit) {
      g.beginPath();
      g.rect(x, y, w, ht);
      g.clip();
    }
    g.translate(x + w / 2, y + ht / 2);
    if (mirror) g.scale(-1, 1);
    g.drawImage(p.src, -dw / 2, -dh / 2, dw, dh);
    g.restore();
  }
  private feed(f: Feed) {
    return f.on ? { src: f.video as CanvasImageSource, w: f.w, h: f.h } : null;
  }
  paint() {
    const [W, H] = this.size,
      g = this.x,
      s = this.o.scene;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    g.imageSmoothingQuality = 'high';
    g.fillStyle = this.o.back;
    g.fillRect(0, 0, W, H);
    if (this.backPic && s !== 'screen') this.cover({ src: this.backPic, w: this.backPic.width, h: this.backPic.height }, 0, 0, W, H);
    const c = s === 'screen' ? null : this.camPic(),
      scr = this.feed(this.screen),
      m = this.o.mirror;
    if (s === 'cam' && c) this.cover(c, 0, 0, W, H, m);
    if ((s === 'screen' || s === 'pip') && scr) this.cover(scr, 0, 0, W, H, false, true);
    if (s === 'side' || s === 'two') {
      const b = s === 'side' ? scr : this.feed(this.cam2),
        tall = H > W,
        gap = Math.round(Math.min(W, H) * 0.012),
        a: [number, number, number, number] = tall ? [0, 0, W, (H - gap) / 2] : [0, 0, (W - gap) / 2, H],
        z: [number, number, number, number] = tall ? [0, (H + gap) / 2, W, (H - gap) / 2] : [(W + gap) / 2, 0, (W - gap) / 2, H];
      if (c) this.cover(c, ...a, m);
      if (b) this.cover(b, ...z, false, s === 'side');
    }
    if (s === 'pip' && c) {
      const pad = Math.round(Math.min(W, H) * 0.035),
        bw = Math.round((Math.min(W, H * 1.78) * this.o.pip) / 100),
        bh = this.o.round === 'circle' ? bw : Math.round((bw * 9) / 16);
      const x = this.o.corner % 2 ? W - pad - bw : pad,
        y = this.o.corner > 1 ? H - pad - bh : pad,
        r = this.o.round === 'circle' ? bw / 2 : this.o.round === 'soft' ? bw * 0.07 : 0;
      g.save();
      if (!this.o.key.on) {
        g.shadowColor = 'rgba(0,0,0,.55)';
        g.shadowBlur = pad * 0.7;
        g.shadowOffsetY = pad * 0.2;
        g.fillStyle = '#000';
        g.beginPath();
        g.roundRect(x, y, bw, bh, r);
        g.fill();
        g.shadowColor = 'transparent';
      }
      g.beginPath();
      g.roundRect(x, y, bw, bh, r);
      g.clip();
      this.cover(c, x, y, bw, bh, m);
      g.restore();
    }
    if (this.o.showTitle && this.o.title) {
      const u = Math.min(W, H) / 1080,
        x = 70 * u,
        y = H - 90 * u,
        f = (n: number, wt: number) => `${wt} ${Math.round(n * u)}px "Studio UI", sans-serif`;
      g.font = f(54, 600);
      const w1 = g.measureText(this.o.title).width;
      g.font = f(32, 400);
      const w = Math.max(w1, g.measureText(this.o.sub).width) + 56 * u,
        ht = (this.o.sub ? 138 : 92) * u;
      g.fillStyle = 'rgba(4,5,6,.78)';
      g.fillRect(x, y - ht, w, ht);
      g.fillStyle = '#ff514c';
      g.fillRect(x, y - ht, 6 * u, ht);
      g.fillStyle = '#f6f8fa';
      g.textBaseline = 'alphabetic';
      g.font = f(54, 600);
      g.fillText(this.o.title, x + 28 * u, y - ht + 64 * u);
      if (this.o.sub) {
        g.font = f(32, 400);
        g.fillStyle = '#c5cdd5';
        g.fillText(this.o.sub, x + 28 * u, y - ht + 112 * u);
      }
    }
  }
  private level = 0;
  private tick(t: number) {
    const live = this.cam.on || this.screen.on;
    if (live && t - this.lastDraw >= 1000 / this.o.fps - 3) {
      this.lastDraw = t;
      this.paint();
    }
    if (this.audio && (this.mic || this.sys)) {
      const b = new Float32Array(this.an.fftSize);
      this.an.getFloatTimeDomainData(b);
      let p = 0;
      for (const v of b) p = Math.max(p, Math.abs(v));
      this.level = Math.max(p, this.level * 0.9);
    } else this.level = 0;
    const db = clamp((20 * Math.log10(this.level + 1e-6) + 60) / 60, 0, 1);
    this.meter.style.width = db * 100 + '%';
    this.meter.classList.toggle('hot', this.level > 0.97);
    if (this.rec) this.clock.textContent = time(this.elapsed());
    if (!this.prompter.hidden && this.scrolling) this.prompter.scrollTop = this.scrollAt += this.speed / 60;
  }
  private elapsed() {
    const r = this.rec!;
    return ((r.pausedAt || performance.now()) - r.t0 - r.lost) / 1000;
  }

  // ---------- Recording ----------
  private async wait(): Promise<boolean> {
    if (!this.o.count) return true;
    this.count.hidden = false;
    this.busy_ = true;
    for (let i = this.o.count; i > 0 && this.busy_; i--) {
      this.count.textContent = String(i);
      await new Promise((r) => setTimeout(r, 1000));
    }
    this.count.hidden = true;
    const ok = this.busy_;
    this.busy_ = false;
    return ok;
  }
  private name(ext: string) {
    const d = new Date(),
      z = (n: number) => String(n).padStart(2, '0');
    return `Recording ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}.${ext}`;
  }
  async toggleRec() {
    if (this.busy_) {
      this.busy_ = false;
      return;
    }
    if (this.rec) {
      await this.stopRec();
      return;
    }
    if (!this.cam.on && !this.screen.on) {
      await this.turnOn();
      if (!this.cam.on) return;
    }
    if (!(await this.wait())) return;
    try {
      await this.startRec();
    } catch (e) {
      this.rec = null;
      fail('The recording could not start.')(e);
    }
    this.sync();
  }
  /** Records the scene. On a computer the file is written as it goes, so hours of video never fill the memory. */
  async startRec() {
    this.paint();
    const [w, ht] = this.size,
      stream = this.canvas.captureStream(this.o.fps);
    if (this.mic || this.sys) this.out.stream.getAudioTracks().forEach((t) => stream.addTrack(t.clone()));
    const types = [
      'video/x-matroska;codecs=avc1.640034,opus',
      'video/webm;codecs=h264,opus',
      'video/mp4;codecs=avc1.640034,mp4a.40.2',
      'video/x-matroska;codecs=avc1,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ];
    const type = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '',
      mr = new MediaRecorder(stream, {
        mimeType: type,
        videoBitsPerSecond: Math.round(w * ht * this.o.fps * BITS[this.o.quality]),
        audioBitsPerSecond: 256000,
      });
    const parts: Blob[] = [];
    let enc: Encoder | null = null,
      tmp = '',
      q: Promise<unknown> = Promise.resolve(),
      broke: unknown = null;
    if (desktop) {
      tmp = await keepPath('videos', this.name('mkv'));
      enc = await Encoder.start(['-i', 'pipe:0', '-map', '0', '-c', 'copy', 'out:' + tmp]);
    }
    mr.ondataavailable = (e) => {
      if (!e.data.size) return;
      if (enc)
        q = q
          .then(async () => enc!.write(await e.data.arrayBuffer()))
          .catch((x) => {
            broke ??= x;
          });
      else parts.push(e.data);
    };
    const stop = async (): Promise<FileRef | null> => {
      await new Promise<void>((ok) => {
        mr.onstop = () => ok();
        mr.stop();
      });
      stream.getTracks().forEach((t) => t.stop());
      if (!enc) {
        const ext = /mp4/.test(type) ? 'mp4' : 'webm';
        return refFromBlob(new Blob(parts, { type: type.split(';')[0] }), this.name(ext));
      }
      await q;
      await enc.end();
      if (broke) throw broke;
      const pro = this.o.format === 'prores',
        out = tmp.replace(/\.mkv$/, pro ? '.mov' : '.mp4'),
        snd = !!stream.getAudioTracks().length,
        h264 = /avc1|h264/.test(type);
      // The mkv survives a crash. Once the recording ends it becomes a normal MP4, with a steady frame rate for editing.
      await ffmpeg([
        '-i',
        'in:' + tmp,
        '-map',
        '0:v',
        ...(snd ? ['-map', '0:a'] : []),
        ...(pro
          ? ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-r', String(this.o.fps), '-c:a', 'pcm_s24le']
          : [
              ...(h264
                ? ['-c:v', 'copy']
                : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(this.o.fps)]),
              '-c:a',
              'aac',
              '-b:a',
              '256k',
              '-movflags',
              '+faststart',
            ]),
        'out:' + out,
      ]);
      await desktop!.call('drop-recording', tmp).catch(() => {});
      return refFromPath(out);
    };
    mr.start(1000);
    this.rec = { mr, t0: performance.now(), lost: 0, pausedAt: 0, stop };
    mr.onerror = (e) => {
      fail('The recording stopped.')((e as unknown as { error: Error }).error);
      void this.stopRec();
    };
    if (this.ctx.phone)
      void (navigator as unknown as { wakeLock?: { request(t: string): Promise<unknown> } }).wakeLock?.request('screen').catch(() => {});
    if (!this.prompter.hidden) {
      this.scrollAt = this.prompter.scrollTop;
      this.scrolling = true;
    }
  }
  async stopRec(): Promise<FileRef | null> {
    const r = this.rec;
    if (!r) return null;
    this.rec = null;
    this.scrolling = false;
    this.recB.disabled = true;
    this.clock.textContent = 'Saving';
    try {
      const f = await r.stop();
      if (f) this.add(f);
      return f;
    } catch (e) {
      fail('The recording could not be saved.')(e);
      return null;
    } finally {
      this.recB.disabled = false;
      this.clock.textContent = '0:00';
      this.sync();
    }
  }
  pause() {
    const r = this.rec;
    if (!r) return;
    if (r.pausedAt) {
      r.lost += performance.now() - r.pausedAt;
      r.pausedAt = 0;
      r.mr.resume();
    } else {
      r.pausedAt = performance.now();
      r.mr.pause();
    }
    this.sync();
  }
  async photo(): Promise<FileRef | null> {
    if (this.busy_) {
      this.busy_ = false;
      return null;
    }
    if (!this.cam.on && !this.screen.on) {
      await this.turnOn();
      if (!this.cam.on) return null;
    }
    if (!this.rec && !(await this.wait())) return null;
    try {
      this.paint();
      const c = new OffscreenCanvas(this.canvas.width, this.canvas.height);
      c.getContext('2d')!.drawImage(this.canvas, 0, 0);
      this.stage.classList.remove('flash');
      void this.stage.offsetWidth;
      this.stage.classList.add('flash');
      const b = await encodeCanvas(c, { type: 'png', quality: 100 }),
        n = this.name('png').replace('Recording', 'Photo'),
        f = desktop ? await writePath(await keepPath('pictures', n), b) : refFromBlob(b, n);
      this.add(f);
      return f;
    } catch (e) {
      fail('The photo could not be saved.')(e);
      return null;
    }
  }
  private add(f: FileRef) {
    this.taken.unshift(f);
    shelf.add([f], true);
    this.drawTray();
  }
  private drawTray() {
    fill(
      this.tray,
      this.taken.slice(0, 6).map((f) => {
        const vid = f.kind === 'video',
          b = h(
            'button',
            {
              type: 'button',
              class: 'th',
              draggable: true,
              'aria-label': f.name,
              'data-tip': `${f.name}\nClick to open it`,
              ondragstart: (e: DragEvent) => dragRefs(e, [f]),
              onclick: () => sendTo(vid ? 'video-viewer' : 'image-viewer', [f]),
              oncontextmenu: (e: MouseEvent) => {
                e.preventDefault();
                sendMenu({ x: e.clientX, y: e.clientY }, [f], 'webcam');
              },
            },
            icon(vid ? 'film' : 'image'),
          );
        void thumb(f)
          .then((u) => {
            b.style.backgroundImage = `url("${u}")`;
            b.classList.add('has');
          })
          .catch(() => {});
        return h(
          'div',
          { class: 'wc-took' },
          b,
          btn(vid ? 'Edit in Video Editor' : 'Edit in Image Editor', () => sendTo(vid ? 'film' : 'photo', [f]), { icon: 'pencil', iconOnly: true }),
          desktop && f.path
            ? btn('Show in folder', () => desktop!.call('reveal', f.path), { icon: 'folder', iconOnly: true })
            : btn('Save', () => void saveAs(f.name, f.file!), { icon: 'download', iconOnly: true }),
        );
      }),
    );
  }

  // ---------- Panels ----------
  private sync() {
    const live = this.cam.on || this.screen.on || !!this.cam.stream || !!this.screen.stream;
    this.hello.hidden = live;
    this.canvas.hidden = !live;
    this.recB.classList.toggle('on', !!this.rec);
    this.recB.setAttribute('aria-label', this.rec ? 'Stop recording' : 'Record');
    this.stage.classList.toggle('live', !!this.rec);
    this.pauseB.style.visibility = this.rec ? '' : 'hidden';
    fill(this.pauseB, icon(this.rec?.pausedAt ? 'play' : 'pause'));
    this.pauseB.setAttribute('aria-label', this.rec?.pausedAt ? 'Go on recording' : 'Pause');
    this.ctx.setTitle(this.rec ? 'Recording' : '');
    if (this.o.size !== this.lastSize) {
      this.lastSize = this.o.size;
      if (live) this.paint();
    }
    this.adj.el.hidden = !this.cam.stream;
  }
  private drawScenes() {
    fill(
      this.scenes,
      SCENES.map(([id, n, i]) =>
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'wc-scene',
            'aria-checked': String(this.o.scene === id),
            'aria-label': n,
            'data-tip': n,
            onclick: () => this.setScene(id),
          },
          icon(i),
        ),
      ),
    );
  }
  private drawPanel() {
    const o = this.o,
      pro = this.ctx.pro,
      up = (f: () => void, redraw = false) => {
        f();
        this.save();
        if (redraw) this.drawPanel();
        this.sync();
      };
    const list = (kind: MediaDeviceKind, label: string) => [
      { id: '', label: `Automatic ${label}` },
      ...this.devices
        .filter((d) => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId))
        .map((d, i) => ({ id: d.deviceId, label: d.label || `${label} ${i + 1}` })),
    ];
    const field = (l: string, c: Node) => h('div', { class: 'field' }, h('span', null, l), c),
      wide = (s: HTMLElement) => {
        s.classList.add('wc-wide');
        return s;
      };
    const locked = !!this.rec,
      camCaps = this.cam.stream?.getVideoTracks()[0]?.getCapabilities?.() as
        (MediaTrackCapabilities & Record<string, { min: number; max: number; step: number } | string[]>) | undefined;
    const hw = (key: string, l: string, mode?: string) => {
      const c = camCaps?.[key] as { min: number; max: number; step: number } | undefined,
        t = this.cam.stream?.getVideoTracks()[0];
      if (!c || typeof c !== 'object' || !(c.max > c.min) || !t) return null;
      const now = Number((t.getSettings() as Record<string, unknown>)[key] ?? c.min);
      return slider(l, {
        min: c.min,
        max: c.max,
        step: c.step || 1,
        value: now,
        def: now,
        onInput: (v) =>
          void t.applyConstraints({ advanced: [{ ...(mode ? { [mode]: 'manual' } : {}), [key]: v } as MediaTrackConstraintSet] }).catch(() => {}),
      });
    };
    const hard = pro
      ? [
          hw('zoom', 'Camera zoom'),
          hw('exposureTime', 'Camera exposure time', 'exposureMode'),
          hw('iso', 'Camera ISO'),
          hw('colorTemperature', 'Camera white balance', 'whiteBalanceMode'),
          hw('focusDistance', 'Camera focus', 'focusMode'),
          hw('brightness', 'Camera brightness'),
        ].filter(Boolean)
      : [];
    fill(
      this.panel,
      section('Camera', [
        wide(
          select('Camera', list('videoinput', 'camera'), o.cam, (v) => {
            up(() => (o.cam = v));
            void this.openCam(this.cam, v)
              .then(() => this.scan())
              .catch((e) => this.why('camera', e));
          }),
        ),
        o.scene === 'two' &&
          wide(
            select('Second camera', list('videoinput', 'camera'), o.cam2, (v) => {
              up(() => (o.cam2 = v));
              void this.openCam(this.cam2, v, true).catch((e) => this.why('second camera', e));
            }),
          ),
        o.scene !== 'cam' &&
          o.scene !== 'two' &&
          btn(this.screen.on ? 'Change the screen or window' : 'Choose a screen or window', () => void this.pickScreen(o.scene), { icon: 'monitor' }),
        toggle(
          'Mirror',
          () => o.mirror,
          (v) => up(() => (o.mirror = v)),
        ),
        ...hard,
      ]),
      o.scene === 'pip' &&
        section('Camera in the corner', [
          segmented(
            [
              { id: 'circle', label: 'Round' },
              { id: 'soft', label: 'Soft' },
              { id: 'square', label: 'Square' },
            ],
            () => o.round,
            (v) => up(() => (o.round = v)),
          ),
          field(
            'Corner',
            select(
              'Corner',
              ['Top left', 'Top right', 'Bottom left', 'Bottom right'].map((l, i) => ({ id: String(i), label: l })),
              String(o.corner),
              (v) => up(() => (o.corner = +v)),
            ),
          ),
          slider('Size', { min: 10, max: 60, value: o.pip, def: 26, unit: '%', onInput: (v) => (o.pip = v), onCommit: () => this.save() }),
        ]),
      section('Microphone', [
        wide(
          select('Microphone', list('audioinput', 'microphone'), o.mic, (v) => {
            up(() => (o.mic = v));
            void this.openMic().catch((e) => this.why('microphone', e));
          }),
        ),
        field(
          'Sound',
          select(
            'Sound',
            SOUND_LOOKS.map((l) => ({ id: l.id, label: l.name, group: l.group })),
            o.look,
            (v) => {
              up(() => (o.look = v));
              if (this.audio) this.chain.set(this.fx());
            },
          ),
        ),
        slider('Volume', {
          min: 0,
          max: 300,
          value: o.gain,
          def: 100,
          unit: '%',
          onInput: (v) => {
            o.gain = v;
            if (this.audio) this.inGain.gain.value = v / 100;
          },
          onCommit: () => this.save(),
        }),
        toggle(
          'Hear yourself (use headphones)',
          () => o.hear,
          (v) => {
            up(() => (o.hear = v));
            if (this.audio) this.hear.gain.value = v ? 1 : 0;
          },
        ),
      ]),
      section('Recording', [
        field(
          'Size',
          select(
            'Size',
            SIZES.map(([id, l]) => ({ id, label: l })),
            o.size,
            (v) => {
              if (this.rec) {
                toast('Stop the recording first.');
                this.drawPanel();
                return;
              }
              up(() => (o.size = v));
              if (this.cam.on) void this.openCam(this.cam, o.cam).catch((e) => this.why('camera', e));
            },
          ),
        ),
        field(
          'Frame rate',
          segmented(
            ['24', '25', '30', '60'].map((id) => ({ id, label: id })),
            () => String(o.fps),
            (v) => {
              if (locked) return;
              up(() => (o.fps = +v));
              if (this.cam.on) void this.openCam(this.cam, o.cam).catch((e) => this.why('camera', e));
            },
          ),
        ),
        field(
          'Quality',
          segmented(
            [
              { id: 'good', label: 'Good' },
              { id: 'high', label: 'High' },
              { id: 'max', label: 'Best' },
            ],
            () => o.quality,
            (v) => up(() => (o.quality = v)),
          ),
        ),
        pro &&
          desktop &&
          field(
            'File',
            segmented(
              [
                { id: 'mp4', label: 'MP4' },
                { id: 'prores', label: 'ProRes' },
              ],
              () => o.format,
              (v) => up(() => (o.format = v)),
            ),
          ),
        field(
          'Countdown',
          segmented(
            [
              { id: '0', label: 'Off' },
              { id: '3', label: '3 s' },
              { id: '5', label: '5 s' },
              { id: '10', label: '10 s' },
            ],
            () => String(o.count),
            (v) => up(() => (o.count = +v)),
          ),
        ),
      ]),
      section(
        'Name on screen',
        [
          toggle(
            'Show a name',
            () => o.showTitle,
            (v) => up(() => (o.showTitle = v)),
          ),
          h('input', {
            class: 'text',
            value: o.title,
            placeholder: 'Name',
            'aria-label': 'Name',
            oninput: (e: Event) =>
              up(() => {
                o.title = (e.target as HTMLInputElement).value;
              }),
          }),
          h('input', {
            class: 'text',
            value: o.sub,
            placeholder: 'What they do',
            'aria-label': 'What they do',
            oninput: (e: Event) =>
              up(() => {
                o.sub = (e.target as HTMLInputElement).value;
              }),
          }),
        ],
        { open: false },
      ),
      section(
        'Background',
        [
          toggle(
            'Remove a green screen',
            () => o.key.on,
            (v) => up(() => (o.key.on = v), true),
          ),
          o.key.on &&
            h(
              'div',
              { class: 'row' },
              h('input', {
                type: 'color',
                value: o.key.color,
                'aria-label': 'Screen colour',
                oninput: (e: Event) => up(() => (o.key.color = (e.target as HTMLInputElement).value)),
              }),
              btn('Pick it from the picture', () => this.pick('key'), { icon: 'pipette' }),
            ),
          o.key.on &&
            slider('Strength', { min: 0, max: 100, value: o.key.tol, def: 40, onInput: (v) => (o.key.tol = v), onCommit: () => this.save() }),
          o.key.on &&
            slider('Soft edge', { min: 0, max: 100, value: o.key.soft, def: 20, onInput: (v) => (o.key.soft = v), onCommit: () => this.save() }),
          o.key.on &&
            pro &&
            slider('Remove colour spill', {
              min: 0,
              max: 100,
              value: o.key.spill,
              def: 70,
              onInput: (v) => (o.key.spill = v),
              onCommit: () => this.save(),
            }),
          h(
            'div',
            { class: 'row' },
            h('input', {
              type: 'color',
              value: o.back,
              'aria-label': 'Background colour',
              oninput: (e: Event) => up(() => (o.back = (e.target as HTMLInputElement).value)),
            }),
            btn(this.backPic ? 'Change picture' : 'Use a picture', () => void this.backdrop(), { icon: 'image' }),
            this.backPic
              ? btn(
                  'Remove the picture',
                  () => {
                    this.backPic?.close();
                    this.backPic = null;
                    this.drawPanel();
                  },
                  { icon: 'x', iconOnly: true },
                )
              : null,
          ),
        ],
        { open: false },
      ),
    );
  }
  async setBack(r: FileRef) {
    const p = await loadPicture(r, true),
      e = new Engine();
    try {
      e.setSource(p.source, p.width, p.height, { linear: p.linear });
      this.backPic?.close();
      this.backPic = await createImageBitmap(e.exportCanvas(defaults(), 3840));
    } finally {
      e.dispose();
    }
    this.drawPanel();
  }
  private async backdrop() {
    const [r] = await pickFiles({
      multi: false,
      filters: [
        { name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'avif', 'tif', 'tiff', 'dng', 'arw', 'cr2', 'cr3', 'nef', 'raf'] },
      ],
    });
    if (r) await this.setBack(r).catch(fail('Could not open the picture.'));
  }

  private pickFor: 'wb' | 'key' = 'wb';
  private pick(what: 'wb' | 'key') {
    if (!this.cam.on) {
      toast('Turn on the camera first.');
      return;
    }
    this.pickFor = what;
    this.picking = true;
    this.stage.classList.add('picking');
    toast(what === 'wb' ? 'Click something white or grey in the picture.' : 'Click the green screen.');
  }
  private picked(e: MouseEvent) {
    if (!this.picking) return;
    this.picking = false;
    this.stage.classList.remove('picking');
    const r = this.canvas.getBoundingClientRect(),
      [W, H] = this.size,
      f = this.cam,
      k = Math.max(W / f.w, H / f.h);
    let u = (((e.clientX - r.x) / r.width) * W - W / 2) / (f.w * k) + 0.5;
    const v = (((e.clientY - r.y) / r.height) * H - H / 2) / (f.h * k) + 0.5;
    if (this.o.mirror) u = 1 - u;
    if (this.pickFor === 'key') {
      const c = new OffscreenCanvas(1, 1),
        g = c.getContext('2d')!;
      g.drawImage(f.video, clamp(u, 0, 0.99) * f.w - 4, clamp(v, 0, 0.99) * f.h - 4, 8, 8, 0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      this.o.key.color = '#' + [d[0], d[1], d[2]].map((q) => q.toString(16).padStart(2, '0')).join('');
      this.save();
      this.drawPanel();
      return;
    }
    const eng = this.eng();
    eng.setSource(f.video, f.w, f.h, { video: true });
    const wb = solveWb(...eng.sample(clamp(u, 0, 1), clamp(v, 0, 1)));
    this.dev = { ...this.dev, ...wb };
    store('webcam.dev', this.dev);
    this.adj.sync();
  }

  // ---------- Teleprompter ----------
  private scrolling = false;
  private scrollAt = 0;
  private speed = load('webcam.speed', 60);
  private promptDialog() {
    const ta = h('textarea', {
      class: 'text',
      rows: 12,
      placeholder: 'Paste what you want to say. It scrolls over the picture while you record, and it is never in the video.',
      'aria-label': 'Script',
    }) as HTMLTextAreaElement;
    ta.value = load('webcam.script', '');
    dialog(
      'Teleprompter',
      [
        h(
          'div',
          { class: 'form' },
          ta,
          slider('Speed', {
            min: 15,
            max: 200,
            value: this.speed,
            def: 60,
            onInput: (v) => {
              this.speed = v;
              store('webcam.speed', v);
            },
          }),
        ),
      ],
      {
        actions: (close) => [
          btn('Hide', () => {
            this.prompter.hidden = true;
            close();
          }),
          btn(
            'Show',
            () => {
              store('webcam.script', ta.value);
              fill(this.prompter, h('p', null, ta.value));
              this.prompter.hidden = !ta.value.trim();
              this.prompter.scrollTop = this.scrollAt = 0;
              close();
            },
            { kind: 'solid' },
          ),
        ],
      },
    );
  }

  // ---------- App ----------
  open = (refs: FileRef[]) => {
    const p = refs.find((r) => r.kind === 'image' || r.kind === 'raw');
    if (p) void this.setBack(p).catch(fail('Could not open the picture.'));
  };
  commands(): Command[] {
    return [
      { id: 'rec', label: 'Record or stop', key: 'R', run: () => void this.toggleRec() },
      { id: 'pause', label: 'Pause or go on', key: 'Space', run: () => this.pause() },
      { id: 'photo', label: 'Take a photo', key: 'P', run: () => void this.photo() },
      ...SCENES.map(([id, n], i) => ({ id: 's-' + id, label: `Scene: ${n}`, key: String(i + 1), run: () => this.setScene(id) })),
      {
        id: 'screen',
        label: 'Choose a screen or window',
        run: () => void this.pickScreen(this.o.scene === 'cam' || this.o.scene === 'two' ? 'screen' : this.o.scene),
      },
      { id: 'tele', label: 'Teleprompter', run: () => this.promptDialog() },
      { id: 'off', label: 'Turn everything off', run: () => this.off() },
    ];
  }
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key.toLowerCase(),
      c = this.commands().find((q) => q.key?.toLowerCase() === (k === ' ' ? 'space' : k));
    if (e.key === 'Escape' && this.busy_) {
      this.busy_ = false;
      return true;
    }
    if (!c || e.repeat) return false;
    c.run();
    return true;
  }
  setPro(p: boolean) {
    this.ctx.pro = p;
    this.adj.setPro(p);
    this.drawPanel();
  }
  busy() {
    return !!this.rec;
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    void this.rec?.stop();
    navigator.mediaDevices?.removeEventListener('devicechange', this.scan);
    [this.cam, this.cam2, this.screen].forEach((f) => f.stop());
    this.closeMic();
    void this.audio?.close();
    this.engine?.dispose();
    this.backPic?.close();
  }
}
